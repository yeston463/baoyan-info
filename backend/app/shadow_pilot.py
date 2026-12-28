"""从 PG16 已入库的真实推免/夏令营专栏中礼貌试跑 Shadow Mode 抓取。

强约束：
- 严格 verify=True，绝不绕过 403/412/WAF/CAPTCHA/登录页；
- 一律使用 source_verified=False、shadow_mode=True 调用既有 crawler pipeline，
  仅写入不可变快照、ReviewTask(pending)、AuditLog、SourceCheck 与幂等 JobRun；
- 绝不修改 OfficialSource.enabled（保持 False），绝不自动向公开 opportunity 发布。
"""

from __future__ import annotations

import argparse
import re
from collections import Counter
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

import httpx

from .crawler.extract import html_to_text
from .crawler.pipeline import run_fixture_replay
from .crawler.types import RawFetchedDocument
from .db import get_session_factory
from .models import AcademicUnit, Campus, Institution, OfficialSource

USER_AGENT = "BaoyanInfoShadowPilot/0.1 (public-edu-notice-shadow-audit)"
TIMEOUT_SECONDS = 12.0
TUIMIAN_UNIT_NAME = "研究生院（推免专栏候选）"

# 优先挑选代表性且结构多样的 985/211 高校
PREFERRED_INST_IDS = [
    "001", "002", "003", "006", "007", "008", "009", "011",
    "014", "015", "016", "021", "024", "041", "042", "043",
    "051", "066", "069", "073", "074", "084", "095", "101",
]

NOTICE_LINK_RE = re.compile(
    r"(推荐免试|推免|免试生|夏令营|预推免|预报名|直博|硕博连读|暑期.{0,8}营|接收.{0,12}硕士)"
)
SKIP_TEXT_RE = re.compile(
    r"(^首页$|^返回|^更多|^登录|^下载|^常见问题|^联系方式|系统入口|报名系统|查询系统|ENGLISH)"
)
DATE_TEXT_RE = re.compile(r"(20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2})")
AUTH_URL_RE = re.compile(r"(cas_login|sso\.|/login|authserver)", re.IGNORECASE)
BINARY_EXT_RE = re.compile(r"\.(?:pdf|doc|docx|xls|xlsx|zip|rar|jpg|jpeg|png)$", re.IGNORECASE)


class _AnchorCollector(HTMLParser):
    def __init__(self, base_url: str) -> None:
        super().__init__()
        self.base_url = base_url
        self.items: list[tuple[str, str]] = []
        self._href: str | None = None
        self._buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "a":
            href = dict(attrs).get("href")
            if href and not href.startswith(("#", "javascript:", "mailto:", "tel:")):
                self._href = urljoin(self.base_url, href.strip())
                self._buf = []

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._href is not None:
            txt = re.sub(r"\s+", " ", "".join(self._buf)).strip()
            if txt:
                self.items.append((txt, self._href))
            self._href = None
            self._buf = []


TITLE_NOISE_RE = re.compile(
    r"(信息来源|发布日期|浏览次数|_showDynClicks|\+\s*str\s*\+|javascript:|点击量)"
)


def _extract_title(html: str, fallback: str) -> str:
    for m in re.finditer(r"<h[12][^>]*>(.*?)</h[12]>", html, re.S | re.I):
        t = re.sub(r"<[^>]+>", " ", m.group(1))
        t = re.sub(r"\s+", " ", t).strip()
        if 6 <= len(t) <= 120 and not TITLE_NOISE_RE.search(t):
            return t
    mt = re.search(r"<title[^>]*>(.*?)</title>", html, re.S | re.I)
    if mt:
        t = re.sub(r"\s+", " ", mt.group(1)).strip().split("-")[0].split("_")[0].strip()
        if 6 <= len(t) <= 120 and not TITLE_NOISE_RE.search(t):
            return t
    return fallback


def _polite_get(client: httpx.Client, url: str) -> tuple[int | None, str | None, str | None, str]:
    try:
        r = client.get(url)
        if r.status_code >= 400:
            return r.status_code, str(r.url), None, f"http_{r.status_code}"
        ctype = r.headers.get("content-type", "").lower()
        if "text/html" not in ctype and "application/xhtml" not in ctype and ctype:
            return r.status_code, str(r.url), None, "non_html"
        raw = r.content
        html = ""
        for enc in ("utf-8", "gb18030"):
            try:
                cand = raw.decode(enc)
                if re.search(r"(大学|学院|研究生|通知|招生|推免)", cand):
                    html = cand
                    break
            except UnicodeDecodeError:
                continue
        if not html:
            html = raw.decode("utf-8", errors="replace")
        final_url = str(r.url)
        if AUTH_URL_RE.search(final_url):
            return r.status_code, final_url, None, "auth_redirect"
        return r.status_code, final_url, html, ""
    except httpx.TimeoutException:
        return None, None, None, "timeout"
    except httpx.ConnectError as exc:
        if "CERTIFICATE_VERIFY_FAILED" in str(exc):
            return None, None, None, "tls_verify_failed"
        return None, None, None, "connect_error"
    except httpx.HTTPError:
        return None, None, None, "http_error"


def _root_edu_domain(url: str) -> str | None:
    host = (urlparse(url).hostname or "").lower()
    m = re.search(r"([a-z0-9-]+\.edu\.cn)$", host)
    return m.group(1) if m else None


def run_shadow_pilot(
    *, max_schools: int = 15, max_notices_per_school: int = 3
) -> dict[str, object]:
    session_factory = get_session_factory()
    actions: Counter[str] = Counter()
    reasons: Counter[str] = Counter()
    fetch_errors: list[dict[str, str]] = []
    schools_attempted = 0
    schools_with_notices = 0
    total_docs_replayed = 0
    skipped_duplicates = 0

    with session_factory() as session:
        # 从数据库读取真实“研究生院（推免专栏候选）”来源
        rows = (
            session.query(OfficialSource, AcademicUnit, Campus, Institution)
            .join(AcademicUnit, OfficialSource.academic_unit_id == AcademicUnit.id)
            .join(Campus, AcademicUnit.campus_id == Campus.id)
            .join(Institution, Campus.institution_id == Institution.id)
            .filter(AcademicUnit.name == TUIMIAN_UNIT_NAME)
            .all()
        )
        # 按偏好学校顺序去重，每校挑最多 1 个最优列表页 URL
        by_inst: dict[str, list[tuple[OfficialSource, AcademicUnit, Campus, Institution]]] = {}
        for row in rows:
            by_inst.setdefault(row[3].id, []).append(row)

        ordered_inst_ids = [i for i in PREFERRED_INST_IDS if i in by_inst] + [
            i for i in sorted(by_inst) if i not in PREFERRED_INST_IDS
        ]
        selected_inst_ids = ordered_inst_ids[:max_schools]

        headers = {
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9",
        }

        with httpx.Client(
            timeout=TIMEOUT_SECONDS,
            follow_redirects=True,
            verify=True,
            headers=headers,
        ) as client:
            for inst_id in selected_inst_ids:
                schools_attempted += 1
                candidates = sorted(
                    by_inst[inst_id],
                    key=lambda r: (
                        0 if re.search(r"(tjms|tm|xly|zsxx|sszs)", r[0].url, re.I) else 1,
                        len(r[0].url),
                    ),
                )
                picked_docs: list[RawFetchedDocument] = []
                source_obj: OfficialSource | None = None

                for src, unit, campus, inst in candidates[:2]:
                    source_obj = src
                    root = _root_edu_domain(src.url)
                    if not root:
                        continue
                    _st, final_url, html, err = _polite_get(client, src.url)
                    if not html or not final_url:
                        fetch_errors.append(
                            {
                                "institutionId": inst.id,
                                "school": inst.canonical_name,
                                "url": src.url,
                                "error": err,
                            }
                        )
                        continue

                    collector = _AnchorCollector(final_url)
                    try:
                        collector.feed(html)
                    except Exception:
                        continue

                    seen_urls: set[str] = {final_url.rstrip("/"), src.url.rstrip("/")}
                    notice_links: list[tuple[str, str]] = []
                    for text, href in collector.items:
                        clean_href = href.rstrip("/")
                        if clean_href in seen_urls or AUTH_URL_RE.search(clean_href):
                            continue
                        if BINARY_EXT_RE.search(urlparse(clean_href).path):
                            continue
                        if _root_edu_domain(clean_href) != root:
                            continue
                        if SKIP_TEXT_RE.search(text):
                            continue
                        # 优先抓取看起来像真实公告详情页（较长标题且含关键词）
                        if len(text) >= 10 and NOTICE_LINK_RE.search(text):
                            seen_urls.add(clean_href)
                            notice_links.append((text, clean_href))
                        if len(notice_links) >= max_notices_per_school:
                            break

                    for link_text, notice_url in notice_links:
                        _nst, n_final, n_html, n_err = _polite_get(client, notice_url)
                        if not n_html or not n_final:
                            fetch_errors.append(
                                {
                                    "institutionId": inst.id,
                                    "school": inst.canonical_name,
                                    "url": notice_url,
                                    "error": n_err,
                                }
                            )
                            continue
                        body_text = html_to_text(n_html)
                        if len(body_text) < 40:
                            continue
                        title = _extract_title(n_html, link_text)
                        dm = DATE_TEXT_RE.search(body_text[:1200])
                        pub_raw = dm.group(1) if dm else None
                        picked_docs.append(
                            RawFetchedDocument(
                                url=n_final,
                                title_raw=title[:200],
                                body_text=body_text[:6000],
                                published_at_raw=pub_raw,
                                school=inst.current_display_name or inst.canonical_name,
                                campus=campus.name,
                                unit=unit.name,
                                city=inst.city,
                                province=inst.province,
                                tier="985" if inst.moe_985 else "211",
                            )
                        )
                    if picked_docs:
                        break

                if not picked_docs or source_obj is None:
                    continue

                schools_with_notices += 1
                replay_out = run_fixture_replay(
                    session,
                    source_id=source_obj.id,
                    docs=picked_docs,
                    source_verified=False,
                    shadow_mode=True,
                )
                for item in replay_out:
                    total_docs_replayed += 1
                    if item.get("skippedDuplicateJob"):
                        skipped_duplicates += 1
                    else:
                        actions[str(item.get("action"))] += 1
                        reasons[str(item.get("reasonCode"))] += 1

    return {
        "schoolsAttempted": schools_attempted,
        "schoolsWithNotices": schools_with_notices,
        "totalDocsReplayed": total_docs_replayed,
        "skippedDuplicates": skipped_duplicates,
        "actions": dict(actions),
        "reasonCodes": dict(reasons),
        "fetchErrors": fetch_errors,
    }


def main() -> None:
    import json

    parser = argparse.ArgumentParser(description="礼貌执行真实推免专栏 shadow mode 试跑")
    parser.add_argument("--max-schools", type=int, default=15)
    parser.add_argument("--max-notices-per-school", type=int, default=3)
    args = parser.parse_args()
    summary = run_shadow_pilot(
        max_schools=args.max_schools,
        max_notices_per_school=args.max_notices_per_school,
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
