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
from sqlalchemy import Boolean, Column, DateTime, Integer, String, case, func, inspect, select
from sqlalchemy import table as sa_table

from .db import configure_database, get_session_factory
from .models import SourceFeedUpdate

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"
TIMEOUT = httpx.Timeout(6.0, connect=4.0)
SSL_CTX = ssl.create_default_context()

# 从 public/data/schools/*.json 中真实拥有 tuimianColumns 的院校选取前 100 所
# 覆盖全部 39 所 985 + 优先 211 + 双一流/热门非211 与国科大（不绕过任何受限站点）
TARGET_SCHOOL_IDS = [
    "001", "002", "003", "004", "005", "006", "007", "008", "009", "010",
    "011", "014", "016", "021", "022", "024", "025", "026", "031", "032",
    "034", "035", "037", "038", "041", "042", "043", "045", "046", "050",
    "051", "053", "055", "056", "059", "060", "061", "062", "064", "065",
    "066", "068", "069", "070", "072", "073", "074", "076", "077", "078",
    "080", "081", "083", "084", "086", "088", "089", "090", "091", "092",
    "093", "094", "095", "097", "099", "100", "101", "102", "104", "105",
    "107", "108", "110", "111", "112", "113", "114", "118", "125", "127",
    "132", "173", "176", "179", "200", "233", "237", "238", "243", "248",
    "274", "277", "296", "297", "301", "346", "354", "367", "368", "381",
]

KEYWORD_RE = re.compile(
    r"(推免|推荐免试|夏令营|暑期学校|暑期营|预报名|接收.*硕士|直博|硕博连读|开放日|选拔|营员|复试|研招|招生简章|专业目录)"
)
DATE_RE = re.compile(r"(20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2})")
FULL_DATE_RE = re.compile(
    r"^\s*(20\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?:\s*日)?(?:\s|$|T)"
)
GLUED_DD_YYYYMM_RE = re.compile(
    r"^\s*([0-3]\d)\s*(20\d{2})[.\-/](0?[1-9]|1[0-2])(?:\s+|$)"
)
SPLIT_YYYYMM_RE = re.compile(r"^\s*(20\d{2})[.\-/年](0?[1-9]|1[0-2])\s*月?\s*$")
SPLIT_DAY_RE = re.compile(r"^\s*([0-3]?\d)\s*日?\s*$")
LEADING_BULLET_RE = re.compile(r"^[·•▪・\s\-–—]+")
DATE_CLASS_RE = re.compile(r"(?:^|[-_\s])(time|date|day|month|year|pubdate|rq)(?:$|[-_\s])", re.I)
TITLE_CLASS_RE = re.compile(r"(?:^|[-_\s])(name|title|txt|bt|subject)(?:$|[-_\s])", re.I)
NAV_EXACT_LABELS = frozenset(
    {
        "登录",
        "注册",
        "登录/注册",
        "更多",
        "查看更多",
        "首页",
        "返回首页",
        "下一页",
        "上一页",
        "下载",
        "返回",
        "English",
        "关于我们",
        "联系我们",
        "友情链接",
    }
)
IRRELEVANT_NOTICE_RE = re.compile(
    r"(民主推荐|干部选拔|干部任免|办公室副主任|主任秘书|岗位聘任|教职工招聘|专职辅导员招聘|人才引进|招标公告|采购公告|中标公示|资产处置|停电通知|停水通知)"
)


def is_relevant_announcement_title(raw_title: str) -> bool:
    """三层标题判定：1) 精确排除独立导航文案 2) 排除明确无关公告 3) 命中招生关键词。"""
    text = re.sub(r"\s+", " ", (raw_title or "")).strip()
    if len(text) < 8 or len(text) > 120:
        return False
    if text in NAV_EXACT_LABELS:
        return False
    if IRRELEVANT_NOTICE_RE.search(text):
        return False
    return bool(KEYWORD_RE.search(text))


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


def parse_split_date_parts(parts: list[str]) -> str | None:
    """解析独立或分离的日期 DOM 节点（如 ['18', '2026.09'] 或 ['2026-09-18']）。"""
    cleaned = [re.sub(r"\s+", " ", p).strip() for p in parts if p and p.strip()]
    if not cleaned:
        return None
    for part in cleaned:
        direct = parse_official_date_key(part)
        if direct:
            return direct
    joined = " ".join(cleaned)
    gm = GLUED_DD_YYYYMM_RE.match(joined)
    if gm:
        day, year, month = int(gm.group(1)), int(gm.group(2)), int(gm.group(3))
        try:
            return date(year, month, day).isoformat()
        except ValueError:
            return None
    day_val: int | None = None
    ym_val: tuple[int, int] | None = None
    for part in cleaned:
        ym = SPLIT_YYYYMM_RE.match(part)
        if ym:
            ym_val = (int(ym.group(1)), int(ym.group(2)))
            continue
        dm = SPLIT_DAY_RE.match(part)
        if dm and day_val is None:
            day_val = int(dm.group(1))
    if ym_val and day_val is not None:
        try:
            return date(ym_val[0], ym_val[1], day_val).isoformat()
        except ValueError:
            return None
    return None


def extract_date_and_clean_title(
    raw_text: str,
    *,
    attr_title: str | None = None,
    date_parts: list[str] | None = None,
    title_parts: list[str] | None = None,
) -> tuple[str, str | None, str | None]:
    """优先使用独立日期节点与标题节点，其次解析粘连/内嵌日期；绝不删除 2027年 等招生年份。

    返回 (clean_title, published_at_raw, published_date)。
    """
    norm_text = re.sub(r"\s+", " ", (raw_text or "")).strip()
    parsed_date: str | None = None
    raw_date: str | None = None

    # 1. 优先独立日期 DOM 节点（如 <em>18</em><span>2026.09</span>）
    if date_parts:
        parsed_date = parse_split_date_parts(date_parts)
        if parsed_date:
            raw_date = parsed_date

    # 2. 选择最干净的标题来源（DOM title/name 节点 > a[title] > 原始拼接文本）
    dom_title = re.sub(r"\s+", " ", " ".join(title_parts or [])).strip()
    clean_attr = re.sub(r"\s+", " ", (attr_title or "")).strip()
    if dom_title and len(dom_title) >= 6:
        candidate_title = dom_title
    elif clean_attr and len(clean_attr) >= 6 and not GLUED_DD_YYYYMM_RE.match(clean_attr):
        candidate_title = clean_attr
    else:
        candidate_title = norm_text

    # 3. 处理 182026.09 / 18 2026.09 粘连前缀（只剥离前缀日期，保留 2027年）
    gm = GLUED_DD_YYYYMM_RE.match(candidate_title)
    if gm:
        day, year, month = int(gm.group(1)), int(gm.group(2)), int(gm.group(3))
        try:
            iso = date(year, month, day).isoformat()
            if not parsed_date:
                parsed_date = iso
                raw_date = iso
            stripped = candidate_title[gm.end() :].strip(" -|[]()（）")
            if len(stripped) >= 6:
                candidate_title = stripped
        except ValueError:
            pass

    if not parsed_date:
        gm_raw = GLUED_DD_YYYYMM_RE.match(norm_text)
        if gm_raw:
            day, year, month = int(gm_raw.group(1)), int(gm_raw.group(2)), int(gm_raw.group(3))
            try:
                iso = date(year, month, day).isoformat()
                parsed_date = iso
                raw_date = iso
            except ValueError:
                pass

    # 4. 兜底提取完整 YYYY-MM-DD（仅剥离精确匹配的完整日期，不误伤 2027年）
    if not parsed_date:
        dm = DATE_RE.search(norm_text)
        if dm:
            raw_date = dm.group(1)
            parsed_date = parse_official_date_key(raw_date)
            stripped = DATE_RE.sub("", candidate_title).strip(" -|[]()（）")
            if len(stripped) >= 6:
                candidate_title = stripped
    elif DATE_RE.search(candidate_title):
        stripped = DATE_RE.sub("", candidate_title).strip(" -|[]()（）")
        if len(stripped) >= 6:
            candidate_title = stripped

    candidate_title = LEADING_BULLET_RE.sub("", candidate_title).strip()
    if len(candidate_title) < 6:
        candidate_title = LEADING_BULLET_RE.sub("", norm_text).strip()
    return candidate_title[:240], raw_date, parsed_date


class _LinkExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._href: str | None = None
        self._attr_title: str | None = None
        self._parts: list[str] = []
        self._date_parts: list[str] = []
        self._title_parts: list[str] = []
        self._tag_stack: list[tuple[str, bool, bool]] = []
        self.links: list[dict[str, object]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = dict(attrs)
        if t == "a":
            self._href = attr_map.get("href")
            self._attr_title = attr_map.get("title")
            self._parts = []
            self._date_parts = []
            self._title_parts = []
            self._tag_stack = []
            return
        if self._href is not None:
            cls = attr_map.get("class") or ""
            in_date = bool(self._tag_stack and self._tag_stack[-1][1]) or bool(
                t == "time" or DATE_CLASS_RE.search(cls)
            )
            in_title = bool(self._tag_stack and self._tag_stack[-1][2]) or bool(
                not in_date and TITLE_CLASS_RE.search(cls)
            )
            self._tag_stack.append((t, in_date, in_title))

    def handle_data(self, data: str) -> None:
        if self._href is None:
            return
        text = data.strip()
        if not text:
            return
        self._parts.append(text)
        if self._tag_stack and self._tag_stack[-1][1]:
            self._date_parts.append(text)
        elif self._tag_stack and self._tag_stack[-1][2]:
            self._title_parts.append(text)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "a" and self._href is not None:
            raw_text = re.sub(r"\s+", " ", " ".join(self._parts)).strip()
            if raw_text or self._title_parts or self._attr_title:
                self.links.append(
                    {
                        "href": self._href,
                        "text": raw_text,
                        "attr_title": self._attr_title,
                        "date_parts": list(self._date_parts),
                        "title_parts": list(self._title_parts),
                    }
                )
            self._href = None
            self._attr_title = None
            self._parts = []
            self._date_parts = []
            self._title_parts = []
            self._tag_stack = []
            return
        if self._href is not None and self._tag_stack:
            for i in range(len(self._tag_stack) - 1, -1, -1):
                if self._tag_stack[i][0] == t:
                    del self._tag_stack[i:]
                    break


def _stable_id(iid: str, article_url: str) -> str:
    return hashlib.sha1(f"feed|{iid}|{article_url}".encode()).hexdigest()[:32]


def _extract_from_source(
    item: tuple[str, str],
) -> tuple[str, str, str, list[dict[str, str | None]]]:
    """返回 (institution_id, source_url, status, rows)。status ∈ ok/restricted/error/empty。"""
    iid, source_url = item
    found: list[dict[str, str | None]] = []
    try:
        with httpx.Client(
            timeout=TIMEOUT,
            follow_redirects=True,
            verify=SSL_CTX,
            headers={"User-Agent": "BaoyanInfoFeedWatch/0.2 (public announcements only)"},
        ) as client:
            r = client.get(source_url)
            if r.status_code in (401, 403, 412, 418, 429):
                return iid, source_url, "restricted", []
            if r.status_code >= 400:
                return iid, source_url, "error", []
            ctype = r.headers.get("content-type", "")
            if "html" not in ctype.lower() and ctype:
                return iid, source_url, "empty", []
            raw_html = r.text[:400_000]
    except Exception:
        return iid, source_url, "error", []

    parser = _LinkExtractor()
    try:
        parser.feed(raw_html)
    except Exception:
        return iid, source_url, "error", []

    base_host = (urlparse(source_url).hostname or "").lower()
    seen_urls: set[str] = set()
    for link in parser.links:
        href = str(link["href"])
        raw_text = str(link["text"])
        attr_title = str(link["attr_title"]) if link.get("attr_title") else None
        date_parts = [str(x) for x in (link.get("date_parts") or [])]  # type: ignore[union-attr]
        title_parts = [str(x) for x in (link.get("title_parts") or [])]  # type: ignore[union-attr]
        if href.startswith(("javascript:", "mailto:", "#")):
            continue
        clean_title, raw_date, parsed_date = extract_date_and_clean_title(
            raw_text,
            attr_title=attr_title,
            date_parts=date_parts,
            title_parts=title_parts,
        )
        if not is_relevant_announcement_title(clean_title):
            continue
        abs_url = urljoin(source_url, href)
        parsed = urlparse(abs_url)
        if parsed.scheme not in ("http", "https"):
            continue
        host = (parsed.hostname or "").lower()
        root_tail = ".".join(base_host.split(".")[-3:])
        if root_tail and root_tail not in host and not host.endswith(".edu.cn"):
            continue
        if abs_url.rstrip("/") == source_url.rstrip("/") or abs_url in seen_urls:
            continue
        seen_urls.add(abs_url)
        found.append(
            {
                "institution_id": iid,
                "source_url": source_url,
                "title": clean_title,
                "article_url": abs_url[:1000],
                "published_at_raw": raw_date,
                "published_date": parsed_date,
            }
        )
        if len(found) >= 6:
            break
    return iid, source_url, ("ok" if found else "empty"), found


def _feed_table_columns(session) -> set[str]:
    """探测目标库 source_feed_update 已存在的列（兼容未升级旧库）。"""
    try:
        return {c["name"] for c in inspect(session.bind).get_columns("source_feed_update")}
    except Exception:
        return set()


def _table_has_b6_columns(session) -> bool:
    """检查目标数据库是否已应用 b6updatesdate01 迁移（避免未迁移时写入崩溃）。"""
    cols = _feed_table_columns(session)
    return "published_date" in cols and "last_checked_at" in cols


def upsert_feed_updates(
    session,
    rows: list[dict[str, str | None]],
    now: datetime,
) -> tuple[int, bool]:
    """幂等写入官网动态：重复巡检仅更新 last_checked_at。
    绝不覆盖 title/raw_*/corrected_*/is_hidden/manual_verified_*/row_version/first_seen_at
    或已核验的非空 published_date。
    若目标库尚未执行 b6updatesdate01 或 d1batch23a，自动降级兼容写入避免定时任务崩溃。
    """
    cols = _feed_table_columns(session)
    has_b6 = "published_date" in cols and "last_checked_at" in cols
    has_23a = "raw_title" in cols and "is_hidden" in cols and "row_version" in cols
    if not rows:
        return 0, has_b6

    before = int(session.scalar(select(func.count()).select_from(SourceFeedUpdate)) or 0)

    payload: list[dict[str, object]] = []
    for r in rows:
        rec: dict[str, object] = {
            "id": _stable_id(str(r["institution_id"]), str(r["article_url"])),
            "institution_id": str(r["institution_id"]),
            "source_url": str(r["source_url"]),
            "title": str(r["title"]),
            "article_url": str(r["article_url"]),
            "title_hash": hashlib.sha256(str(r["title"]).encode()).hexdigest(),
            "published_at_raw": r["published_at_raw"],
            "first_seen_at": now,
        }
        if has_b6:
            rec["published_date"] = r.get("published_date") or parse_official_date_key(
                r["published_at_raw"]
            )
            rec["last_checked_at"] = now
        if has_23a:
            rec["raw_title"] = str(r.get("raw_title") or r["title"])
            rec["raw_published_at_text"] = r.get("raw_published_at_text") or r["published_at_raw"]
            rec["raw_article_url"] = str(r["article_url"])
            rec["is_hidden"] = False
            rec["row_version"] = 1
        payload.append(rec)

    # SQLAlchemy 会对 ORM Table 自动补 Python 侧 default 列（如 is_hidden/row_version），
    # 面对尚未升级 b6/d1batch23a 的旧库时，必须按实际存在列构造轻量 Table。
    base_col_defs = [
        Column("id", String(64)),
        Column("institution_id", String(16)),
        Column("source_url", String(1024)),
        Column("title", String(512)),
        Column("article_url", String(1024)),
        Column("title_hash", String(64)),
        Column("published_at_raw", String(64)),
        Column("first_seen_at", DateTime(timezone=True)),
    ]
    if has_b6:
        base_col_defs.extend(
            [
                Column("published_date", String(10)),
                Column("last_checked_at", DateTime(timezone=True)),
            ]
        )
    if has_23a:
        base_col_defs.extend(
            [
                Column("raw_title", String(512)),
                Column("raw_published_at_text", String(128)),
                Column("raw_article_url", String(1024)),
                Column("corrected_published_date", String(10)),
                Column("is_hidden", Boolean()),
                Column("manual_verified_at", DateTime(timezone=True)),
                Column("row_version", Integer()),
            ]
        )
    table = (
        SourceFeedUpdate.__table__
        if (has_b6 and has_23a)
        else sa_table("source_feed_update", *base_col_defs)
    )
    if session.bind.dialect.name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        stmt = pg_insert(table).values(payload)
        if has_b6 and has_23a:
            stmt = stmt.on_conflict_do_update(
                index_elements=["institution_id", "article_url"],
                set_={
                    "last_checked_at": stmt.excluded.last_checked_at,
                    "published_date": case(
                        (
                            table.c.manual_verified_at.is_(None)
                            & table.c.corrected_published_date.is_(None)
                            & table.c.is_hidden.is_(False),
                            func.coalesce(
                                table.c.published_date,
                                stmt.excluded.published_date,
                            ),
                        ),
                        else_=table.c.published_date,
                    ),
                },
            )
        elif has_b6:
            stmt = stmt.on_conflict_do_update(
                index_elements=["institution_id", "article_url"],
                set_={
                    "last_checked_at": stmt.excluded.last_checked_at,
                    "published_date": func.coalesce(
                        table.c.published_date,
                        stmt.excluded.published_date,
                    ),
                },
            )
        else:
            stmt = stmt.on_conflict_do_nothing(
                index_elements=["institution_id", "article_url"]
            )
        session.execute(stmt)
    else:
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert

        stmt = sqlite_insert(table).values(payload)
        if has_b6 and has_23a:
            stmt = stmt.on_conflict_do_update(
                index_elements=["institution_id", "article_url"],
                set_={
                    "last_checked_at": stmt.excluded.last_checked_at,
                    "published_date": case(
                        (
                            table.c.manual_verified_at.is_(None)
                            & table.c.corrected_published_date.is_(None)
                            & table.c.is_hidden.is_(False),
                            func.coalesce(
                                table.c.published_date,
                                stmt.excluded.published_date,
                            ),
                        ),
                        else_=table.c.published_date,
                    ),
                },
            )
        elif has_b6:
            stmt = stmt.on_conflict_do_update(
                index_elements=["institution_id", "article_url"],
                set_={
                    "last_checked_at": stmt.excluded.last_checked_at,
                    "published_date": func.coalesce(
                        table.c.published_date,
                        stmt.excluded.published_date,
                    ),
                },
            )
        else:
            stmt = stmt.on_conflict_do_nothing(
                index_elements=["institution_id", "article_url"]
            )
        session.execute(stmt)
    session.commit()
    total = int(session.scalar(select(func.count()).select_from(SourceFeedUpdate)) or 0)
    return total - before, has_b6


def main() -> None:
    schools_dir = DATA_DIR / "schools"
    targets: list[tuple[str, str]] = []
    seen_src: set[tuple[str, str]] = set()
    configured_schools: set[str] = set()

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
        if school_urls:
            configured_schools.add(iid)
        for u in school_urls:
            key = (iid, u)
            if key not in seen_src:
                seen_src.add(key)
                targets.append(key)

    reachable_schools: set[str] = set()
    notice_schools: set[str] = set()
    restricted_sources = 0
    error_sources = 0
    discovered: list[dict[str, str | None]] = []

    with ThreadPoolExecutor(max_workers=12) as pool:
        for iid, _src, status, batch in pool.map(_extract_from_source, targets):
            if status in ("ok", "empty"):
                reachable_schools.add(iid)
            elif status == "restricted":
                restricted_sources += 1
            else:
                error_sources += 1
            if batch:
                notice_schools.add(iid)
                discovered.extend(batch)

    deduped: dict[tuple[str, str], dict[str, str | None]] = {}
    for row in discovered:
        key = (str(row["institution_id"]), str(row["article_url"]))
        if key not in deduped:
            deduped[key] = row
    rows = list(deduped.values())

    checked_at = datetime.now(UTC)
    summary = {
        "checked_at": checked_at.isoformat(),
        "configured_targets": len(configured_schools),
        "checked_sources": len(targets),
        "reachable_schools": len(reachable_schools),
        "schools_with_notices": len(notice_schools),
        "skipped_restricted_sources": restricted_sources,
        "failed_sources": error_sources,
        "discovered_links": len(rows),
        "db_written": False,
        "schema_has_b6_cols": None,
        "inserted": 0,
        "total_feed_updates": None,
    }

    db_url = os.getenv("DATABASE_URL")
    if not db_url:
        print("DATABASE_URL not set; skipping DB write.")
        print("FEED_WATCH_SUMMARY=" + json.dumps(summary, ensure_ascii=False))
        return

    configure_database(db_url)
    with get_session_factory()() as session:
        inserted, has_b6 = upsert_feed_updates(session, rows, checked_at)
        total = int(session.scalar(select(func.count()).select_from(SourceFeedUpdate)) or 0)
        summary["db_written"] = True
        summary["schema_has_b6_cols"] = has_b6
        summary["inserted"] = inserted
        summary["total_feed_updates"] = total
        if not has_b6:
            print(
                "WARNING: source_feed_update missing b6updatesdate01 columns; "
                "ran safe base-column insert. Please run `alembic upgrade head`."
            )
    print("FEED_WATCH_SUMMARY=" + json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
