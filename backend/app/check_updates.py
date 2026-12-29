"""合规版「官网更新小红点」监测脚本。

仅检查公开、允许访问、无 WAF（跳过 403/412/TLS 异常）的高校官方研招与推免专栏列表页；
只提取「公告标题 + 原文直链」（及页面自带日期文本），绝不解析或猜测截止日期。
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import ssl
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse

import httpx
from sqlalchemy import func, select

from .db import configure_database, get_session_factory
from .models import SourceFeedUpdate

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"
TIMEOUT = httpx.Timeout(6.0, connect=4.0)
SSL_CTX = ssl.create_default_context()

TARGET_SCHOOL_IDS = [
    "001", "002", "003", "006", "007", "008", "009", "014", "021", "024",
    "031", "037", "041", "042", "043", "045", "046", "051", "053", "062",
    "064", "066", "068", "069", "073", "074", "081", "084", "088", "089",
    "092", "093", "094", "100", "101", "113", "116", "117", "118", "119",
]

KEYWORD_RE = re.compile(
    r"(推免|推荐免试|夏令营|暑期学校|暑期营|预报名|接收.*硕士|直博|硕博连读|开放日|选拔|营员|复试|研招|招生简章|专业目录)"
)
DATE_RE = re.compile(r"(20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2})")
FULL_DATE_RE = re.compile(
    r"^\s*(20\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?:\s*日)?(?:\s|$|T)"
)
SKIP_TITLE_RE = re.compile(r"(登录|注册|更多|首页|下一页|上一页|下载|返回|English|关于我们)")


def parse_official_date_key(raw: str | None) -> str | None:
    """严格解析完整公历日期为 YYYY-MM-DD；缺少年份/日或非法日期返回 None，绝不补猜。"""
    if not raw:
        return None
    m = FULL_DATE_RE.match(raw.strip())
    if not m:
        return None
    year, month, day = int(m.group(1)), int(m.group(2)), int(m.group(3))
    try:
        parsed = date(year, month, day)
    except ValueError:
        return None
    return parsed.isoformat()


class _LinkExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._href: str | None = None
        self._parts: list[str] = []
        self.links: list[tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() == "a":
            attr_map = dict(attrs)
            self._href = attr_map.get("href")
            self._parts = []

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "a" and self._href is not None:
            text = re.sub(r"\s+", " ", "".join(self._parts)).strip()
            if text:
                self.links.append((text, self._href))
            self._href = None
            self._parts = []


def _stable_id(iid: str, article_url: str) -> str:
    return hashlib.sha1(f"feed|{iid}|{article_url}".encode()).hexdigest()[:32]


def _extract_from_source(item: tuple[str, str]) -> list[dict[str, str | None]]:
    iid, source_url = item
    found: list[dict[str, str | None]] = []
    try:
        with httpx.Client(
            timeout=TIMEOUT,
            follow_redirects=True,
            verify=SSL_CTX,
            headers={"User-Agent": "BaoyanInfoFeedWatch/0.1 (public announcements only)"},
        ) as client:
            r = client.get(source_url)
            if r.status_code >= 400:
                return []
            ctype = r.headers.get("content-type", "")
            if "html" not in ctype.lower() and ctype:
                return []
            raw_html = r.text[:400_000]
    except Exception:
        return []

    parser = _LinkExtractor()
    try:
        parser.feed(raw_html)
    except Exception:
        return []

    base_host = (urlparse(source_url).hostname or "").lower()
    seen_urls: set[str] = set()
    for text, href in parser.links:
        if href.startswith(("javascript:", "mailto:", "#")):
            continue
        if len(text) < 8 or len(text) > 120:
            continue
        if SKIP_TITLE_RE.search(text):
            continue
        if not KEYWORD_RE.search(text):
            continue
        abs_url = urljoin(source_url, href)
        parsed = urlparse(abs_url)
        if parsed.scheme not in ("http", "https"):
            continue
        # 仅保留校内或教育网链接
        host = (parsed.hostname or "").lower()
        root_tail = ".".join(base_host.split(".")[-3:])
        if root_tail and root_tail not in host and not host.endswith(".edu.cn"):
            continue
        if abs_url.rstrip("/") == source_url.rstrip("/") or abs_url in seen_urls:
            continue
        seen_urls.add(abs_url)
        dm = DATE_RE.search(text)
        raw_date = dm.group(1) if dm else None
        clean_title = DATE_RE.sub("", text).strip(" -|[]()（）")
        if len(clean_title) < 6:
            clean_title = text
        found.append(
            {
                "institution_id": iid,
                "source_url": source_url,
                "title": clean_title[:240],
                "article_url": abs_url[:1000],
                "published_at_raw": raw_date,
                "published_date": parse_official_date_key(raw_date),
            }
        )
        if len(found) >= 6:
            break
    return found


def upsert_feed_updates(session, rows: list[dict[str, str | None]], now: datetime) -> int:
    """幂等写入官网动态：重复巡检仅更新 last_checked_at，绝不覆盖 first_seen_at。"""
    if not rows:
        return 0
    before = int(session.scalar(select(func.count()).select_from(SourceFeedUpdate)) or 0)
    payload = [
        {
            "id": _stable_id(str(r["institution_id"]), str(r["article_url"])),
            "institution_id": str(r["institution_id"]),
            "source_url": str(r["source_url"]),
            "title": str(r["title"]),
            "article_url": str(r["article_url"]),
            "title_hash": hashlib.sha256(str(r["title"]).encode()).hexdigest(),
            "published_at_raw": r["published_at_raw"],
            "published_date": r.get("published_date")
            or parse_official_date_key(r["published_at_raw"]),
            "first_seen_at": now,
            "last_checked_at": now,
        }
        for r in rows
    ]
    if session.bind.dialect.name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        stmt = pg_insert(SourceFeedUpdate).values(payload)
        stmt = stmt.on_conflict_do_update(
            index_elements=["institution_id", "article_url"],
            set_={
                "last_checked_at": stmt.excluded.last_checked_at,
                "published_date": func.coalesce(
                    SourceFeedUpdate.published_date,
                    stmt.excluded.published_date,
                ),
            },
        )
        session.execute(stmt)
    else:
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert

        stmt = sqlite_insert(SourceFeedUpdate).values(payload)
        stmt = stmt.on_conflict_do_update(
            index_elements=["institution_id", "article_url"],
            set_={
                "last_checked_at": stmt.excluded.last_checked_at,
                "published_date": func.coalesce(
                    SourceFeedUpdate.published_date,
                    stmt.excluded.published_date,
                ),
            },
        )
        session.execute(stmt)
    session.commit()
    total = int(session.scalar(select(func.count()).select_from(SourceFeedUpdate)) or 0)
    return total - before


def main() -> None:
    schools_dir = DATA_DIR / "schools"
    targets: list[tuple[str, str]] = []
    seen_src: set[tuple[str, str]] = set()

    for iid in TARGET_SCHOOL_IDS:
        sp = schools_dir / f"{iid}.json"
        if not sp.exists():
            continue
        blk = json.loads(sp.read_text(encoding="utf-8"))["data"]
        school_urls: list[str] = []
        for tm in (blk.get("tuimianColumns") or [])[:2]:
            u = tm.get("url")
            if u:
                school_urls.append(u)
        if not school_urls:
            for portal in (blk.get("schoolPortals") or [])[:1]:
                u = (portal.get("sources") or [{}])[0].get("url")
                if u:
                    school_urls.append(u)
        if not school_urls and blk["institution"].get("officialPortalUrl"):
            school_urls.append(blk["institution"]["officialPortalUrl"])
        for u in school_urls:
            key = (iid, u)
            if key not in seen_src:
                seen_src.add(key)
                targets.append(key)

    print(f"Checking {len(targets)} public announcement sources...")
    discovered: list[dict[str, str | None]] = []
    with ThreadPoolExecutor(max_workers=12) as pool:
        for batch in pool.map(_extract_from_source, targets):
            discovered.extend(batch)

    deduped: dict[tuple[str, str], dict[str, str | None]] = {}
    for row in discovered:
        key = (str(row["institution_id"]), str(row["article_url"]))
        if key not in deduped:
            deduped[key] = row
    rows = list(deduped.values())
    print(f"Discovered {len(rows)} real public announcement links (no deadline guessing).")

    db_url = os.getenv("DATABASE_URL")
    if not db_url:
        print("DATABASE_URL not set; skipping DB write.")
        return

    configure_database(db_url)
    with get_session_factory()() as session:
        inserted = upsert_feed_updates(session, rows, datetime.now(UTC))
        total = int(session.scalar(select(func.count()).select_from(SourceFeedUpdate)) or 0)
    print(f"DONE: inserted={inserted}, total_feed_updates={total}")


if __name__ == "__main__":
    main()
