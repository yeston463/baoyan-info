"""Batch 22E 存量官网公告粘连日期修复脚本（默认 --dry-run，支持备份与 --rollback）。

用法：
  # 预览（不写库）
  python -m scripts.fix_batch22e_glued_dates

  # 执行修复并导出回滚快照
  python -m scripts.fix_batch22e_glued_dates --apply --backup backup_22e.json

  # 回滚
  python -m scripts.fix_batch22e_glued_dates --rollback backup_22e.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path

from sqlalchemy import select

from app.check_updates import extract_date_and_clean_title
from app.db import configure_database, get_session_factory
from app.models import SourceFeedUpdate


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true", help="真正写入数据库")
    parser.add_argument(
        "--backup",
        default="batch22e_updates_backup.json",
        help="执行修复前导出的原始值快照路径",
    )
    parser.add_argument("--rollback", default=None, help="根据备份 JSON 回滚")
    args = parser.parse_args()

    db_url = os.getenv("DATABASE_URL")
    if not db_url:
        raise SystemExit("DATABASE_URL not set")
    configure_database(db_url)

    with get_session_factory()() as session:
        if args.rollback:
            snap = json.loads(Path(args.rollback).read_text(encoding="utf-8"))
            restored = 0
            for item in snap:
                rec = session.get(SourceFeedUpdate, item["id"])
                if not rec:
                    continue
                rec.title = item["title"]
                rec.title_hash = item["title_hash"]
                rec.published_at_raw = item["published_at_raw"]
                rec.published_date = item["published_date"]
                restored += 1
            session.commit()
            print(f"ROLLED BACK {restored} rows from {args.rollback}")
            return

        rows = session.scalars(select(SourceFeedUpdate)).all()
        changes: list[dict[str, object]] = []
        backups: list[dict[str, object]] = []

        for rec in rows:
            clean_title, raw_date, parsed_date = extract_date_and_clean_title(rec.title)
            title_changed = clean_title != rec.title
            date_changed = bool(parsed_date and rec.published_date != parsed_date)
            if not (title_changed or date_changed):
                continue
            backups.append(
                {
                    "id": rec.id,
                    "title": rec.title,
                    "title_hash": rec.title_hash,
                    "published_at_raw": rec.published_at_raw,
                    "published_date": rec.published_date,
                }
            )
            changes.append(
                {
                    "id": rec.id,
                    "institution_id": rec.institution_id,
                    "article_url": rec.article_url,
                    "old_title": rec.title,
                    "new_title": clean_title,
                    "old_published_at_raw": rec.published_at_raw,
                    "new_published_at_raw": raw_date or rec.published_at_raw,
                    "old_published_date": rec.published_date,
                    "new_published_date": parsed_date or rec.published_date,
                }
            )
            if args.apply:
                rec.title = clean_title
                rec.title_hash = hashlib.sha256(clean_title.encode()).hexdigest()
                if raw_date and not rec.published_at_raw:
                    rec.published_at_raw = raw_date
                if parsed_date and not rec.published_date:
                    rec.published_date = parsed_date

        print(json.dumps({"count": len(changes), "changes": changes}, ensure_ascii=False, indent=2))
        if args.apply:
            Path(args.backup).write_text(
                json.dumps(backups, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            session.commit()
            print(f"APPLIED {len(changes)} updates; backup saved to {args.backup}")
        else:
            print("DRY-RUN only. Pass --apply to persist.")


if __name__ == "__main__":
    main()
