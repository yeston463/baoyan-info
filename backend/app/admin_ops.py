"""Batch 23A-1: 运营后台 RBAC、脱敏审计、乐观并发锁与同事务原子写入工具。"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import update
from sqlalchemy.orm import Session

from .models import AuditLog, SourceFeedProposal, SourceFeedUpdate

ROLE_RANK: dict[str, int] = {"viewer": 1, "editor": 2, "admin": 3}
ALLOWED_ATTRIBUTION_LEVELS = {"school", "college", "institute", "unknown"}
DATE_KEY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

SENSITIVE_KEY_RE = re.compile(
    r"(token|secret|password|cookie|authorization|sync_?code|email_ciphertext|private_?key|api_?key)",
    re.IGNORECASE,
)


class ForbiddenRoleError(PermissionError):
    """操作者角色权限不足（对应 HTTP 403）。"""


class VersionConflictError(RuntimeError):
    """乐观锁版本冲突（对应 HTTP 409），携带最新行快照供前端差异比对。"""

    def __init__(self, message: str, latest: dict[str, Any]) -> None:
        super().__init__(message)
        self.latest = latest


@dataclass(frozen=True)
class OperatorPrincipal:
    id: str
    name: str
    role: str


def has_role(actual_role: str, required_role: str) -> bool:
    return ROLE_RANK.get(actual_role, 0) >= ROLE_RANK.get(required_role, 999)


def require_role(principal: OperatorPrincipal, required_role: str) -> None:
    if not has_role(principal.role, required_role):
        raise ForbiddenRoleError(
            f"当前角色 {principal.role} 无权执行该操作（需要 {required_role} 及以上）。"
        )


def sanitize_audit_payload(value: Any) -> Any:
    """递归移除凭据、口令哈希、同步码、Cookie 与不必要的个人信息。"""
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for k, v in value.items():
            key = str(k)
            if SENSITIVE_KEY_RE.search(key):
                cleaned[key] = "[REDACTED]"
            else:
                cleaned[key] = sanitize_audit_payload(v)
        return cleaned
    if isinstance(value, list):
        return [sanitize_audit_payload(item) for item in value]
    if isinstance(value, datetime):
        return value.isoformat()
    return value


def serialize_feed_update(rec: SourceFeedUpdate) -> dict[str, Any]:
    return {
        "id": rec.id,
        "institution_id": rec.institution_id,
        "title": rec.title,
        "raw_title": rec.raw_title,
        "raw_published_at_text": rec.raw_published_at_text,
        "raw_article_url": rec.raw_article_url,
        "corrected_title": rec.corrected_title,
        "corrected_published_date": rec.corrected_published_date,
        "published_at_raw": rec.published_at_raw,
        "published_date": rec.published_date,
        "attribution_level": rec.attribution_level,
        "attribution_unit_id": rec.attribution_unit_id,
        "attribution_unit_name": rec.attribution_unit_name,
        "is_hidden": bool(rec.is_hidden),
        "hidden_reason": rec.hidden_reason,
        "hidden_at": rec.hidden_at.isoformat() if rec.hidden_at else None,
        "hidden_by": rec.hidden_by,
        "manual_verified_at": (
            rec.manual_verified_at.isoformat() if rec.manual_verified_at else None
        ),
        "manual_verified_by": rec.manual_verified_by,
        "linked_program_id": rec.linked_program_id,
        "row_version": int(rec.row_version),
        "first_seen_at": rec.first_seen_at.isoformat() if rec.first_seen_at else None,
        "last_checked_at": rec.last_checked_at.isoformat() if rec.last_checked_at else None,
    }


def apply_feed_update_correction(
    session: Session,
    *,
    principal: OperatorPrincipal,
    feed_id: str,
    expected_version: int,
    corrected_title: str | None = None,
    corrected_published_date: str | None = None,
    attribution_level: str | None = None,
    attribution_unit_id: str | None = None,
    attribution_unit_name: str | None = None,
    is_hidden: bool | None = None,
    hidden_reason: str | None = None,
    mark_verified: bool = False,
    reason: str = "",
    before_audit_hook: Callable[[], None] | None = None,
) -> dict[str, Any]:
    """admin 原子更新官网公告（业务变更与 audit_log 同事务提交，失败全回滚）。"""
    require_role(principal, "admin")

    if corrected_published_date is not None and corrected_published_date != "":
        if not DATE_KEY_RE.match(corrected_published_date):
            raise ValueError("corrected_published_date 必须为 YYYY-MM-DD 格式。")
    if attribution_level is not None and attribution_level not in ALLOWED_ATTRIBUTION_LEVELS:
        raise ValueError(f"不支持的归属层级：{attribution_level}")

    now = datetime.now(UTC)
    existing = session.get(SourceFeedUpdate, feed_id)
    if existing is None:
        raise LookupError(f"未找到公告记录：{feed_id}")

    before_snap = serialize_feed_update(existing)
    if int(existing.row_version) != int(expected_version):
        raise VersionConflictError("记录已被其他操作修改，请刷新对比后再提交。", before_snap)

    values: dict[str, Any] = {
        "row_version": int(expected_version) + 1,
        "updated_at": now,
    }
    if corrected_title is not None:
        clean_title = corrected_title.strip()
        if not clean_title:
            raise ValueError("校正后标题不能为空。")
        values["corrected_title"] = clean_title
        values["title"] = clean_title
        values["title_hash"] = hashlib.sha256(clean_title.encode("utf-8")).hexdigest()
    if corrected_published_date is not None:
        values["corrected_published_date"] = corrected_published_date or None
        if corrected_published_date:
            values["published_date"] = corrected_published_date
            values["published_at_raw"] = corrected_published_date
    if attribution_level is not None:
        values["attribution_level"] = attribution_level
        if attribution_level in ("school", "unknown"):
            values["attribution_unit_id"] = None
            values["attribution_unit_name"] = None
        else:
            values["attribution_unit_id"] = attribution_unit_id
            values["attribution_unit_name"] = attribution_unit_name
    if is_hidden is not None:
        values["is_hidden"] = bool(is_hidden)
        if is_hidden:
            values["hidden_at"] = now
            values["hidden_by"] = principal.id
            values["hidden_reason"] = (hidden_reason or reason or "").strip() or None
        else:
            values["hidden_at"] = None
            values["hidden_by"] = None
            values["hidden_reason"] = None
    if mark_verified:
        values["manual_verified_at"] = now
        values["manual_verified_by"] = principal.id

    try:
        stmt = (
            update(SourceFeedUpdate)
            .where(
                SourceFeedUpdate.id == feed_id,
                SourceFeedUpdate.row_version == int(expected_version),
            )
            .values(**values)
        )
        res = session.execute(stmt)
        if res.rowcount != 1:
            session.rollback()
            latest = session.get(SourceFeedUpdate, feed_id)
            raise VersionConflictError(
                "并发修改冲突，未写入任何变更。",
                serialize_feed_update(latest) if latest else before_snap,
            )

        session.flush()
        session.expire(existing)
        updated = session.get(SourceFeedUpdate, feed_id)
        assert updated is not None
        after_snap = serialize_feed_update(updated)

        if before_audit_hook is not None:
            before_audit_hook()

        action = (
            "feed_update.hide"
            if is_hidden is True
            else "feed_update.restore"
            if is_hidden is False
            else "feed_update.correct"
        )
        session.add(
            AuditLog(
                id=uuid4().hex,
                actor_type="admin",
                actor_id=principal.id,
                action=action,
                entity_type="source_feed_update",
                entity_id=feed_id,
                before_json=sanitize_audit_payload(before_snap),
                after_json=sanitize_audit_payload(after_snap),
                reason=(reason or hidden_reason or "后台人工校正").strip()[:400],
                created_at=now,
            )
        )
        session.commit()
        return after_snap
    except VersionConflictError:
        raise
    except Exception:
        session.rollback()
        raise


def submit_feed_proposal(
    session: Session,
    *,
    principal: OperatorPrincipal,
    feed_id: str,
    base_row_version: int,
    reason: str,
    proposed_title: str | None = None,
    proposed_published_date: str | None = None,
    proposed_attribution_level: str | None = None,
    proposed_unit_id: str | None = None,
    proposed_unit_name: str | None = None,
    proposed_is_hidden: bool | None = None,
) -> SourceFeedProposal:
    """editor 及以上提交公告校正提案（不改动公开表，仅入提案池 + 同事务写审计）。"""
    require_role(principal, "editor")
    clean_reason = reason.strip()
    if not clean_reason:
        raise ValueError("请填写校正提案理由。")
    existing = session.get(SourceFeedUpdate, feed_id)
    if existing is None:
        raise LookupError(f"未找到公告记录：{feed_id}")

    now = datetime.now(UTC)
    proposal = SourceFeedProposal(
        id=uuid4().hex,
        feed_update_id=feed_id,
        proposed_title=proposed_title.strip() if proposed_title else None,
        proposed_published_date=proposed_published_date or None,
        proposed_attribution_level=proposed_attribution_level,
        proposed_unit_id=proposed_unit_id,
        proposed_unit_name=proposed_unit_name,
        proposed_is_hidden=proposed_is_hidden,
        reason=clean_reason[:500],
        base_row_version=int(base_row_version),
        status="pending",
        proposed_by=principal.id,
        created_at=now,
    )
    try:
        session.add(proposal)
        session.add(
            AuditLog(
                id=uuid4().hex,
                actor_type=principal.role,
                actor_id=principal.id,
                action="feed_proposal.submit",
                entity_type="source_feed_proposal",
                entity_id=proposal.id,
                before_json={"feed_update_id": feed_id, "base_row_version": int(base_row_version)},
                after_json=sanitize_audit_payload(
                    {
                        "proposed_title": proposal.proposed_title,
                        "proposed_published_date": proposal.proposed_published_date,
                        "proposed_attribution_level": proposal.proposed_attribution_level,
                        "proposed_is_hidden": proposal.proposed_is_hidden,
                    }
                ),
                reason=clean_reason[:400],
                created_at=now,
            )
        )
        session.commit()
        return proposal
    except Exception:
        session.rollback()
        raise