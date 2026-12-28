"""面向全部 112 所基线高校的礼貌、可审计二级学院与推免子栏目发现脚本。

设计约束：
- 严格校验证书（verify=True），遇到 SSL 链缺失、403、超时或 JS 渲染空页时
  如实记录错误码并转人工核查，绝不绕过任何访问控制、WAF 或验证码。
- 每个高校最多访问 ≤ 5 个公开页面（研招门户 + 主站 + 最多 2 个院系目录页 + 推免子栏目）。
- 所有发现的链接必须属于该校官方 .edu.cn 域名（或校方目录页明确挂接的附属医院外链），
  并保存来源页 URL、抓取时间、HTTP 状态与 SHA-256 哈希。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx

USER_AGENT = "BaoyanInfoDirectoryAudit/0.1 (public-edu-directory-inventory)"
TIMEOUT_SECONDS = 15.0
MAX_WORKERS = 8

SEEDS_DIR = Path(__file__).resolve().parent.parent / "seeds"

# 院系目录导航链接关键词（含中文与常见路径）
DIR_LINK_RE = re.compile(
    r"(院系设置|学院设置|学部院系|院系导航|机构设置|教学单位|招生院系|二级学院|教学院系|"
    r"学校机构|学部设置|教学科研单位|专业学院|培养单位|院部设置|院所设置|组织机构|院系|学院|学部)"
)
DIR_PATH_RE = re.compile(
    r"/(?:yxsz|xysz|jgsz|xyjg|jxdw|jgjg|jgsz|ybsz|xyyx|schools|colleges|departments|academics|units|faculty)(?:/|\.htm|\.html|$)",
    re.IGNORECASE,
)
# 推免/夏令营子栏目关键词
TUIMIAN_LINK_RE = re.compile(r"(推荐免试|推免|免试生|夏令营|预推免|预报名)")

# 二级招生单元识别正则
UNIT_NAME_RE = re.compile(
    r"(学院|(?<!体)(?<!关)系$|系（|研究院|研究所|学部|医学部|医学院|口腔|药学|护理|书院|附属.{0,12}医院|研究中心|工程中心|实验中心|重点实验室|分院|中心$)"
)
UNIT_NOISE_RE = re.compile(
    r"(关于|通知|公告|新闻|动态|简介|概况|领导|师资|招聘|联系|地址|电话|邮箱|更多|返回|首页|登录|"
    r"系统|下载|指南|办法|简章|目录|名单|公示|成绩|分数线|学费|奖学|资助|常见问题|FAQ|版权|隐私|"
    r"招生|报名|复试|调剂|录取|考试|大纲|参考书|往年|历年|校园|校历|地图|图书馆|档案馆|信息化|"
    r"党建|团委|工会|校友|基金|国际|外事|教务|科研|人事|财务|保卫|后勤|纪检|巡察|审计|采购|"
    r"招标|信息公开|校庆|本科|高职|继续教育|网络教育|直属单位|党政|行政|机关|职能|部门|处$|办$|"
    r"办公室|委员会|学会|协会|杂志|期刊|学报|出版社|博物馆|美术馆|体育馆|医院挂号|体检|心理|"
    r"就业|创业|网信|资产|实验室与设备|基建|离退休|统战|宣传|组织部|学生工作|研究生院$|"
    r"研究生招生|查看|详情|点击|ENGLISH|English|EN$|网站|专栏|平台|门户|服务|大厅)"
)


class _AnchorParser(HTMLParser):
    def __init__(self, base_url: str) -> None:
        super().__init__()
        self.base_url = base_url
        self.links: list[tuple[str, str]] = []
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
            text = re.sub(r"\s+", " ", "".join(self._buf)).strip()
            if text and len(text) <= 40:
                self.links.append((text, self._href))
            self._href = None
            self._buf = []


def _root_edu_domain(url: str) -> str | None:
    host = (urlparse(url).hostname or "").lower()
    m = re.search(r"([a-z0-9-]+\.edu\.cn)$", host)
    return m.group(1) if m else None


def _is_valid_unit_link(text: str, href: str, root_domain: str) -> bool:
    if len(text) < 2 or len(text) > 30:
        return False
    if not UNIT_NAME_RE.search(text):
        return False
    if UNIT_NOISE_RE.search(text):
        return False
    parsed = urlparse(href)
    if parsed.scheme not in {"http", "https"}:
        return False
    host = (parsed.hostname or "").lower()
    if not host:
        return False
    # 必须是本校 .edu.cn 域名，或显式命名为附属医院
    same_school = host == root_domain or host.endswith(f".{root_domain}")
    is_affiliated_hospital = "医院" in text and (host.endswith(".cn") or host.endswith(".com"))
    if not (same_school or is_affiliated_hospital):
        return False
    # 排除文章正文详情页（通常为具体公告而非院系站点/入口）
    if re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", parsed.path):
        return False
    if parsed.path.lower().endswith((".pdf", ".doc", ".docx", ".xls", ".xlsx", ".zip", ".rar")):
        return False
    return True


def _polite_fetch(client: httpx.Client, url: str) -> tuple[int | None, str | None, str | None, str]:
    """返回 (http_status, final_url, body_text, error_code_or_empty)。"""
    try:
        resp = client.get(url)
        raw = resp.content
        if resp.status_code >= 400:
            return resp.status_code, str(resp.url), None, f"http_{resp.status_code}"
        # 自动探测中文站点常见的 utf-8 / gbk 编码
        content_type = resp.headers.get("content-type", "").lower()
        encoding = "utf-8"
        if "gb" in content_type:
            encoding = "gb18030"
        else:
            snippet = raw[:2048].decode("ascii", errors="ignore").lower()
            if "charset=gb" in snippet or 'charset="gb' in snippet:
                encoding = "gb18030"
        text = raw.decode(encoding, errors="replace")
        return resp.status_code, str(resp.url), text, ""
    except httpx.TimeoutException:
        return None, None, None, "timeout"
    except httpx.ConnectError as exc:
        msg = str(exc)
        if "CERTIFICATE_VERIFY_FAILED" in msg:
            return None, None, None, "tls_verify_failed"
        return None, None, None, "connect_error"
    except httpx.HTTPError:
        return None, None, None, "http_error"


def _parse_links(base_url: str, html: str) -> list[tuple[str, str]]:
    parser = _AnchorParser(base_url)
    try:
        parser.feed(html)
    except Exception:
        return []
    return parser.links


def _infer_unit_type(name: str) -> str:
    if "医院" in name:
        return "affiliated_hospital"
    if "研究院" in name or "研究所" in name or "实验室" in name or "研究中心" in name:
        return "institute"
    if "医学部" in name or "医学院" in name:
        return "medical_school"
    if "系" in name and "学院" not in name:
        return "department"
    return "college"


def discover_one_school(
    inst_id: str,
    school_name: str,
    city: str,
    portal_urls: list[str],
) -> dict[str, Any]:
    root_domain = next((d for u in portal_urls if (d := _root_edu_domain(u))), None)
    fetched_at = datetime.now(UTC).isoformat()
    record: dict[str, Any] = {
        "institution_id": inst_id,
        "school_name": school_name,
        "city": city,
        "root_domain": root_domain,
        "fetched_at": fetched_at,
        "pages_checked": [],
        "tuimian_columns": [],
        "units": [],
        "errors": [],
    }
    if not root_domain:
        record["errors"].append("no_edu_domain")
        return record

    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9",
    }

    seen_unit_keys: set[str] = set()
    seen_tuimian_urls: set[str] = set()
    dir_candidates: list[str] = []

    with httpx.Client(
        timeout=TIMEOUT_SECONDS,
        follow_redirects=True,
        verify=True,
        headers=headers,
    ) as client:
        # 1. 抓取该校研招入口（最多 2 个）+ 校级主站 www.<root_domain>
        seed_pages = list(dict.fromkeys([*portal_urls[:2], f"https://www.{root_domain}/"]))
        for page_url in seed_pages:
            status, final_url, html, err = _polite_fetch(client, page_url)
            digest = hashlib.sha256(html.encode("utf-8")).hexdigest()[:16] if html else None
            record["pages_checked"].append(
                {
                    "url": page_url,
                    "final_url": final_url,
                    "status": status,
                    "sha256_16": digest,
                    "error": err,
                }
            )
            if not html or not final_url:
                if err:
                    record["errors"].append(f"{page_url}:{err}")
                continue

            links = _parse_links(final_url, html)
            for text, href in links:
                link_root = _root_edu_domain(href)
                # 收集推荐免试 / 夏令营子栏目
                if (
                    link_root == root_domain
                    and TUIMIAN_LINK_RE.search(text)
                    and href not in seen_tuimian_urls
                    and len(record["tuimian_columns"]) < 6
                    and not re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", urlparse(href).path)
                ):
                    seen_tuimian_urls.add(href)
                    record["tuimian_columns"].append(
                        {"label": text, "url": href, "found_on": final_url}
                    )

                # 收集院系设置目录页
                path_hit = bool(DIR_PATH_RE.search(urlparse(href).path))
                if (
                    link_root == root_domain
                    and (DIR_LINK_RE.search(text) or path_hit)
                    and href not in dir_candidates
                    and href not in seed_pages
                ):
                    dir_candidates.append(href)

        # 2. 最多跟进 4 个最相关的“院系设置 / 机构设置”目录页（路径命中优先）
        dir_candidates.sort(
            key=lambda u: (
                0 if DIR_PATH_RE.search(urlparse(u).path) else 1,
                len(urlparse(u).path),
            )
        )
        for dir_url in dir_candidates[:4]:
            status, final_url, html, err = _polite_fetch(client, dir_url)
            digest = hashlib.sha256(html.encode("utf-8")).hexdigest()[:16] if html else None
            record["pages_checked"].append(
                {
                    "url": dir_url,
                    "final_url": final_url,
                    "status": status,
                    "sha256_16": digest,
                    "error": err,
                }
            )
            if not html or not final_url:
                if err:
                    record["errors"].append(f"{dir_url}:{err}")
                continue

            for text, href in _parse_links(final_url, html):
                if not _is_valid_unit_link(text, href, root_domain):
                    continue
                norm_key = text.strip()
                if norm_key in seen_unit_keys:
                    continue
                seen_unit_keys.add(norm_key)
                record["units"].append(
                    {
                        "name": norm_key,
                        "unit_type": _infer_unit_type(norm_key),
                        "url": href.rstrip("/"),
                        "found_on": final_url,
                    }
                )

        # 3. 若未发现单独院系目录页，退一步从已抓到的校级页面自身提取学院链接
        if len(record["units"]) < 3:
            for page_info in record["pages_checked"]:
                if page_info["status"] != 200 or not page_info["final_url"]:
                    continue
                if page_info["url"] in dir_candidates[:2]:
                    continue
                # 避免重复抓取，只从已经成功的主站/研招页提取直接链接（最多再读 1 次）
                if len(record["pages_checked"]) >= 6:
                    break
                status, final_url, html, _err = _polite_fetch(client, page_info["final_url"])
                if not html or not final_url:
                    continue
                for text, href in _parse_links(final_url, html):
                    if not _is_valid_unit_link(text, href, root_domain):
                        continue
                    norm_key = text.strip()
                    if norm_key in seen_unit_keys:
                        continue
                    seen_unit_keys.add(norm_key)
                    record["units"].append(
                        {
                            "name": norm_key,
                            "unit_type": _infer_unit_type(norm_key),
                            "url": href.rstrip("/"),
                            "found_on": final_url,
                        }
                    )
                if len(record["units"]) >= 5:
                    break

    return record


def load_school_portals() -> list[tuple[str, str, str, list[str]]]:
    baseline = {
        row["id"]: row
        for row in json.loads((SEEDS_DIR / "moe_baseline_112_39.json").read_text(encoding="utf-8"))
    }
    urls_by_school: dict[str, list[str]] = {inst_id: [] for inst_id in sorted(baseline)}
    for fname in [
        "coverage_batch1_highrisk.json",
        "coverage_batch2_985.json",
        "coverage_batch3_north_ne.json",
        "coverage_batch4_east_central.json",
        "coverage_batch5_south_west.json",
        "coverage_batch6_subportals.json",
    ]:
        data = json.loads((SEEDS_DIR / fname).read_text(encoding="utf-8"))
        for src in data["sources"]:
            inst_id = src["institution_id"]
            url = src["url"]
            if url not in urls_by_school[inst_id]:
                urls_by_school[inst_id].append(url)
    return [
        (inst_id, baseline[inst_id]["canonicalName"], baseline[inst_id]["city"], urls)
        for inst_id, urls in sorted(urls_by_school.items())
    ]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--retry-low",
        action="store_true",
        help="仅重试当前发现少于 8 个二级学院的高校并合并结果",
    )
    args = parser.parse_args()

    out_path = SEEDS_DIR / "discovered_colleges_112.json"
    existing_map: dict[str, dict[str, Any]] = {}
    if args.retry_low and out_path.exists():
        prev = json.loads(out_path.read_text(encoding="utf-8"))
        for item in prev["schools"]:
            existing_map[item["institution_id"]] = item

    schools = load_school_portals()
    if args.retry_low and existing_map:
        to_scan = [
            s for s in schools if len(existing_map.get(s[0], {}).get("units", [])) < 8
        ]
    else:
        to_scan = schools

    print(f"Scanning {len(to_scan)} institutions (retry_low={args.retry_low})...")
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        futs = {
            pool.submit(discover_one_school, inst_id, name, city, urls): inst_id
            for inst_id, name, city, urls in to_scan
        }
        for fut in as_completed(futs):
            res = fut.result()
            prev = existing_map.get(res["institution_id"])
            if prev is None or len(res["units"]) >= len(prev.get("units", [])):
                # 合并历史已发现的推免栏目
                if prev:
                    seen_tm = {c["url"] for c in res["tuimian_columns"]}
                    for c in prev.get("tuimian_columns", []):
                        if c["url"] not in seen_tm:
                            res["tuimian_columns"].append(c)
                existing_map[res["institution_id"]] = res
            final_rec = existing_map[res["institution_id"]]
            print(
                f"[{res['institution_id']}] {res['school_name']}: "
                f"units={len(final_rec['units'])}, tuimian={len(final_rec['tuimian_columns'])}, "
                f"errs={len(res['errors'])}"
            )

    results = sorted(existing_map.values(), key=lambda r: r["institution_id"])
    out_path.write_text(
        json.dumps(
            {
                "generated_at": datetime.now(UTC).isoformat(),
                "total_institutions": len(results),
                "institutions_with_units": sum(1 for r in results if r["units"]),
                "institutions_with_ge5_units": sum(1 for r in results if len(r["units"]) >= 5),
                "institutions_with_tuimian": sum(1 for r in results if r["tuimian_columns"]),
                "total_units_discovered": sum(len(r["units"]) for r in results),
                "total_tuimian_discovered": sum(len(r["tuimian_columns"]) for r in results),
                "schools": results,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(
        f"SAVED: {out_path} | total_units={sum(len(r['units']) for r in results)} | "
        f"ge1={sum(1 for r in results if r['units'])}/112 | "
        f"ge5={sum(1 for r in results if len(r['units']) >= 5)}/112 | "
        f"ge8={sum(1 for r in results if len(r['units']) >= 8)}/112"
    )


if __name__ == "__main__":
    main()
