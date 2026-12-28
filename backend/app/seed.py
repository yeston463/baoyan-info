from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from .db import get_session_factory
from .domain import build_search_text
from .models import (
    Campus,
    ChangeEvent,
    Institution,
    Opportunity,
    OpportunityBatch,
    OpportunityEvent,
    ReviewTask,
)

SEEDS_DIR = Path(__file__).resolve().parent.parent / "seeds"


def _load_json(filename: str) -> Any:
    return json.loads((SEEDS_DIR / filename).read_text(encoding="utf-8"))


def seed_moe_baseline(session: Session) -> tuple[int, int]:
    """幂等导入教育部 112 个 211 / 39 个 985 历史校名基线与多校区待核对记录。

    不覆盖已核实的覆盖状态，不删除用户数据。
    """
    rows: list[dict[str, Any]] = _load_json("moe_baseline_112_39.json")
    upserted = 0
    campuses_created = 0

    for row in rows:
        inst = session.get(Institution, row["id"])
        if inst is None:
            inst = Institution(
                id=row["id"],
                canonical_name=row["canonicalName"],
                current_display_name=row.get("currentDisplayName"),
                aliases_json=row.get("aliases", []),
                province=row["province"],
                city=row["city"],
                moe_211=bool(row.get("moe211", True)),
                moe_985=bool(row.get("moe985", False)),
                needs_multi_campus_check=bool(row.get("needsMultiCampusCheck", False)),
                rename_note=row.get("renameNote"),
                coverage_status=row.get("coverageStatus", "待核实"),
            )
            session.add(inst)
            upserted += 1
        else:
            # 仅更新基线元数据，保留已核实的 coverage_status / last_checked_at
            inst.canonical_name = row["canonicalName"]
            inst.current_display_name = row.get("currentDisplayName")
            inst.aliases_json = row.get("aliases", [])
            inst.province = row["province"]
            inst.city = row["city"]
            inst.moe_985 = bool(row.get("moe985", False))
            inst.needs_multi_campus_check = bool(row.get("needsMultiCampusCheck", False))
            inst.rename_note = row.get("renameNote")

        for note in row.get("campusNotes") or []:
            exists = (
                session.query(Campus)
                .filter(Campus.institution_id == row["id"], Campus.name == note["name"])
                .first()
            )
            if exists is None:
                session.add(
                    Campus(
                        institution_id=row["id"],
                        name=note["name"],
                        city=note["city"],
                        province=row["province"],
                        scope_note=note.get("note"),
                    )
                )
                campuses_created += 1

    session.commit()
    return upserted, campuses_created


def seed_demo_notices(session: Session) -> int:
    """显式 opt-in 导入虚构演示通知样例（绝不在生产默认调用）。"""
    rows: list[dict[str, Any]] = _load_json("demo_notices.json")
    inserted = 0

    for row in rows:
        if session.get(Opportunity, row["id"]) is not None:
            continue

        search_text = build_search_text(
            title=row["title"],
            school=row["school"],
            aliases=row.get("schoolAliases", []),
            campus=row["campus"],
            unit=row["unit"],
            city=row["city"],
            province=row["province"],
            category=row["category"],
            majors=row.get("majors", []),
            major_codes=row.get("majorCodes", []),
            batch_labels=[b["label"] for b in row.get("batches", [])],
        )

        opp = Opportunity(
            id=row["id"],
            stable_key=row["stableKey"],
            institution_id=row.get("institutionId"),
            school_name=row["school"],
            school_aliases_json=row.get("schoolAliases", []),
            campus_name=row["campus"],
            unit_name=row["unit"],
            city=row["city"],
            province=row["province"],
            tier=row["tier"],
            title=row["title"],
            phase=row["phase"],
            announcement_year=row["announcementYear"],
            activity_year=row["activityYear"],
            admission_year=row.get("admissionYear"),
            category=row["category"],
            majors_json=row.get("majors", []),
            major_codes_json=row.get("majorCodes", []),
            summary=row["summary"],
            eligibility=row["eligibility"],
            materials=row["materials"],
            source_label=row["source"],
            source_url=row["sourceUrl"],
            source_healthy=bool(row.get("sourceHealthy", True)),
            source_warning=row.get("sourceWarning"),
            is_reference_only=bool(row.get("isReferenceOnly", False)),
            visibility="published",
            posted_at=row["postedAt"],
            first_seen_at=row["firstSeenAt"],
            verified_at=row["verifiedAt"],
            search_text=search_text,
            related_json=row.get("relatedAnnouncements", []),
            data_version=int(row.get("dataVersion", 1)),
            is_demo=True,
        )
        session.add(opp)

        for batch_data in row.get("batches", []):
            batch = OpportunityBatch(
                id=batch_data["id"],
                opportunity_id=opp.id,
                batch_label=batch_data["label"],
                application_status="paused_review"
                if batch_data.get("pausedReview")
                else "cancelled"
                if batch_data.get("cancelled")
                else "rolling"
                if batch_data.get("datePrecision") in {"rolling", "rolling_until"}
                else "open",
                start_at=batch_data.get("startAt"),
                end_at=batch_data.get("endAt"),
                start_explicit=bool(batch_data.get("startExplicit", False)),
                date_precision=batch_data.get("datePrecision", "unknown"),
                timezone=batch_data.get("timezone", "Asia/Shanghai"),
                deadline_raw=batch_data["deadlineRaw"],
                rolling_note=batch_data.get("rollingNote"),
                cancelled=bool(batch_data.get("cancelled", False)),
                filled=bool(batch_data.get("filled", False)),
                paused_review=bool(batch_data.get("pausedReview", False)),
                uncertainty_reason=batch_data.get("uncertaintyReason"),
                apply_url=batch_data.get("applyUrl"),
                majors_json=batch_data.get("majors", []),
                major_scope_note=batch_data.get("majorScopeNote"),
                cultivation_types_json=batch_data.get("cultivationTypes", []),
                version=int(batch_data.get("version", 1)),
            )
            session.add(batch)
            session.flush()

            for ev in batch_data.get("events", []):
                session.add(
                    OpportunityEvent(
                        id=ev["id"],
                        batch_id=batch.id,
                        event_type=ev["type"],
                        starts_at=ev.get("startsAt"),
                        ends_at=ev.get("endsAt"),
                        date_precision=ev.get("precision", "unknown"),
                        raw_text=ev["rawText"],
                    )
                )

        for chg in row.get("changeRecords", []):
            session.add(
                ChangeEvent(
                    id=chg["id"],
                    opportunity_id=opp.id,
                    batch_id=chg.get("batchId"),
                    event_kind=chg["kind"],
                    field_label=chg["fieldLabel"],
                    old_value=chg["oldValue"],
                    new_value=chg["newValue"],
                    summary=chg["summary"],
                    source_url=chg["sourceUrl"],
                    verified=bool(chg.get("verified", False)),
                    changed_at=chg["changedAt"],
                    decision="auto" if chg.get("verified") else "review",
                )
            )
            if not chg.get("verified"):
                session.add(
                    ReviewTask(
                        task_kind="deadline_conflict",
                        opportunity_id=opp.id,
                        reason_code="date_conflict_unverified",
                        priority=10,
                        status="pending",
                    )
                )

        inserted += 1

    session.commit()
    return inserted


def main() -> None:
    parser = argparse.ArgumentParser(description="幂等导入保研信息网基线数据")
    parser.add_argument(
        "--with-demo-notices",
        action="store_true",
        help="同时导入虚构演示通知样例（仅限开发与测试）",
    )
    args = parser.parse_args()

    factory = get_session_factory()
    with factory() as session:
        inst_count, campus_count = seed_moe_baseline(session)
        print(f"MOE baseline seeded: +{inst_count} institutions, +{campus_count} campus notes")
        if args.with_demo_notices:
            demo_count = seed_demo_notices(session)
            print(f"Demo notices seeded: +{demo_count}")


if __name__ == "__main__":
    main()
