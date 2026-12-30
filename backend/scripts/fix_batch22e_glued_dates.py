"""Batch 22E / 23A-3 存量官网公告粘连日期修复脚本（默认 --dry-run）。
支持不可覆盖备份、版本冲突保护、异常零半写回滚与审计日志。

特性：
  1. 预览与实写共用同一个 `build_repair_plan()` 函数，保证 dry-run 与 --apply 完全一致。
  2. 已有有效日期与新解析日期冲突时，绝不自动覆盖，而是单独写入 conflicts[]。
  3. 已人工核验或人工校正过的记录自动跳过，写入 skipped[]。
  4. 执行前以独占模式（'x'）写出不可覆盖备份 JSON（含 batch_id、ID、前后值、版本与校验）。
  5. 执行与回滚均检查当前 row_version 与内容快照；若修复后被他人编辑，跳过并报告，绝不覆盖新修改。
  6. 单事务提交并写入 audit_log；任意异常全量回滚，零半写。

用法：
  cd backend
  python -m scripts.fix_batch22e_glued_dates
  python -m scripts.fix_batch22e_glued_dates --apply --backup backup_23a3.json
  python -m scripts.fix_batch22e_glued_dates --rollback backup_23a3.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from sqlalchemy import inspect, select
from sqlalchemy.orm import Session

from app.admin_ops import sanitize_audit_payload
from app.check_updates import extract_date_and_clean_title, parse_official_date_key
from app.db import configure_database, get_session_factory
from app.models import AuditLog, SourceFeedUpdate


def _sha256_json(obj: Any) -> str:
    raw = json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _has_23a_columns(session: Session) -> bool:
    try:
        cols = {c["name"] for c in inspect(session.bind).get_columns("source_feed_update")}
        return {"row_version", "raw_title", "manual_verified_at", "corrected_title"} <= cols
    except Exception:
        return False


def _snapshot_row(rec: SourceFeedUpdate, *, has_23a: bool) -> dict[str, Any]:
    snap: dict[str, Any] = {
        "title": rec.title,
        "title_hash": rec.title_hash,
        "published_at_raw": rec.published_at_raw,
        "published_date": rec.published_date,
    }
    if has_23a:
        snap["raw_title"] = rec.raw_title
        snap["row_version"] = int(rec.row_version)
    return snap


def build_repair_plan(session: Session, *, has_23a: bool | None = None) -> dict[str, Any]:
    """生成修复计划（预览与实际写入严格共用本函数，保证结果完全一致）。"""
    use_23a = _has_23a_columns(session) if has_23a is None else has_23a
    rows = session.scalars(select(SourceFeedUpdate).order_by(SourceFeedUpdate.id.asc())).all()

    planned: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []

    for rec in rows:
        if use_23a and (
            rec.manual_verified_at is not None
            or rec.corrected_title is not None
            or rec.corrected_published_date is not None
        ):
            skipped.append(
                {
                    "id": rec.id,
                    "institution_id": rec.institution_id,
                    "reason": "already_manually_verified_or_corrected",
                }
            )
            continue

        clean_title, raw_date, parsed_date = extract_date_and_clean_title(rec.title)
        existing_date = parse_official_date_key(rec.published_date)
        title_changed = clean_title != rec.title

        # 已有有效日期且与新解析结果不同 -> 冲突，禁止自动改写
        if existing_date and parsed_date and existing_date != parsed_date:
            conflicts.append(
                {
                    "id": rec.id,
                    "institution_id": rec.institution_id,
                    "article_url": rec.article_url,
                    "reason": "existing_date_differs_from_parsed",
                    "existing_date": existing_date,
                    "parsed_date": parsed_date,
                    "title": rec.title,
                }
            )
            continue

        will_update_date = bool(parsed_date and not existing_date)
        if not (title_changed or will_update_date):
            continue

        before = _snapshot_row(rec, has_23a=use_23a)
        new_raw_date = rec.published_at_raw or raw_date
        new_pub_date = existing_date or parsed_date
        after: dict[str, Any] = {
            "title": clean_title,
            "title_hash": hashlib.sha256(clean_title.encode("utf-8")).hexdigest(),
            "published_at_raw": new_raw_date,
            "published_date": new_pub_date,
        }
        if use_23a:
            after["raw_title"] = rec.raw_title or rec.title
            after["row_version"] = int(rec.row_version) + 1

        planned.append(
            {
                "id": rec.id,
                "institution_id": rec.institution_id,
                "article_url": rec.article_url,
                "before": before,
                "after": after,
                "checksum": _sha256_json(before),
            }
        )

    plan_digest = _sha256_json(planned)
    return {
        "has_23a": use_23a,
        "scanned_count": len(rows),
        "planned_count": len(planned),
        "skipped_count": len(skipped),
        "conflict_count": len(conflicts),
        "plan_sha256": plan_digest,
        "planned": planned,
        "skipped": skipped,
        "conflicts": conflicts,
    }


def write_immutable_backup(backup_path: Path, batch_id: str, plan: dict[str, Any]) -> None:
    """以独占模式创建备份文件；若同名文件已存在则抛 FileExistsError，防止覆盖历史快照。"""
    payload = {
        "batch_id": batch_id,
        "created_at": datetime.now(UTC).isoformat(),
        "has_23a": bool(plan["has_23a"]),
        "plan_sha256": plan["plan_sha256"],
        "item_count": len(plan["planned"]),
        "items": plan["planned"],
    }
    payload["backup_sha256"] = _sha256_json(payload)
    backup_path.parent.mkdir(parents=True, exist_ok=True)
    with open(backup_path, "x", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)


def apply_repair_plan(
    session: Session,
    plan: dict[str, Any],
    *,
    batch_id: str,
    backup_path: Path,
    actor_id: str = "script:fix_batch22e",
    before_commit_hook: Callable[[], None] | None = None,
) -> dict[str, Any]:
    """按预览计划原子执行修复（含备份重名保护、并发校验与 audit_log）。"""
    use_23a = bool(plan["has_23a"])
    items: list[dict[str, Any]] = plan["planned"]
    if not items:
        return {
            "batch_id": batch_id,
            "applied_count": 0,
            "skipped_changed": [],
            "backup_path": None,
        }

    # 先写不可覆盖备份（重名时直接中止，尚未触碰数据库）
    write_immutable_backup(backup_path, batch_id, plan)

    now = datetime.now(UTC)
    applied: list[dict[str, Any]] = []
    skipped_changed: list[dict[str, Any]] = []

    try:
        for item in items:
            rec = session.get(SourceFeedUpdate, item["id"])
            if rec is None:
                skipped_changed.append({"id": item["id"], "reason": "row_deleted"})
                continue
            current_snap = _snapshot_row(rec, has_23a=use_23a)
            if _sha256_json(current_snap) != item["checksum"]:
                skipped_changed.append({"id": item["id"], "reason": "row_modified_since_preview"})
                continue

            after = item["after"]
            rec.title = after["title"]
            rec.title_hash = after["title_hash"]
            rec.published_at_raw = after["published_at_raw"]
            rec.published_date = after["published_date"]
            if use_23a:
                rec.raw_title = after["raw_title"]
                rec.row_version = int(after["row_version"])
                rec.updated_at = now

            session.add(
                AuditLog(
                    id=uuid4().hex,
                    actor_type="script",
                    actor_id=actor_id,
                    action="feed_update.batch_repair",
                    entity_type="source_feed_update",
                    entity_id=rec.id,
                    before_json=sanitize_audit_payload(item["before"]),
                    after_json=sanitize_audit_payload(after),
                    reason=f"batch_repair:{batch_id}",
                    created_at=now,
                )
            )
            applied.append({"id": rec.id, "after_version": after.get("row_version")})

        if before_commit_hook is not None:
            before_commit_hook()

        session.commit()
        return {
            "batch_id": batch_id,
            "applied_count": len(applied),
            "applied": applied,
            "skipped_changed": skipped_changed,
            "backup_path": str(backup_path),
            "plan_sha256": plan["plan_sha256"],
        }
    except Exception:
        session.rollback()
        raise


def rollback_from_backup(
    session: Session,
    backup_path: Path,
    *,
    actor_id: str = "script:fix_batch22e_rollback",
) -> dict[str, Any]:
    """校验备份完整性、当前版本与内容快照；修复后被人工编辑的记录跳过并报告。"""
    raw = json.loads(backup_path.read_text(encoding="utf-8"))
    saved_sha = raw.pop("backup_sha256", None)
    if saved_sha and _sha256_json(raw) != saved_sha:
        raise ValueError("备份文件校验失败（backup_sha256 不匹配），拒绝回滚。")

    use_23a = bool(raw.get("has_23a", False)) and _has_23a_columns(session)
    batch_id = str(raw.get("batch_id", "unknown"))
    items: list[dict[str, Any]] = list(raw.get("items", []))
    now = datetime.now(UTC)

    restored: list[str] = []
    skipped_edited: list[dict[str, Any]] = []

    try:
        for item in items:
            rec = session.get(SourceFeedUpdate, item["id"])
            if rec is None:
                skipped_edited.append({"id": item["id"], "reason": "row_missing"})
                continue
            current = _snapshot_row(rec, has_23a=use_23a)
            expected_after = item["after"]
            if (
                current["title"] != expected_after["title"]
                or current["published_date"] != expected_after["published_date"]
                or (
                    use_23a
                    and int(current.get("row_version", 1))
                    != int(expected_after.get("row_version", 1))
                )
            ):
                skipped_edited.append(
                    {
                        "id": item["id"],
                        "reason": "edited_after_repair_skip_rollback",
                        "current_version": current.get("row_version"),
                        "expected_version": expected_after.get("row_version"),
                    }
                )
                continue

            before = item["before"]
            rec.title = before["title"]
            rec.title_hash = before["title_hash"]
            rec.published_at_raw = before["published_at_raw"]
            rec.published_date = before["published_date"]
            if use_23a:
                rec.row_version = int(current["row_version"]) + 1
                rec.updated_at = now

            session.add(
                AuditLog(
                    id=uuid4().hex,
                    actor_type="script",
                    actor_id=actor_id,
                    action="feed_update.batch_repair_rollback",
                    entity_type="source_feed_update",
                    entity_id=rec.id,
                    before_json=sanitize_audit_payload(current),
                    after_json=sanitize_audit_payload(
                        _snapshot_row(rec, has_23a=use_23a)
                    ),
                    reason=f"rollback:{batch_id}",
                    created_at=now,
                )
            )
            restored.append(rec.id)

        session.commit()
        return {
            "batch_id": batch_id,
            "restored_count": len(restored),
            "restored_ids": restored,
            "skipped_edited": skipped_edited,
        }
    except Exception:
        session.rollback()
        raise


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true", help="真正写入数据库（默认 dry-run）")
    parser.add_argument(
        "--backup",
        default="batch22e_updates_backup.json",
        help="执行修复前导出的不可覆盖快照路径",
    )
    parser.add_argument("--batch-id", default=None, help="自定义批次编号")
    parser.add_argument("--rollback", default=None, help="根据备份 JSON 安全回滚")
    args = parser.parse_args()

    db_url = os.getenv("DATABASE_URL")
    if not db_url:
        raise SystemExit("DATABASE_URL not set")
    configure_database(db_url)

    with get_session_factory()() as session:
        if args.rollback:
            result = rollback_from_backup(session, Path(args.rollback))
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return

        plan = build_repair_plan(session)
        print(json.dumps(plan, ensure_ascii=False, indent=2))
        if not args.apply:
            print("DRY-RUN only. Pass --apply --backup <new_file.json> to persist.")
            return

        batch_id = args.batch_id or f"b23a3-{datetime.now(UTC).strftime('%Y%m%dT%H%M%SZ')}"
        applied = apply_repair_plan(
            session,
            plan,
            batch_id=batch_id,
            backup_path=Path(args.backup),
        )
        print(json.dumps(applied, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
