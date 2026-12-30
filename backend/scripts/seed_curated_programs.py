"""Batch 23B-1: 将 public/data/curated-programs.json 幂等导入数据库。

保护规则：
  1. 以稳定项目 id 为唯一标识，绝不因共用 portalUrl / officialUrl 误合并。
  2. 已有记录且 is_manually_managed=True 或 row_version > 1 时，绝不覆盖。
  3. 同步建立不可变 version_number=1 快照与 program_announcement 多对多关联。
     未匹配到 source_feed_update 的项目仍保留 article_url、标题与日期（feed_update_id=NULL）。
  4. 单事务写入，失败全回滚。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import configure_database, get_session_factory
from app.models import (
    CuratedProgramRecord,
    CuratedProgramVersion,
    Institution,
    ProgramAnnouncementLink,
    SourceFeedUpdate,
)

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_PROGRAMS_PATH = REPO_ROOT / "public" / "data" / "curated-programs.json"
DEFAULT_COVERAGE_PATH = REPO_ROOT / "public" / "data" / "coverage-index.json"


def _stable_id(*parts: str) -> str:
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:32]


def _load_geo_map(coverage_path: Path) -> dict[str, dict[str, str]]:
    if not coverage_path.exists():
        return {}
    raw = json.loads(coverage_path.read_text(encoding="utf-8"))
    out: dict[str, dict[str, str]] = {}
    for row in raw.get("data", []):
        out[str(row["id"])] = {
            "province": str(row.get("province") or ""),
            "city": str(row.get("city") or ""),
        }
    return out


def seed_curated_programs(
    session: Session,
    *,
    programs_path: Path = DEFAULT_PROGRAMS_PATH,
    coverage_path: Path = DEFAULT_COVERAGE_PATH,
    actor_id: str = "seed:curated_programs",
) -> dict[str, Any]:
    raw = json.loads(programs_path.read_text(encoding="utf-8"))
    programs: list[dict[str, Any]] = list(raw.get("programs", []))
    geo_map = _load_geo_map(coverage_path)
    now = datetime.now(UTC)

    valid_insts = {
        str(row_id) for row_id in session.scalars(select(Institution.id)).all()
    }
    feed_by_url = {
        str(u.article_url).strip(): str(u.id)
        for u in session.scalars(select(SourceFeedUpdate)).all()
    }

    inserted = 0
    skipped_existing = 0
    skipped_manual = 0
    skipped_missing_inst: list[str] = []
    linked_announcements = 0
    unmatched_urls = 0

    try:
        for prog in programs:
            pid = str(prog["id"]).strip()
            iid = str(prog["institutionId"]).strip()
            if iid not in valid_insts:
                skipped_missing_inst.append(f"{pid}:{iid}")
                continue

            existing = session.get(CuratedProgramRecord, pid)
            if existing is not None:
                if existing.is_manually_managed or existing.row_version > 1:
                    skipped_manual += 1
                else:
                    skipped_existing += 1
                continue

            geo = geo_map.get(iid, {})
            payload = dict(prog)
            payload.setdefault("province", geo.get("province", ""))
            payload.setdefault("city", geo.get("city", ""))
            payload.setdefault("timezone", "Asia/Shanghai")
            payload.setdefault("sourceStatus", "verified")

            links_snap: list[dict[str, Any]] = []
            ann_url = str(prog.get("announcementUrl") or "").strip()
            if ann_url:
                feed_id = feed_by_url.get(ann_url)
                if feed_id is None:
                    unmatched_urls += 1
                links_snap.append(
                    {
                        "feedUpdateId": feed_id,
                        "articleUrl": ann_url,
                        "articleTitle": prog.get("announcementTitle") or prog.get("title"),
                        "publishedDate": prog.get("publishedAt") or None,
                        "relationKind": "primary",
                    }
                )
            for rel in prog.get("relatedLinks") or []:
                rel_url = str((rel or {}).get("url") or "").strip()
                if not rel_url or rel_url == ann_url:
                    continue
                feed_id = feed_by_url.get(rel_url)
                if feed_id is None:
                    unmatched_urls += 1
                links_snap.append(
                    {
                        "feedUpdateId": feed_id,
                        "articleUrl": rel_url,
                        "articleTitle": (rel or {}).get("title") or None,
                        "publishedDate": (rel or {}).get("publishedAt") or None,
                        "relationKind": "supplement",
                    }
                )

            ver_id = _stable_id("prog_ver", pid, "1")
            session.add(
                CuratedProgramRecord(
                    id=pid,
                    institution_id=iid,
                    college_unit_id=prog.get("collegeUnitId") or None,
                    parent_program_id=prog.get("schoolReferenceId") or None,
                    status="published",
                    draft_version_id=ver_id,
                    published_version_id=ver_id,
                    draft_revision=1,
                    published_revision=1,
                    is_manually_managed=False,
                    row_version=1,
                    updated_by=actor_id,
                    published_at=now,
                    created_at=now,
                    updated_at=now,
                )
            )
            session.flush()
            session.add(
                CuratedProgramVersion(
                    id=ver_id,
                    program_id=pid,
                    version_number=1,
                    action="import_seed",
                    payload_json=payload,
                    linked_announcements_json=links_snap,
                    diff_summary_json=None,
                    actor_id=actor_id,
                    reason="Batch 23B-1 幂等基线导入",
                    created_at=now,
                )
            )
            for ln in links_snap:
                session.add(
                    ProgramAnnouncementLink(
                        id=_stable_id("prog_ann", pid, ln["articleUrl"], "published"),
                        program_id=pid,
                        feed_update_id=ln["feedUpdateId"],
                        article_url=ln["articleUrl"],
                        article_title=ln["articleTitle"],
                        published_date=ln["publishedDate"],
                        relation_kind=ln["relationKind"],
                        scope="published",
                        created_by=actor_id,
                        created_at=now,
                    )
                )
                linked_announcements += 1
            inserted += 1

        session.commit()
    except Exception:
        session.rollback()
        raise

    return {
        "total_in_json": len(programs),
        "inserted": inserted,
        "skipped_existing": skipped_existing,
        "skipped_manual": skipped_manual,
        "skipped_missing_inst": skipped_missing_inst,
        "linked_announcements": linked_announcements,
        "unmatched_urls": unmatched_urls,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--programs", default=str(DEFAULT_PROGRAMS_PATH))
    parser.add_argument("--coverage", default=str(DEFAULT_COVERAGE_PATH))
    args = parser.parse_args()
    db_url = os.getenv("DATABASE_URL")
    if not db_url:
        raise SystemExit("DATABASE_URL not set")
    configure_database(db_url)
    with get_session_factory()() as session:
        summary = seed_curated_programs(
            session,
            programs_path=Path(args.programs),
            coverage_path=Path(args.coverage),
        )
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
