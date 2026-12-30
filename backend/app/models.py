from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def _new_id() -> str:
    return uuid4().hex


def _utcnow() -> datetime:
    return datetime.now(UTC)


# ============================================================
# 1. 院校、校区、招生单元与官方来源（docs/database.md）
# ============================================================


class Institution(Base):
    __tablename__ = "institution"

    id: Mapped[str] = mapped_column(String(16), primary_key=True)  # 001..112
    canonical_name: Mapped[str] = mapped_column(String(128), nullable=False)
    current_display_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    aliases_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    province: Mapped[str] = mapped_column(String(64), nullable=False)
    city: Mapped[str] = mapped_column(String(64), nullable=False)
    moe_211: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    moe_985: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    double_first_class: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    tuimian_eligible: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    tuimian_receiver_only: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    added_2025: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    expansion_group: Mapped[str | None] = mapped_column(String(64), nullable=True)
    data_source_mode: Mapped[str | None] = mapped_column(String(32), nullable=True)
    root_domain: Mapped[str | None] = mapped_column(String(128), nullable=True)
    audit_errors_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    needs_multi_campus_check: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    rename_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    coverage_status: Mapped[str] = mapped_column(String(32), default="待核实", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", nullable=False)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    official_portal_url: Mapped[str | None] = mapped_column(String(512), nullable=True)

    campuses: Mapped[list[Campus]] = relationship(
        back_populates="institution", cascade="all, delete-orphan"
    )


class Campus(Base):
    __tablename__ = "campus"
    __table_args__ = (UniqueConstraint("institution_id", "name", name="uq_campus_inst_name"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    institution_id: Mapped[str] = mapped_column(
        ForeignKey("institution.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    city: Mapped[str] = mapped_column(String(64), nullable=False)
    province: Mapped[str] = mapped_column(String(64), nullable=False)
    admission_unit_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    scope_note: Mapped[str | None] = mapped_column(Text, nullable=True)

    institution: Mapped[Institution] = relationship(back_populates="campuses")
    units: Mapped[list[AcademicUnit]] = relationship(
        back_populates="campus", cascade="all, delete-orphan"
    )


class AcademicUnit(Base):
    __tablename__ = "academic_unit"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    campus_id: Mapped[str] = mapped_column(
        ForeignKey("campus.id", ondelete="CASCADE"), nullable=False
    )
    parent_id: Mapped[str | None] = mapped_column(ForeignKey("academic_unit.id"), nullable=True)
    unit_type: Mapped[str] = mapped_column(String(32), default="college", nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    coverage_status: Mapped[str] = mapped_column(String(32), default="待核实", nullable=False)

    campus: Mapped[Campus] = relationship(back_populates="units")
    sources: Mapped[list[OfficialSource]] = relationship(
        back_populates="academic_unit", cascade="all, delete-orphan"
    )


class OfficialSource(Base):
    __tablename__ = "official_source"
    __table_args__ = (
        UniqueConstraint(
            "academic_unit_id", "url_hash", name="uq_official_source_unit_url_hash"
        ),
        Index("ix_official_source_enabled_next", "enabled", "next_check_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    academic_unit_id: Mapped[str] = mapped_column(
        ForeignKey("academic_unit.id", ondelete="CASCADE"), nullable=False
    )
    url: Mapped[str] = mapped_column(String(1024), nullable=False)
    url_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    source_kind: Mapped[str] = mapped_column(String(32), default="html_list", nullable=False)
    scope_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    check_policy: Mapped[str] = mapped_column(String(64), default="manual", nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    next_check_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    academic_unit: Mapped[AcademicUnit] = relationship(back_populates="sources")


class SourceCheck(Base):
    __tablename__ = "source_check"
    __table_args__ = (Index("ix_source_check_source_started", "source_id", "started_at"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    source_id: Mapped[str] = mapped_column(
        ForeignKey("official_source.id", ondelete="CASCADE"), nullable=False
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    content_hash: Mapped[str | None] = mapped_column(String(128), nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    trace_id: Mapped[str] = mapped_column(String(64), nullable=False)


class CoverageAssertion(Base):
    __tablename__ = "coverage_assertion"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    academic_unit_id: Mapped[str] = mapped_column(
        ForeignKey("academic_unit.id", ondelete="CASCADE"), nullable=False
    )
    admission_year: Mapped[str] = mapped_column(String(8), nullable=False)
    assertion_type: Mapped[str] = mapped_column(String(32), nullable=False)
    evidence_document_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    reviewer_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)


# ============================================================
# 2. 原文快照、归一化机会、批次、事件与变更历史
# ============================================================


class SourceDocument(Base):
    __tablename__ = "source_document"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    source_id: Mapped[str | None] = mapped_column(ForeignKey("official_source.id"), nullable=True)
    canonical_url: Mapped[str] = mapped_column(String(1024), nullable=False)
    discovered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    latest_version_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    document_kind: Mapped[str] = mapped_column(String(32), default="notice", nullable=False)


class DocumentVersion(Base):
    __tablename__ = "document_version"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    document_id: Mapped[str] = mapped_column(
        ForeignKey("source_document.id", ondelete="CASCADE"), nullable=False
    )
    retrieved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    published_at_raw: Mapped[str | None] = mapped_column(String(128), nullable=True)
    title_raw: Mapped[str] = mapped_column(String(512), nullable=False)
    body_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    snapshot_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    mime_type: Mapped[str] = mapped_column(String(128), default="text/html", nullable=False)
    evidence_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)


class Opportunity(Base):
    __tablename__ = "opportunity"
    __table_args__ = (
        UniqueConstraint("stable_key", name="uq_opportunity_stable_key"),
        Index("ix_opportunity_phase_visibility", "phase", "visibility"),
        Index("ix_opportunity_years", "announcement_year", "admission_year"),
    )

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    stable_key: Mapped[str] = mapped_column(String(256), nullable=False)
    institution_id: Mapped[str | None] = mapped_column(
        ForeignKey("institution.id", ondelete="SET NULL"), nullable=True
    )
    school_name: Mapped[str] = mapped_column(String(128), nullable=False)
    school_aliases_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    campus_name: Mapped[str] = mapped_column(String(128), nullable=False)
    unit_name: Mapped[str] = mapped_column(String(160), nullable=False)
    city: Mapped[str] = mapped_column(String(64), nullable=False)
    province: Mapped[str] = mapped_column(String(64), nullable=False)
    tier: Mapped[str] = mapped_column(String(16), nullable=False)  # 985 / 211 / 双一流
    title: Mapped[str] = mapped_column(String(512), nullable=False)
    phase: Mapped[str] = mapped_column(String(32), nullable=False)
    announcement_year: Mapped[str] = mapped_column(String(8), nullable=False)
    activity_year: Mapped[str] = mapped_column(String(8), nullable=False)
    admission_year: Mapped[str | None] = mapped_column(String(8), nullable=True)
    category: Mapped[str] = mapped_column(String(256), nullable=False)
    majors_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    major_codes_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    eligibility: Mapped[str] = mapped_column(Text, nullable=False)
    materials: Mapped[str] = mapped_column(Text, nullable=False)
    source_label: Mapped[str] = mapped_column(String(256), nullable=False)
    source_url: Mapped[str] = mapped_column(String(1024), nullable=False)
    source_healthy: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    source_warning: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_reference_only: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    visibility: Mapped[str] = mapped_column(String(32), default="published", nullable=False)
    posted_at: Mapped[str] = mapped_column(String(32), nullable=False)
    first_seen_at: Mapped[str] = mapped_column(String(64), nullable=False)
    verified_at: Mapped[str] = mapped_column(String(64), nullable=False)
    search_text: Mapped[str] = mapped_column(Text, nullable=False)
    related_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    data_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    batches: Mapped[list[OpportunityBatch]] = relationship(
        back_populates="opportunity",
        cascade="all, delete-orphan",
        order_by="OpportunityBatch.id",
    )
    change_events: Mapped[list[ChangeEvent]] = relationship(
        back_populates="opportunity",
        cascade="all, delete-orphan",
        order_by="ChangeEvent.changed_at.desc()",
    )


class OpportunityBatch(Base):
    __tablename__ = "opportunity_batch"
    __table_args__ = (
        UniqueConstraint("opportunity_id", "batch_label", name="uq_batch_opp_label"),
        Index("ix_batch_status_end", "application_status", "end_at"),
    )

    id: Mapped[str] = mapped_column(String(160), primary_key=True)
    opportunity_id: Mapped[str] = mapped_column(
        ForeignKey("opportunity.id", ondelete="CASCADE"), nullable=False
    )
    batch_label: Mapped[str] = mapped_column(String(160), nullable=False)
    application_status: Mapped[str] = mapped_column(String(32), default="unknown", nullable=False)
    start_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    end_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    start_explicit: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    date_precision: Mapped[str] = mapped_column(String(32), default="unknown", nullable=False)
    timezone: Mapped[str] = mapped_column(String(32), default="Asia/Shanghai", nullable=False)
    deadline_raw: Mapped[str] = mapped_column(String(512), nullable=False)
    rolling_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    cancelled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    filled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    paused_review: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    uncertainty_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    apply_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    majors_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    major_scope_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    cultivation_types_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    updated_from_version_id: Mapped[str | None] = mapped_column(
        ForeignKey("document_version.id"), nullable=True
    )
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)

    opportunity: Mapped[Opportunity] = relationship(back_populates="batches")
    events: Mapped[list[OpportunityEvent]] = relationship(
        back_populates="batch",
        cascade="all, delete-orphan",
        order_by="OpportunityEvent.id",
    )


class OpportunityEvent(Base):
    __tablename__ = "opportunity_event"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    batch_id: Mapped[str] = mapped_column(
        ForeignKey("opportunity_batch.id", ondelete="CASCADE"), nullable=False
    )
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    starts_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ends_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    date_precision: Mapped[str] = mapped_column(String(32), default="unknown", nullable=False)
    raw_text: Mapped[str] = mapped_column(Text, nullable=False)
    source_version_id: Mapped[str | None] = mapped_column(
        ForeignKey("document_version.id"), nullable=True
    )

    batch: Mapped[OpportunityBatch] = relationship(back_populates="events")


class OpportunityUnit(Base):
    __tablename__ = "opportunity_unit"

    batch_id: Mapped[str] = mapped_column(
        ForeignKey("opportunity_batch.id", ondelete="CASCADE"), primary_key=True
    )
    academic_unit_id: Mapped[str] = mapped_column(
        ForeignKey("academic_unit.id", ondelete="CASCADE"), primary_key=True
    )
    scope_type: Mapped[str] = mapped_column(String(32), default="direct", nullable=False)
    evidence_version_id: Mapped[str | None] = mapped_column(
        ForeignKey("document_version.id"), nullable=True
    )


class OpportunityMajor(Base):
    __tablename__ = "opportunity_major"

    batch_id: Mapped[str] = mapped_column(
        ForeignKey("opportunity_batch.id", ondelete="CASCADE"), primary_key=True
    )
    major_code: Mapped[str] = mapped_column(String(32), primary_key=True)
    major_name: Mapped[str] = mapped_column(String(128), nullable=False)
    scope_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_version_id: Mapped[str | None] = mapped_column(
        ForeignKey("document_version.id"), nullable=True
    )


class DocumentOpportunity(Base):
    __tablename__ = "document_opportunity"

    document_version_id: Mapped[str] = mapped_column(
        ForeignKey("document_version.id", ondelete="CASCADE"), primary_key=True
    )
    opportunity_id: Mapped[str] = mapped_column(
        ForeignKey("opportunity.id", ondelete="CASCADE"), primary_key=True
    )
    relation_kind: Mapped[str] = mapped_column(String(32), nullable=False)


class ChangeEvent(Base):
    __tablename__ = "change_event"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    opportunity_id: Mapped[str] = mapped_column(
        ForeignKey("opportunity.id", ondelete="CASCADE"), nullable=False
    )
    batch_id: Mapped[str | None] = mapped_column(
        ForeignKey("opportunity_batch.id", ondelete="SET NULL"), nullable=True
    )
    event_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    field_label: Mapped[str] = mapped_column(String(128), nullable=False)
    old_value: Mapped[str] = mapped_column(Text, nullable=False)
    new_value: Mapped[str] = mapped_column(Text, nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    source_url: Mapped[str] = mapped_column(String(1024), nullable=False)
    verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    changed_at: Mapped[str] = mapped_column(String(64), nullable=False)
    document_version_id: Mapped[str | None] = mapped_column(
        ForeignKey("document_version.id"), nullable=True
    )
    decision: Mapped[str] = mapped_column(String(32), default="auto", nullable=False)
    decided_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    opportunity: Mapped[Opportunity] = relationship(back_populates="change_events")


# ============================================================
# 3. 用户、认证会话、个人记录、通知与投递
# ============================================================


class User(Base):
    __tablename__ = "user_account"
    __table_args__ = (UniqueConstraint("email_lookup_hash", name="uq_user_email_lookup_hash"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    email_ciphertext: Mapped[str] = mapped_column(Text, nullable=False)
    email_lookup_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    role: Mapped[str] = mapped_column(String(24), default="student", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class LoginCode(Base):
    __tablename__ = "login_code"
    __table_args__ = (Index("ix_login_code_email_purpose", "email_lookup_hash", "purpose"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    email_lookup_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    purpose: Mapped[str] = mapped_column(String(32), default="login", nullable=False)
    code_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ip_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class UserSession(Base):
    __tablename__ = "user_session"
    __table_args__ = (UniqueConstraint("token_hash", name="uq_user_session_token_hash"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("user_account.id", ondelete="CASCADE"), nullable=False
    )
    token_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class SavedItem(Base):
    __tablename__ = "saved_item"

    user_id: Mapped[str] = mapped_column(
        ForeignKey("user_account.id", ondelete="CASCADE"), primary_key=True
    )
    batch_id: Mapped[str] = mapped_column(
        ForeignKey("opportunity_batch.id", ondelete="CASCADE"), primary_key=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Application(Base):
    __tablename__ = "application"
    __table_args__ = (UniqueConstraint("user_id", "batch_id", name="uq_application_user_batch"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("user_account.id", ondelete="CASCADE"), nullable=False
    )
    batch_id: Mapped[str] = mapped_column(
        ForeignKey("opportunity_batch.id", ondelete="CASCADE"), nullable=False
    )
    progress: Mapped[str] = mapped_column(String(32), default="准备中", nullable=False)
    result: Mapped[str] = mapped_column(String(32), default="未出结果", nullable=False)
    note_ciphertext: Mapped[str] = mapped_column(Text, default="", nullable=False)
    remind_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )


class NotificationPreference(Base):
    __tablename__ = "notification_preference"

    user_id: Mapped[str] = mapped_column(
        ForeignKey("user_account.id", ondelete="CASCADE"), primary_key=True
    )
    email_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    days_before_json: Mapped[list[int]] = mapped_column(
        JSON, default=lambda: [3, 1], nullable=False
    )
    timezone: Mapped[str] = mapped_column(String(32), default="Asia/Shanghai", nullable=False)


class UserNotification(Base):
    __tablename__ = "user_notification"
    __table_args__ = (UniqueConstraint("event_key", name="uq_user_notification_event_key"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("user_account.id", ondelete="CASCADE"), nullable=False
    )
    application_id: Mapped[str | None] = mapped_column(
        ForeignKey("application.id", ondelete="CASCADE"), nullable=True
    )
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    event_key: Mapped[str] = mapped_column(String(256), nullable=False)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class DeliveryAttempt(Base):
    __tablename__ = "delivery_attempt"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    notification_id: Mapped[str] = mapped_column(
        ForeignKey("user_notification.id", ondelete="CASCADE"), nullable=False
    )
    channel: Mapped[str] = mapped_column(String(24), nullable=False)  # in_app / email
    scheduled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="pending", nullable=False)
    provider_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    attempt_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class BugReport(Base):
    __tablename__ = "bug_report"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    opportunity_id: Mapped[str] = mapped_column(
        ForeignKey("opportunity.id", ondelete="CASCADE"), nullable=False
    )
    batch_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    reporter_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("user_account.id", ondelete="SET NULL"), nullable=True
    )
    reason: Mapped[str] = mapped_column(String(128), nullable=False)
    detail: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="open", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


# ============================================================
# 4. 审核队列、不可覆盖审计日志与任务运行记录
# ============================================================


class ReviewTask(Base):
    __tablename__ = "review_task"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    task_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    document_version_id: Mapped[str | None] = mapped_column(
        ForeignKey("document_version.id"), nullable=True
    )
    opportunity_id: Mapped[str | None] = mapped_column(
        ForeignKey("opportunity.id", ondelete="SET NULL"), nullable=True
    )
    reason_code: Mapped[str] = mapped_column(String(64), nullable=False)
    priority: Mapped[int] = mapped_column(Integer, default=50, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="pending", nullable=False)
    assigned_to: Mapped[str | None] = mapped_column(String(64), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class AuditLog(Base):
    __tablename__ = "audit_log"
    __table_args__ = (Index("ix_audit_log_entity", "entity_type", "entity_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    actor_type: Mapped[str] = mapped_column(String(24), nullable=False)  # system/student/operator
    actor_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(64), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(128), nullable=False)
    before_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    after_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class JobRun(Base):
    __tablename__ = "job_run"
    __table_args__ = (UniqueConstraint("dedupe_key", name="uq_job_run_dedupe_key"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    job_kind: Mapped[str] = mapped_column(String(64), nullable=False)
    dedupe_key: Mapped[str] = mapped_column(String(256), nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="queued", nullable=False)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    attempt: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    trace_id: Mapped[str] = mapped_column(String(64), nullable=False)


# ============================================================
# 5. P0/P1 产品闭环：众包纠错、免注册同步码、官方渠道与合规动态监测
# ============================================================


class LinkFeedback(Base):
    __tablename__ = "link_feedback"
    __table_args__ = (Index("ix_link_feedback_status_created", "status", "created_at"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    institution_id: Mapped[str] = mapped_column(
        ForeignKey("institution.id", ondelete="CASCADE"), nullable=False
    )
    unit_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    unit_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    suggested_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    wechat_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="pending", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class FollowSyncSpace(Base):
    __tablename__ = "follow_sync_space"

    sync_code_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    payload_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class OfficialChannelMeta(Base):
    __tablename__ = "official_channel_meta"
    __table_args__ = (
        UniqueConstraint(
            "institution_id",
            "channel_kind",
            "value",
            name="uq_official_channel_inst_kind_val",
        ),
        Index("ix_official_channel_inst", "institution_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    institution_id: Mapped[str] = mapped_column(
        ForeignKey("institution.id", ondelete="CASCADE"), nullable=False
    )
    channel_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    label: Mapped[str] = mapped_column(String(128), nullable=False)
    value: Mapped[str] = mapped_column(String(512), nullable=False)
    source_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    source_title: Mapped[str | None] = mapped_column(String(256), nullable=True)
    verified_at: Mapped[str | None] = mapped_column(String(10), nullable=True)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    verification_method: Mapped[str | None] = mapped_column(String(32), nullable=True)
    availability: Mapped[str | None] = mapped_column(String(24), nullable=True)
    wechat_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class SourceFeedUpdate(Base):
    __tablename__ = "source_feed_update"
    __table_args__ = (
        UniqueConstraint(
            "institution_id",
            "article_url",
            name="uq_source_feed_inst_article",
        ),
        Index("ix_source_feed_first_seen", "first_seen_at"),
        Index("ix_source_feed_inst_seen", "institution_id", "first_seen_at"),
        Index("ix_source_feed_hidden", "is_hidden"),
        Index("ix_source_feed_verified", "manual_verified_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    institution_id: Mapped[str] = mapped_column(
        ForeignKey("institution.id", ondelete="CASCADE"), nullable=False
    )
    source_url: Mapped[str] = mapped_column(String(1024), nullable=False)
    title: Mapped[str] = mapped_column(String(512), nullable=False)
    article_url: Mapped[str] = mapped_column(String(1024), nullable=False)
    title_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    published_at_raw: Mapped[str | None] = mapped_column(String(64), nullable=True)
    published_date: Mapped[str | None] = mapped_column(String(10), nullable=True)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Batch 23A-1: 原始快照与人工校正/隐藏/归属/乐观锁（全部可空或带默认值，兼容历史记录）
    raw_title: Mapped[str | None] = mapped_column(String(512), nullable=True)
    raw_published_at_text: Mapped[str | None] = mapped_column(String(128), nullable=True)
    raw_article_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    corrected_title: Mapped[str | None] = mapped_column(String(512), nullable=True)
    corrected_published_date: Mapped[str | None] = mapped_column(String(10), nullable=True)
    # school / college / institute / unknown（未知不得自动归为校级）
    attribution_level: Mapped[str | None] = mapped_column(String(24), nullable=True)
    attribution_unit_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    attribution_unit_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    hidden_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    hidden_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    hidden_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    manual_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    manual_verified_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    linked_program_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    row_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AdminOperator(Base):
    """具名后台操作者（viewer / editor / admin），仅保存 token SHA-256 摘要，不存明文口令。"""

    __tablename__ = "admin_operator"
    __table_args__ = (
        Index("ix_admin_operator_role_enabled", "role", "enabled"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    role: Mapped[str] = mapped_column(String(24), default="viewer", nullable=False)
    token_sha256: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    row_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class SourceFeedProposal(Base):
    """editor 提交的公告校正提案：审核通过前不影响任何公开字段。"""

    __tablename__ = "source_feed_proposal"
    __table_args__ = (
        Index("ix_source_feed_proposal_status", "status", "created_at"),
        Index("ix_source_feed_proposal_feed", "feed_update_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    feed_update_id: Mapped[str] = mapped_column(
        ForeignKey("source_feed_update.id", ondelete="CASCADE"), nullable=False
    )
    proposed_title: Mapped[str | None] = mapped_column(String(512), nullable=True)
    proposed_published_date: Mapped[str | None] = mapped_column(String(10), nullable=True)
    proposed_attribution_level: Mapped[str | None] = mapped_column(String(24), nullable=True)
    proposed_unit_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    proposed_unit_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    proposed_is_hidden: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    base_row_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="pending", nullable=False)
    proposed_by: Mapped[str] = mapped_column(String(64), nullable=False)
    reviewed_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    review_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


# ============================================================
# 6. Batch 23B-1: 招生项目运营库、不可变版本与公告多对多关联
# ============================================================


class CuratedProgramRecord(Base):
    """招生项目主表：严格分离草稿版本与已发布版本，人工维护后禁止种子任务覆盖。"""

    __tablename__ = "curated_program"
    __table_args__ = (
        Index("ix_curated_program_status_inst", "status", "institution_id"),
        Index("ix_curated_program_updated", "updated_at"),
    )

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    institution_id: Mapped[str] = mapped_column(
        ForeignKey("institution.id", ondelete="CASCADE"), nullable=False
    )
    college_unit_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    parent_program_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # draft / pending_review / published / unpublished / archived
    status: Mapped[str] = mapped_column(String(24), default="draft", nullable=False)
    draft_version_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    published_version_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    draft_revision: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    published_revision: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_manually_managed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    row_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    updated_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    unpublished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class CuratedProgramVersion(Base):
    """招生项目不可变历史版本（恢复历史版本必须追加新版本，绝不改写旧版本）。"""

    __tablename__ = "curated_program_version"
    __table_args__ = (
        UniqueConstraint(
            "program_id", "version_number", name="uq_curated_prog_ver_num"
        ),
        Index("ix_curated_prog_ver_prog", "program_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    program_id: Mapped[str] = mapped_column(
        ForeignKey("curated_program.id", ondelete="CASCADE"), nullable=False
    )
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    # import_seed / create_draft / edit_draft / submit_review / publish / unpublish / restore
    action: Mapped[str] = mapped_column(String(32), nullable=False)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    linked_announcements_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, default=list, nullable=False
    )
    diff_summary_json: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True)
    restored_from_version_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class ProgramAnnouncementLink(Base):
    """项目与官网公告的多对多关联（按 draft / published 隔离，避免草稿改动公开版）。"""

    __tablename__ = "program_announcement"
    __table_args__ = (
        UniqueConstraint(
            "program_id",
            "article_url",
            "scope",
            name="uq_prog_ann_prog_url_scope",
        ),
        Index("ix_prog_ann_feed", "feed_update_id"),
        Index("ix_prog_ann_prog_scope", "program_id", "scope"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    program_id: Mapped[str] = mapped_column(
        ForeignKey("curated_program.id", ondelete="CASCADE"), nullable=False
    )
    feed_update_id: Mapped[str | None] = mapped_column(
        ForeignKey("source_feed_update.id", ondelete="SET NULL"), nullable=True
    )
    article_url: Mapped[str] = mapped_column(String(1024), nullable=False)
    article_title: Mapped[str | None] = mapped_column(String(512), nullable=True)
    published_date: Mapped[str | None] = mapped_column(String(10), nullable=True)
    # primary / extension / supplement / roster / assessment / admission_result
    relation_kind: Mapped[str] = mapped_column(String(32), default="primary", nullable=False)
    # draft / published
    scope: Mapped[str] = mapped_column(String(16), default="draft", nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


# ============================================================
# 7. Batch 23C: 数据质量异常池
# ============================================================


class DataQualityIssue(Base):
    """持久化数据质量待办：按 dedupe_key 幂等去重，修复可关闭，复发自动重开。"""

    __tablename__ = "data_quality_issue"
    __table_args__ = (
        UniqueConstraint("dedupe_key", name="uq_dq_issue_dedupe_key"),
        Index("ix_dq_issue_status_rule", "status", "rule_code"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    dedupe_key: Mapped[str] = mapped_column(String(200), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(32), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(128), nullable=False)
    rule_code: Mapped[str] = mapped_column(String(64), nullable=False)
    severity: Mapped[str] = mapped_column(String(8), default="p1", nullable=False)
    title: Mapped[str] = mapped_column(String(320), nullable=False)
    evidence: Mapped[str] = mapped_column(Text, default="", nullable=False)
    suggestion: Mapped[str] = mapped_column(Text, default="", nullable=False)
    assignee: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # open / resolved / ignored
    status: Mapped[str] = mapped_column(String(24), default="open", nullable=False)
    resolution_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    reopened_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    row_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
