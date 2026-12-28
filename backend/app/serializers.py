from __future__ import annotations

from datetime import datetime
from typing import Any

from .domain import (
    DEMO_NOW,
    compute_batch_status,
    format_deadline_short,
    get_calendar_date_key,
    pick_primary_batch,
)
from .models import (
    Application,
    Institution,
    Opportunity,
    OpportunityBatch,
    UserNotification,
)
from .security import decrypt_text


def serialize_batch(batch: OpportunityBatch, now: datetime = DEMO_NOW) -> dict[str, Any]:
    return {
        "id": batch.id,
        "label": batch.batch_label,
        "status": compute_batch_status(batch, now),
        "deadlineShort": format_deadline_short(batch, now),
        "calendarDateKey": get_calendar_date_key(batch),
        "startAt": batch.start_at,
        "endAt": batch.end_at,
        "startExplicit": batch.start_explicit,
        "datePrecision": batch.date_precision,
        "timezone": batch.timezone,
        "deadlineRaw": batch.deadline_raw,
        "rollingNote": batch.rolling_note,
        "cancelled": batch.cancelled,
        "filled": batch.filled,
        "pausedReview": batch.paused_review,
        "uncertaintyReason": batch.uncertainty_reason,
        "applyUrl": batch.apply_url,
        "majors": batch.majors_json,
        "majorScopeNote": batch.major_scope_note,
        "cultivationTypes": batch.cultivation_types_json,
        "version": batch.version,
        "events": [
            {
                "id": ev.id,
                "type": ev.event_type,
                "startsAt": ev.starts_at,
                "endsAt": ev.ends_at,
                "precision": ev.date_precision,
                "rawText": ev.raw_text,
            }
            for ev in batch.events
        ],
    }


def serialize_opportunity(opp: Opportunity, now: datetime = DEMO_NOW) -> dict[str, Any]:
    primary_batch, primary_status = (
        pick_primary_batch(opp, now) if opp.batches else (None, "时间待核实")
    )
    return {
        "id": opp.id,
        "stableKey": opp.stable_key,
        "institutionId": opp.institution_id,
        "title": opp.title,
        "school": opp.school_name,
        "schoolAliases": opp.school_aliases_json,
        "campus": opp.campus_name,
        "unit": opp.unit_name,
        "city": opp.city,
        "province": opp.province,
        "phase": opp.phase,
        "postedAt": opp.posted_at,
        "announcementYear": opp.announcement_year,
        "activityYear": opp.activity_year,
        "admissionYear": opp.admission_year,
        "category": opp.category,
        "tier": opp.tier,
        "verifiedAt": opp.verified_at,
        "firstSeenAt": opp.first_seen_at,
        "majors": opp.majors_json,
        "majorCodes": opp.major_codes_json,
        "summary": opp.summary,
        "eligibility": opp.eligibility,
        "materials": opp.materials,
        "source": opp.source_label,
        "sourceUrl": opp.source_url,
        "sourceHealthy": opp.source_healthy,
        "sourceWarning": opp.source_warning,
        "isReferenceOnly": opp.is_reference_only,
        "dataVersion": opp.data_version,
        "isDemo": opp.is_demo,
        "primaryStatus": primary_status,
        "primaryBatchId": primary_batch.id if primary_batch else None,
        "batches": [serialize_batch(b, now) for b in opp.batches],
        "changeRecords": [
            {
                "id": chg.id,
                "batchId": chg.batch_id,
                "kind": chg.event_kind,
                "fieldLabel": chg.field_label,
                "oldValue": chg.old_value,
                "newValue": chg.new_value,
                "changedAt": chg.changed_at,
                "summary": chg.summary,
                "sourceUrl": chg.source_url,
                "verified": chg.verified,
            }
            for chg in opp.change_events
        ],
        "relatedAnnouncements": opp.related_json,
    }


def serialize_institution(
    inst: Institution,
    *,
    unit_count: int | None = None,
    candidate_college_count: int = 0,
    tuimian_count: int = 0,
    source_count: int | None = None,
    enabled_source_count: int = 0,
    root_domain: str | None = None,
    audit_errors: list[str] | None = None,
) -> dict[str, Any]:
    if candidate_college_count >= 8:
        audit_status = "discovered"
    elif candidate_college_count >= 1:
        audit_status = "partial"
    else:
        audit_status = "manual_review"
    return {
        "id": inst.id,
        "canonicalName": inst.canonical_name,
        "currentDisplayName": inst.current_display_name,
        "aliases": inst.aliases_json,
        "province": inst.province,
        "city": inst.city,
        "moe211": inst.moe_211,
        "moe985": inst.moe_985,
        "needsMultiCampusCheck": inst.needs_multi_campus_check,
        "renameNote": inst.rename_note,
        "coverageStatus": inst.coverage_status,
        "officialPortalUrl": inst.official_portal_url,
        "lastCheckedAt": inst.last_checked_at.isoformat() if inst.last_checked_at else None,
        "unitCount": unit_count,
        "candidateCollegeCount": candidate_college_count,
        "tuimianCount": tuimian_count,
        "sourceCount": source_count,
        "verifiedSourceCount": enabled_source_count,
        "auditStatus": audit_status,
        "rootDomain": root_domain,
        "auditErrors": audit_errors or [],
        "campusNotes": [
            {"name": c.name, "city": c.city, "note": c.scope_note or ""}
            for c in inst.campuses
        ],
    }


def serialize_application(
    app: Application, secret: str, now: datetime = DEMO_NOW
) -> dict[str, Any]:
    return {
        "id": app.id,
        "batchId": app.batch_id,
        "progress": app.progress,
        "result": app.result,
        "note": decrypt_text(secret, app.note_ciphertext),
        "remindEnabled": app.remind_enabled,
        "createdAt": app.created_at.isoformat(),
        "updatedAt": app.updated_at.isoformat(),
    }


def serialize_notification(item: UserNotification) -> dict[str, Any]:
    return {
        "id": item.id,
        "eventKey": item.event_key,
        "kind": item.kind,
        "payload": item.payload_json,
        "readAt": item.read_at.isoformat() if item.read_at else None,
        "createdAt": item.created_at.isoformat(),
    }
