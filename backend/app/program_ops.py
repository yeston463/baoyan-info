"""Batch 23B-2 / 23B-3: 招生项目草稿、公告多对多、发布、下架与不可变历史版本恢复事务逻辑。"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from .admin_ops import (
    OperatorPrincipal,
    VersionConflictError,
    require_role,
    sanitize_audit_payload,
)
from .models import (
    AuditLog,
    CuratedProgramRecord,
    CuratedProgramVersion,
    ProgramAnnouncementLink,
)


def _compute_diff(
    before: dict[str, Any] | None, after: dict[str, Any]
) -> list[dict[str, Any]]:
    b = before or {}
    keys = sorted(set(b.keys()) | set(after.keys()))
    diffs: list[dict[str, Any]] = []
    for k in keys:
        if k in ("updatedAt", "verifiedAt"):
            continue
        if b.get(k) != after.get(k):
            diffs.append({"field": k, "before": b.get(k), "after": after.get(k)})
    return diffs


def _next_version_number(session: Session, program_id: str) -> int:
    max_v = session.scalar(
        select(func.max(CuratedProgramVersion.version_number)).where(
            CuratedProgramVersion.program_id == program_id
        )
    )
    return int(max_v or 0) + 1


def _sync_scope_links(
    session: Session,
    *,
    program_id: str,
    scope: str,
    links: list[dict[str, Any]],
    actor_id: str,
    now: datetime,
) -> None:
    session.execute(
        delete(ProgramAnnouncementLink).where(
            ProgramAnnouncementLink.program_id == program_id,
            ProgramAnnouncementLink.scope == scope,
        )
    )
    seen_urls: set[str] = set()
    for ln in links:
        url = str(ln.get("articleUrl") or "").strip()
        if not url or url in seen_urls:
            continue
        seen_urls.add(url)
        session.add(
            ProgramAnnouncementLink(
                id=uuid4().hex,
                program_id=program_id,
                feed_update_id=ln.get("feedUpdateId") or None,
                article_url=url,
                article_title=ln.get("articleTitle") or None,
                published_date=ln.get("publishedDate") or None,
                relation_kind=str(ln.get("relationKind") or "primary"),
                scope=scope,
                created_by=actor_id,
                created_at=now,
            )
        )


def save_program_draft(
    session: Session,
    *,
    principal: OperatorPrincipal,
    program_id: str,
    payload: dict[str, Any],
    links: list[dict[str, Any]],
    expected_row_version: int | None,
    reason: str = "保存项目草稿",
    action: str = "edit_draft",
) -> dict[str, Any]:
    """editor 及以上新建/编辑草稿：严禁改动 published_version_id 或 scope='published' 关联。"""
    require_role(principal, "editor")
    now = datetime.now(UTC)
    existing = session.get(CuratedProgramRecord, program_id)

    try:
        if existing is None:
            ver_id = uuid4().hex
            rec = CuratedProgramRecord(
                id=program_id,
                institution_id=str(payload["institutionId"]),
                college_unit_id=payload.get("collegeUnitId") or None,
                parent_program_id=payload.get("schoolReferenceId") or None,
                status="draft",
                draft_version_id=ver_id,
                published_version_id=None,
                draft_revision=1,
                published_revision=0,
                is_manually_managed=True,
                row_version=1,
                updated_by=principal.id,
                created_at=now,
                updated_at=now,
            )
            session.add(rec)
            session.flush()
            session.add(
                CuratedProgramVersion(
                    id=ver_id,
                    program_id=program_id,
                    version_number=1,
                    action="create_draft",
                    payload_json=payload,
                    linked_announcements_json=links,
                    diff_summary_json=None,
                    actor_id=principal.id,
                    reason=reason,
                    created_at=now,
                )
            )
            _sync_scope_links(
                session,
                program_id=program_id,
                scope="draft",
                links=links,
                actor_id=principal.id,
                now=now,
            )
            session.add(
                AuditLog(
                    id=uuid4().hex,
                    actor_type=principal.role,
                    actor_id=principal.id,
                    action="curated_program.create_draft",
                    entity_type="curated_program",
                    entity_id=program_id,
                    before_json=None,
                    after_json=sanitize_audit_payload({"version": 1, "status": "draft"}),
                    reason=reason,
                    created_at=now,
                )
            )
            session.commit()
            return {"id": program_id, "status": "draft", "row_version": 1, "version_id": ver_id}

        if expected_row_version is None or int(existing.row_version) != int(expected_row_version):
            raise VersionConflictError(
                "项目已被他人修改，请刷新对比。",
                {"id": existing.id, "row_version": existing.row_version, "status": existing.status},
            )

        prev_ver = (
            session.get(CuratedProgramVersion, existing.draft_version_id)
            if existing.draft_version_id
            else None
        )
        next_num = _next_version_number(session, program_id)
        ver_id = uuid4().hex
        diff = _compute_diff(prev_ver.payload_json if prev_ver else None, payload)

        res = session.execute(
            update(CuratedProgramRecord)
            .where(
                CuratedProgramRecord.id == program_id,
                CuratedProgramRecord.row_version == int(expected_row_version),
            )
            .values(
                college_unit_id=payload.get("collegeUnitId") or None,
                parent_program_id=payload.get("schoolReferenceId") or None,
                draft_version_id=ver_id,
                draft_revision=next_num,
                is_manually_managed=True,
                row_version=int(expected_row_version) + 1,
                updated_by=principal.id,
                updated_at=now,
            )
        )
        if res.rowcount != 1:
            session.rollback()
            raise VersionConflictError("并发冲突，草稿未保存。", {"id": program_id})

        session.add(
            CuratedProgramVersion(
                id=ver_id,
                program_id=program_id,
                version_number=next_num,
                action=action,
                payload_json=payload,
                linked_announcements_json=links,
                diff_summary_json=diff,
                actor_id=principal.id,
                reason=reason,
                created_at=now,
            )
        )
        _sync_scope_links(
            session,
            program_id=program_id,
            scope="draft",
            links=links,
            actor_id=principal.id,
            now=now,
        )
        session.add(
            AuditLog(
                id=uuid4().hex,
                actor_type=principal.role,
                actor_id=principal.id,
                action=f"curated_program.{action}",
                entity_type="curated_program",
                entity_id=program_id,
                before_json={"row_version": int(expected_row_version)},
                after_json={"row_version": int(expected_row_version) + 1, "version_id": ver_id},
                reason=reason,
                created_at=now,
            )
        )
        session.commit()
        return {
            "id": program_id,
            "status": existing.status,
            "row_version": int(expected_row_version) + 1,
            "version_id": ver_id,
            "version_number": next_num,
        }
    except VersionConflictError:
        raise
    except Exception:
        session.rollback()
        raise


def publish_program_draft(
    session: Session,
    *,
    principal: OperatorPrincipal,
    program_id: str,
    expected_row_version: int,
    reason: str,
) -> dict[str, Any]:
    """admin 将当前草稿正式发布为不可变新版本并同步 published M2M 关联。"""
    require_role(principal, "admin")
    rec = session.get(CuratedProgramRecord, program_id)
    if rec is None:
        raise LookupError(f"未找到项目：{program_id}")
    if int(rec.row_version) != int(expected_row_version):
        raise VersionConflictError(
            "并发发布冲突，请刷新核对最新状态。",
            {"id": rec.id, "row_version": rec.row_version, "status": rec.status},
        )
    draft_ver = session.get(CuratedProgramVersion, rec.draft_version_id)
    if draft_ver is None:
        raise ValueError("不存在可发布的草稿版本。")
    pub_prev = (
        session.get(CuratedProgramVersion, rec.published_version_id)
        if rec.published_version_id
        else None
    )

    now = datetime.now(UTC)
    next_num = _next_version_number(session, program_id)
    new_ver_id = uuid4().hex
    diff = _compute_diff(pub_prev.payload_json if pub_prev else None, draft_ver.payload_json)

    try:
        res = session.execute(
            update(CuratedProgramRecord)
            .where(
                CuratedProgramRecord.id == program_id,
                CuratedProgramRecord.row_version == int(expected_row_version),
            )
            .values(
                status="published",
                draft_version_id=new_ver_id,
                published_version_id=new_ver_id,
                draft_revision=next_num,
                published_revision=next_num,
                is_manually_managed=True,
                row_version=int(expected_row_version) + 1,
                updated_by=principal.id,
                published_at=now,
                unpublished_at=None,
                updated_at=now,
            )
        )
        if res.rowcount != 1:
            session.rollback()
            raise VersionConflictError("并发发布冲突。", {"id": program_id})

        session.add(
            CuratedProgramVersion(
                id=new_ver_id,
                program_id=program_id,
                version_number=next_num,
                action="publish",
                payload_json=draft_ver.payload_json,
                linked_announcements_json=draft_ver.linked_announcements_json,
                diff_summary_json=diff,
                actor_id=principal.id,
                reason=reason,
                created_at=now,
            )
        )
        _sync_scope_links(
            session,
            program_id=program_id,
            scope="published",
            links=list(draft_ver.linked_announcements_json or []),
            actor_id=principal.id,
            now=now,
        )
        session.add(
            AuditLog(
                id=uuid4().hex,
                actor_type="admin",
                actor_id=principal.id,
                action="curated_program.publish",
                entity_type="curated_program",
                entity_id=program_id,
                before_json={
                    "status": rec.status,
                    "published_version_id": rec.published_version_id,
                    "row_version": int(expected_row_version),
                },
                after_json={
                    "status": "published",
                    "published_version_id": new_ver_id,
                    "version_number": next_num,
                    "row_version": int(expected_row_version) + 1,
                },
                reason=reason,
                created_at=now,
            )
        )
        session.commit()
        return {
            "id": program_id,
            "status": "published",
            "version_id": new_ver_id,
            "version_number": next_num,
            "row_version": int(expected_row_version) + 1,
        }
    except VersionConflictError:
        raise
    except Exception:
        session.rollback()
        raise


def unpublish_program(
    session: Session,
    *,
    principal: OperatorPrincipal,
    program_id: str,
    expected_row_version: int,
    reason: str,
) -> dict[str, Any]:
    """admin 下架项目：保留主记录与所有历史版本，写入下架新版本与 audit_log。"""
    require_role(principal, "admin")
    rec = session.get(CuratedProgramRecord, program_id)
    if rec is None:
        raise LookupError(f"未找到项目：{program_id}")
    if int(rec.row_version) != int(expected_row_version):
        raise VersionConflictError("并发下架冲突。", {"id": rec.id, "row_version": rec.row_version})

    prev_ver = (
        session.get(CuratedProgramVersion, rec.published_version_id or rec.draft_version_id)
    )
    now = datetime.now(UTC)
    next_num = _next_version_number(session, program_id)
    new_ver_id = uuid4().hex

    try:
        res = session.execute(
            update(CuratedProgramRecord)
            .where(
                CuratedProgramRecord.id == program_id,
                CuratedProgramRecord.row_version == int(expected_row_version),
            )
            .values(
                status="unpublished",
                is_manually_managed=True,
                row_version=int(expected_row_version) + 1,
                updated_by=principal.id,
                unpublished_at=now,
                updated_at=now,
            )
        )
        if res.rowcount != 1:
            session.rollback()
            raise VersionConflictError("并发下架冲突。", {"id": program_id})

        session.add(
            CuratedProgramVersion(
                id=new_ver_id,
                program_id=program_id,
                version_number=next_num,
                action="unpublish",
                payload_json=prev_ver.payload_json if prev_ver else {},
                linked_announcements_json=(
                    list(prev_ver.linked_announcements_json or []) if prev_ver else []
                ),
                diff_summary_json=[
                    {"field": "status", "before": rec.status, "after": "unpublished"}
                ],
                actor_id=principal.id,
                reason=reason,
                created_at=now,
            )
        )
        session.add(
            AuditLog(
                id=uuid4().hex,
                actor_type="admin",
                actor_id=principal.id,
                action="curated_program.unpublish",
                entity_type="curated_program",
                entity_id=program_id,
                before_json={"status": rec.status, "row_version": int(expected_row_version)},
                after_json={"status": "unpublished", "row_version": int(expected_row_version) + 1},
                reason=reason,
                created_at=now,
            )
        )
        session.commit()
        return {
            "id": program_id,
            "status": "unpublished",
            "version_id": new_ver_id,
            "version_number": next_num,
            "row_version": int(expected_row_version) + 1,
        }
    except VersionConflictError:
        raise
    except Exception:
        session.rollback()
        raise


def restore_program_version(
    session: Session,
    *,
    principal: OperatorPrincipal,
    program_id: str,
    target_version_id: str,
    expected_row_version: int,
    publish_immediately: bool = False,
    reason: str = "恢复历史版本",
) -> dict[str, Any]:
    """恢复历史版本：强制生成新 version_number，绝不改写或删除旧历史版本。"""
    require_role(principal, "admin")
    rec = session.get(CuratedProgramRecord, program_id)
    if rec is None:
        raise LookupError(f"未找到项目：{program_id}")
    if int(rec.row_version) != int(expected_row_version):
        raise VersionConflictError("并发恢复冲突。", {"id": rec.id, "row_version": rec.row_version})

    target = session.get(CuratedProgramVersion, target_version_id)
    if target is None or target.program_id != program_id:
        raise LookupError("目标历史版本不存在或不属于该项目。")

    now = datetime.now(UTC)
    next_num = _next_version_number(session, program_id)
    new_ver_id = uuid4().hex
    next_status = "published" if publish_immediately else "draft"

    try:
        vals: dict[str, Any] = {
            "status": next_status,
            "draft_version_id": new_ver_id,
            "draft_revision": next_num,
            "is_manually_managed": True,
            "row_version": int(expected_row_version) + 1,
            "updated_by": principal.id,
            "updated_at": now,
        }
        if publish_immediately:
            vals["published_version_id"] = new_ver_id
            vals["published_revision"] = next_num
            vals["published_at"] = now
            vals["unpublished_at"] = None

        res = session.execute(
            update(CuratedProgramRecord)
            .where(
                CuratedProgramRecord.id == program_id,
                CuratedProgramRecord.row_version == int(expected_row_version),
            )
            .values(**vals)
        )
        if res.rowcount != 1:
            session.rollback()
            raise VersionConflictError("并发恢复冲突。", {"id": program_id})

        session.add(
            CuratedProgramVersion(
                id=new_ver_id,
                program_id=program_id,
                version_number=next_num,
                action="restore",
                payload_json=dict(target.payload_json),
                linked_announcements_json=list(target.linked_announcements_json or []),
                diff_summary_json=[
                    {
                        "field": "restoredFromVersion",
                        "before": rec.published_revision,
                        "after": target.version_number,
                    }
                ],
                restored_from_version_id=target.id,
                actor_id=principal.id,
                reason=reason,
                created_at=now,
            )
        )
        _sync_scope_links(
            session,
            program_id=program_id,
            scope="draft",
            links=list(target.linked_announcements_json or []),
            actor_id=principal.id,
            now=now,
        )
        if publish_immediately:
            _sync_scope_links(
                session,
                program_id=program_id,
                scope="published",
                links=list(target.linked_announcements_json or []),
                actor_id=principal.id,
                now=now,
            )
        session.add(
            AuditLog(
                id=uuid4().hex,
                actor_type="admin",
                actor_id=principal.id,
                action="curated_program.restore",
                entity_type="curated_program",
                entity_id=program_id,
                before_json={"row_version": int(expected_row_version), "status": rec.status},
                after_json={
                    "row_version": int(expected_row_version) + 1,
                    "status": next_status,
                    "new_version_id": new_ver_id,
                    "new_version_number": next_num,
                    "restored_from_version_id": target.id,
                },
                reason=reason,
                created_at=now,
            )
        )
        session.commit()
        return {
            "id": program_id,
            "status": next_status,
            "version_id": new_ver_id,
            "version_number": next_num,
            "restored_from_version_number": target.version_number,
            "row_version": int(expected_row_version) + 1,
        }
    except VersionConflictError:
        raise
    except Exception:
        session.rollback()
        raise
