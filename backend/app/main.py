from __future__ import annotations

import json
import logging
import re
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import case, func, or_, text
from sqlalchemy.orm import Session, selectinload

from .auth import get_current_user, require_operator
from .config import Settings, get_settings
from .coverage_import import import_coverage_payload
from .db import get_db
from .domain import (
    DEMO_NOW,
    DEMO_NOW_ISO,
    ENDED_STATUSES,
    STATUS_RANK,
    compute_batch_status,
    compute_future_reminders,
    get_batch_cutoff_dt,
    get_calendar_date_key,
    parse_beijing_dt,
    pick_primary_batch,
)
from .mailer import build_unsubscribe_token
from .models import (
    AcademicUnit,
    Application,
    AuditLog,
    BugReport,
    Campus,
    CoverageAssertion,
    DocumentVersion,
    Institution,
    LoginCode,
    NotificationPreference,
    OfficialSource,
    Opportunity,
    OpportunityBatch,
    ReviewTask,
    SavedItem,
    SourceDocument,
    User,
    UserNotification,
    UserSession,
)
from .schemas import (
    ApplicationCreateIn,
    ApplicationPatchIn,
    BugReportIn,
    OfficialSourceIn,
    PreferencePatchIn,
    RequestCodeIn,
    ReviewResolveIn,
    SavedItemIn,
    VerifyCodeIn,
)
from .security import (
    constant_time_equal,
    decrypt_text,
    encrypt_text,
    generate_login_code,
    generate_session_token,
    hmac_sha256,
    mask_email,
)
from .serializers import (
    serialize_application,
    serialize_institution,
    serialize_notification,
    serialize_opportunity,
)

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
logger = logging.getLogger("baoyan.api")
TUIMIAN_UNIT_NAME = "研究生院（推免专栏候选）"
CANDIDATE_UNIT_TYPES = (
    "college",
    "department",
    "institute",
    "medical_school",
    "affiliated_hospital",
)
CLEAN_AUDIT_PATH = (
    Path(__file__).resolve().parent.parent / "seeds" / "discovered_colleges_112_clean.json"
)


@lru_cache(maxsize=1)
def _load_college_audit_meta() -> dict[str, dict[str, object]]:
    if not CLEAN_AUDIT_PATH.exists():
        return {}
    try:
        payload = json.loads(CLEAN_AUDIT_PATH.read_text(encoding="utf-8"))
        return {
            str(item["institution_id"]): {
                "rootDomain": item.get("root_domain"),
                "errors": list(item.get("errors") or []),
            }
            for item in payload.get("schools", [])
        }
    except Exception:
        return {}


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def _sync_notifications_for_user(
    db: Session, user: User, now: datetime = DEMO_NOW
) -> list[UserNotification]:
    """按 docs/product.md 第 6 节幂等同步站内变更与未来临期提醒。"""
    pref = db.get(NotificationPreference, user.id)
    days_before = pref.days_before_json if pref else [3, 1]

    apps = (
        db.query(Application)
        .filter(Application.user_id == user.id)
        .all()
    )
    existing_keys = {
        row[0]
        for row in db.query(UserNotification.event_key)
        .filter(UserNotification.user_id == user.id)
        .all()
    }

    created_any = False
    for app in apps:
        if app.progress in {"已放弃", "已结束"}:
            continue
        batch = (
            db.query(OpportunityBatch)
            .options(selectinload(OpportunityBatch.opportunity).selectinload(Opportunity.change_events))
            .filter(OpportunityBatch.id == app.batch_id)
            .first()
        )
        if batch is None:
            continue
        opp = batch.opportunity

        # 1. 已变更 / 时间待核实 / 已撤销事件（按 event_key 全局幂等）
        for chg in opp.change_events:
            if chg.batch_id and chg.batch_id != batch.id:
                continue
            event_key = f"change:{user.id}:{chg.id}:{batch.id}"
            if event_key in existing_keys:
                continue
            kind = (
                "已撤销"
                if chg.event_kind == "撤销"
                else "时间待核实"
                if chg.event_kind == "时间待核实"
                else "已变更"
            )
            db.add(
                UserNotification(
                    user_id=user.id,
                    application_id=app.id,
                    kind=kind,
                    event_key=event_key,
                    payload_json={
                        "opportunityId": opp.id,
                        "batchId": batch.id,
                        "title": f"{opp.school_name} · {opp.title}",
                        "body": f"{batch.batch_label}：{chg.summary}",
                        "oldValue": chg.old_value,
                        "newValue": chg.new_value,
                        "sourceUrl": chg.source_url,
                        "changedAt": chg.changed_at,
                    },
                )
            )
            existing_keys.add(event_key)
            created_any = True

        # 2. 临期提醒计划（仅“准备中”且开启提醒）
        points = compute_future_reminders(
            batch, app.progress, app.remind_enabled, days_before, now=now
        )
        for pt in points:
            event_key = f"{user.id}:{pt.event_key}"
            if event_key in existing_keys:
                continue
            db.add(
                UserNotification(
                    user_id=user.id,
                    application_id=app.id,
                    kind="临期提醒",
                    event_key=event_key,
                    payload_json={
                        "opportunityId": opp.id,
                        "batchId": batch.id,
                        "title": f"待触发：{opp.school_name} · {batch.batch_label}",
                        "body": f"计划于北京时间 {pt.label} 发送站内提醒。",
                        "fireAt": pt.fire_at_iso,
                        "sourceUrl": opp.source_url,
                    },
                )
            )
            existing_keys.add(event_key)
            created_any = True

    if created_any:
        db.commit()

    return (
        db.query(UserNotification)
        .filter(UserNotification.user_id == user.id)
        .order_by(UserNotification.created_at.desc())
        .all()
    )


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="保研信息网 API",
        version="0.1.0",
        description="高校保研通知、教育部 112/39 基线覆盖与个人申请管理接口",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def request_id_and_log(request: Request, call_next):
        request_id = request.headers.get("X-Request-ID") or uuid4().hex
        request.state.request_id = request_id
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        logger.info(
            json.dumps(
                {
                    "request_id": request_id,
                    "method": request.method,
                    "path": request.url.path,
                    "status": response.status_code,
                },
                ensure_ascii=False,
            )
        )
        return response

    @app.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException):
        request_id = getattr(request.state, "request_id", None)
        detail = exc.detail if isinstance(exc.detail, dict) else {"message": str(exc.detail)}
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": detail, "request_id": request_id},
        )

    @app.get("/health")
    def health(db: Session = Depends(get_db)):
        db.execute(text("SELECT 1"))
        return {
            "status": "ok",
            "env": get_settings().app_env,
            "server_now": datetime.now(UTC).isoformat(),
            "timezone": get_settings().tz,
        }

    # -------------------- 公开通知与日历 --------------------

    @app.get("/api/v1/notices")
    def list_notices(
        q: str = Query(default=""),
        phase: str = Query(default=""),
        status_filter: str = Query(default="", alias="status"),
        tier: str = Query(default="全部"),
        city: str = Query(default=""),
        cultivation: str = Query(default=""),
        announcement_year: str = Query(default="全部", alias="announcementYear"),
        admission_year: str = Query(default="全部", alias="admissionYear"),
        include_ended: bool = Query(default=False, alias="includeEnded"),
        tab: str = Query(default="all"),
        sort: str = Query(default="default"),
        page: int = Query(default=1, ge=1),
        page_size: int = Query(default=20, ge=1, le=50, alias="pageSize"),
        db: Session = Depends(get_db),
    ):
        keywords = [item.lower() for item in q.strip().split() if item.strip()]
        phases = {p.strip() for p in phase.split(",") if p.strip() and p.strip() != "全部"}
        statuses = {
            s.strip() for s in status_filter.split(",") if s.strip() and s.strip() != "全部"
        }
        cities = {c.strip() for c in city.split(",") if c.strip() and c.strip() != "全部"}
        cults = {c.strip() for c in cultivation.split(",") if c.strip() and c.strip() != "全部"}

        opps = (
            db.query(Opportunity)
            .options(
                selectinload(Opportunity.batches).selectinload(OpportunityBatch.events),
                selectinload(Opportunity.change_events),
            )
            .filter(Opportunity.visibility == "published")
            .all()
        )

        recent_cutoff = DEMO_NOW - timedelta(hours=72)
        matched: list[Opportunity] = []
        for opp in opps:
            if tab == "reference":
                if not opp.is_reference_only:
                    continue
            elif opp.is_reference_only:
                continue

            batch_statuses = [compute_batch_status(b, DEMO_NOW) for b in opp.batches]
            all_ended = bool(batch_statuses) and all(s in ENDED_STATUSES for s in batch_statuses)

            if tab != "reference" and not include_ended and all_ended:
                continue
            if tab == "open" and not any(
                s in {"报名中", "开始时间未说明"} for s in batch_statuses
            ):
                continue
            if tab == "recent" and parse_beijing_dt(opp.first_seen_at) < recent_cutoff:
                continue

            if phases and opp.phase not in phases:
                continue
            if statuses and not any(s in statuses for s in batch_statuses):
                continue
            if tier != "全部":
                if tier == "985" and opp.tier != "985":
                    continue
                if tier == "211" and opp.tier not in {"211", "985"}:
                    continue
                if tier in {"仅211非985", "only211"} and opp.tier != "211":
                    continue
                if tier == "双一流" and opp.tier != "双一流":
                    continue
            if cities and opp.city not in cities:
                continue
            if cults and not any(
                c in cults for b in opp.batches for c in b.cultivation_types_json
            ):
                continue
            if announcement_year != "全部" and opp.announcement_year != announcement_year:
                continue
            if admission_year != "全部" and opp.admission_year != admission_year:
                continue
            if keywords and not all(kw in opp.search_text for kw in keywords):
                continue

            matched.append(opp)

        def _sort_key(opp: Opportunity):
            if sort == "latest":
                return (-parse_beijing_dt(opp.posted_at).timestamp(), opp.id)
            primary_batch, primary_status = pick_primary_batch(opp, DEMO_NOW)
            cutoff = get_batch_cutoff_dt(primary_batch)
            if sort == "deadline":
                return (
                    0 if cutoff is not None else 1,
                    cutoff.timestamp() if cutoff is not None else float("inf"),
                    opp.id,
                )
            return (
                STATUS_RANK.get(primary_status, 99),
                cutoff.timestamp() if cutoff is not None else float("inf"),
                -parse_beijing_dt(opp.posted_at).timestamp(),
                opp.id,
            )

        matched.sort(key=_sort_key)
        total = len(matched)
        total_pages = max(1, (total + page_size - 1) // page_size)
        safe_page = min(page, total_pages)
        start = (safe_page - 1) * page_size
        page_items = matched[start : start + page_size]

        return {
            "data": [serialize_opportunity(opp, DEMO_NOW) for opp in page_items],
            "total": total,
            "page": safe_page,
            "pageSize": page_size,
            "totalPages": total_pages,
            "data_version": max((o.data_version for o in opps), default=0),
            "server_now": DEMO_NOW_ISO,
            "meta": {"timezone": "Asia/Shanghai"},
        }

    @app.get("/api/v1/notices/{notice_id}")
    def get_notice(notice_id: str, db: Session = Depends(get_db)):
        opp = (
            db.query(Opportunity)
            .options(
                selectinload(Opportunity.batches).selectinload(OpportunityBatch.events),
                selectinload(Opportunity.change_events),
            )
            .filter(Opportunity.id == notice_id, Opportunity.visibility == "published")
            .first()
        )
        if opp is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "NOT_FOUND", "message": "未找到对应的通知。"},
            )
        return {"data": serialize_opportunity(opp, DEMO_NOW), "server_now": DEMO_NOW_ISO}

    @app.get("/api/v1/calendar")
    def get_calendar(
        phase: str = Query(default="全部"),
        q: str = Query(default=""),
        db: Session = Depends(get_db),
    ):
        keyword = q.strip().lower()
        opps = (
            db.query(Opportunity)
            .options(selectinload(Opportunity.batches))
            .filter(Opportunity.visibility == "published", Opportunity.is_reference_only.is_(False))
            .all()
        )
        by_date: dict[str, list[dict]] = {}
        unscheduled: list[dict] = []

        for opp in opps:
            if phase != "全部" and opp.phase != phase:
                continue
            if keyword and keyword not in opp.search_text:
                continue
            for batch in opp.batches:
                st = compute_batch_status(batch, DEMO_NOW)
                if st == "已撤销":
                    continue
                entry = {
                    "opportunityId": opp.id,
                    "batchId": batch.id,
                    "school": opp.school_name,
                    "unit": opp.unit_name,
                    "title": opp.title,
                    "phase": opp.phase,
                    "batchLabel": batch.batch_label,
                    "status": st,
                    "deadlineRaw": batch.deadline_raw,
                }
                date_key = get_calendar_date_key(batch)
                if date_key is None:
                    unscheduled.append(entry)
                else:
                    by_date.setdefault(date_key, []).append(entry)

        return {
            "byDate": by_date,
            "unscheduled": unscheduled,
            "server_now": DEMO_NOW_ISO,
        }

    # -------------------- 院校覆盖基线 --------------------

    @app.get("/api/v1/coverage")
    def get_coverage(
        q: str = Query(default=""),
        tier: str = Query(default="all"),
        province: str = Query(default="全部"),
        db: Session = Depends(get_db),
    ):
        rows = (
            db.query(Institution)
            .options(selectinload(Institution.campuses))
            .order_by(Institution.id)
            .all()
        )
        total_211 = len(rows)
        total_985 = sum(1 for r in rows if r.moe_985)
        audit_meta = _load_college_audit_meta()

        # 一次性 SQL 聚合各校单元、来源与推免专栏数（避免 N+1）
        unit_agg_rows = (
            db.query(
                Campus.institution_id,
                func.count(AcademicUnit.id),
                func.sum(case((AcademicUnit.unit_type.in_(CANDIDATE_UNIT_TYPES), 1), else_=0)),
            )
            .join(AcademicUnit, AcademicUnit.campus_id == Campus.id)
            .group_by(Campus.institution_id)
            .all()
        )
        total_units_by_inst = {
            inst_id: int(total_cnt or 0) for inst_id, total_cnt, _ in unit_agg_rows
        }
        candidate_by_inst = {inst_id: int(cand_cnt or 0) for inst_id, _, cand_cnt in unit_agg_rows}

        src_agg_rows = (
            db.query(
                Campus.institution_id,
                func.count(OfficialSource.id),
                func.sum(case((OfficialSource.enabled.is_(True), 1), else_=0)),
                func.sum(case((AcademicUnit.name == TUIMIAN_UNIT_NAME, 1), else_=0)),
            )
            .join(AcademicUnit, AcademicUnit.campus_id == Campus.id)
            .join(OfficialSource, OfficialSource.academic_unit_id == AcademicUnit.id)
            .group_by(Campus.institution_id)
            .all()
        )
        src_by_inst = {inst_id: int(sc or 0) for inst_id, sc, _, _ in src_agg_rows}
        enabled_by_inst = {inst_id: int(ec or 0) for inst_id, _, ec, _ in src_agg_rows}
        tuimian_by_inst = {inst_id: int(tc or 0) for inst_id, _, _, tc in src_agg_rows}

        keywords = [item.lower() for item in q.strip().split() if item.strip()]
        provinces = sorted({p.strip() for r in rows for p in r.province.split("/") if p.strip()})

        filtered = []
        for inst in rows:
            cand_cnt = candidate_by_inst.get(inst.id, 0)
            tm_cnt = tuimian_by_inst.get(inst.id, 0)
            if tier == "985" and not inst.moe_985:
                continue
            if tier == "only211" and inst.moe_985:
                continue
            if tier == "multiCampus" and not inst.needs_multi_campus_check:
                continue
            if tier == "renamed" and not inst.rename_note:
                continue
            if tier == "manualReview" and cand_cnt >= 8:
                continue
            if tier == "withTuimian" and tm_cnt == 0:
                continue
            if province != "全部" and province not in inst.province:
                continue
            hay = " ".join(
                [
                    inst.id,
                    inst.canonical_name,
                    inst.current_display_name or "",
                    inst.province,
                    inst.city,
                    *inst.aliases_json,
                    *[c.name for c in inst.campuses],
                ]
            ).lower()
            if keywords and not all(kw in hay for kw in keywords):
                continue
            meta = audit_meta.get(inst.id, {})
            filtered.append(
                serialize_institution(
                    inst,
                    unit_count=total_units_by_inst.get(inst.id, 0),
                    candidate_college_count=cand_cnt,
                    tuimian_count=tm_cnt,
                    source_count=src_by_inst.get(inst.id, 0),
                    enabled_source_count=enabled_by_inst.get(inst.id, 0),
                    root_domain=(
                        meta.get("rootDomain")
                        if isinstance(meta.get("rootDomain"), str)
                        else None
                    ),
                    audit_errors=meta.get("errors") if isinstance(meta.get("errors"), list) else [],
                )
            )

        total_campuses = db.query(func.count(Campus.id)).scalar() or 0
        total_units = sum(total_units_by_inst.values())
        total_candidates = sum(candidate_by_inst.values())
        total_sources = sum(src_by_inst.values())
        total_enabled = sum(enabled_by_inst.values())
        total_tuimian = sum(tuimian_by_inst.values())
        ge1 = sum(1 for r in rows if candidate_by_inst.get(r.id, 0) >= 1)
        ge8 = sum(1 for r in rows if candidate_by_inst.get(r.id, 0) >= 8)
        with_tm = sum(1 for r in rows if tuimian_by_inst.get(r.id, 0) >= 1)

        return {
            "data": filtered,
            "total": len(filtered),
            "provinces": provinces,
            "stats": {
                "total211": total_211,
                "total985": total_985,
                "only211": total_211 - total_985,
                "multiCampusFlagged": sum(1 for r in rows if r.needs_multi_campus_check),
                "renameFlagged": sum(1 for r in rows if r.rename_note),
                "totalCampuses": int(total_campuses),
                "totalUnits": total_units,
                "totalCandidateColleges": total_candidates,
                "totalSources": total_sources,
                "totalTuimianColumns": total_tuimian,
                "institutionsWithGe1Unit": ge1,
                "institutionsWithGe8Units": ge8,
                "institutionsWithTuimian": with_tm,
                "institutionsNeedingManualReview": total_211 - ge8,
                "enabledSourceCount": total_enabled,
                # 验收口径强约束：完成全量目录核定与双次检查前绝不虚标 100%
                "mappedUnitCount": None,
                "verifiedSourceCount": total_enabled,
                "requiredSourceCount": None,
                "pendingReviewCount": None,
                "coverageDenominatorPending": True,
            },
            "meta": {
                "live": True,
                "baselineSources": [
                    "https://www.moe.gov.cn/srcsite/A22/s7065/200512/t20051223_82762.html",
                    "https://www.moe.gov.cn/srcsite/A22/s7065/200612/t20061206_128833.html",
                ],
                "coverageDenominatorPending": True,
            },
        }

    @app.get("/api/v1/coverage/{institution_id}")
    def get_coverage_detail(
        institution_id: str,
        q: str = Query(default=""),
        unit_type: str = Query(default="all", alias="unitType"),
        db: Session = Depends(get_db),
    ):
        inst = (
            db.query(Institution)
            .options(selectinload(Institution.campuses))
            .filter(Institution.id == institution_id)
            .first()
        )
        if inst is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "INSTITUTION_NOT_FOUND", "message": "未找到对应的基线高校。"},
            )

        campus_ids = [c.id for c in inst.campuses]
        campus_map = {c.id: c.name for c in inst.campuses}
        units = (
            db.query(AcademicUnit)
            .options(selectinload(AcademicUnit.sources))
            .filter(AcademicUnit.campus_id.in_(campus_ids))
            .order_by(AcademicUnit.unit_type, AcademicUnit.code, AcademicUnit.name)
            .all()
            if campus_ids
            else []
        )
        unit_ids = [u.id for u in units]
        assertions_by_unit: dict[str, CoverageAssertion] = {}
        if unit_ids:
            for row in (
                db.query(CoverageAssertion)
                .filter(CoverageAssertion.academic_unit_id.in_(unit_ids))
                .order_by(CoverageAssertion.admission_year.desc())
                .all()
            ):
                assertions_by_unit.setdefault(row.academic_unit_id, row)

        kw = q.strip().lower()
        tuimian_columns: list[dict[str, object]] = []
        school_portals: list[dict[str, object]] = []
        colleges: list[dict[str, object]] = []
        total_sources = 0
        candidate_total = 0

        for u in units:
            if u.unit_type in CANDIDATE_UNIT_TYPES:
                candidate_total += 1
            total_sources += len(u.sources)
            serialized_sources = [
                {
                    "id": s.id,
                    "url": s.url,
                    "sourceKind": s.source_kind,
                    "scopeNote": s.scope_note,
                    "checkPolicy": s.check_policy,
                    "enabled": s.enabled,
                }
                for s in u.sources
            ]
            if u.name == TUIMIAN_UNIT_NAME:
                for s in serialized_sources:
                    hay = f"{s['scopeNote'] or ''} {s['url']}".lower()
                    if kw and kw not in hay:
                        continue
                    tuimian_columns.append(s)
                continue

            if unit_type != "all" and u.unit_type != unit_type:
                continue
            hay = " ".join(
                [
                    u.name,
                    u.code or "",
                    campus_map.get(u.campus_id, ""),
                    *[str(s["url"]) for s in serialized_sources],
                ]
            ).lower()
            if kw and kw not in hay:
                continue

            assertion = assertions_by_unit.get(u.id)
            item = {
                "id": u.id,
                "name": u.name,
                "code": u.code,
                "unitType": u.unit_type,
                "campusName": campus_map.get(u.campus_id, "校本部"),
                "coverageStatus": u.coverage_status,
                "assertionType": assertion.assertion_type if assertion else "pending",
                "admissionYear": assertion.admission_year if assertion else "2028",
                "evidenceNote": assertion.note if assertion else None,
                "sources": serialized_sources,
            }
            if u.unit_type in {"graduate_school", "campus_graduate_office"}:
                school_portals.append(item)
            else:
                colleges.append(item)

        meta = _load_college_audit_meta().get(inst.id, {})
        summary = serialize_institution(
            inst,
            unit_count=len(units),
            candidate_college_count=candidate_total,
            tuimian_count=len(
                [s for u in units if u.name == TUIMIAN_UNIT_NAME for s in u.sources]
            ),
            source_count=total_sources,
            enabled_source_count=sum(
                1 for u in units for s in u.sources if s.enabled
            ),
            root_domain=meta.get("rootDomain") if isinstance(meta.get("rootDomain"), str) else None,
            audit_errors=meta.get("errors") if isinstance(meta.get("errors"), list) else [],
        )
        return {
            "data": {
                "institution": summary,
                "tuimianColumns": tuimian_columns,
                "schoolPortals": school_portals,
                "colleges": colleges,
                "filteredCollegeCount": len(colleges),
            }
        }

    # -------------------- 实时院系/推免专栏检索 & Shadow 候选 --------------------

    @app.get("/api/v1/directory/search")
    def search_directory(
        q: str = Query(default=""),
        limit: int = Query(default=12, ge=1, le=30),
        db: Session = Depends(get_db),
    ):
        tokens = [t.lower() for t in q.strip().split() if t.strip()]
        base = (
            db.query(AcademicUnit, Campus, Institution)
            .join(Campus, AcademicUnit.campus_id == Campus.id)
            .join(Institution, Campus.institution_id == Institution.id)
        )
        for tok in tokens:
            pat = f"%{tok}%"
            base = base.filter(
                or_(
                    Institution.id.ilike(pat),
                    Institution.canonical_name.ilike(pat),
                    Institution.current_display_name.ilike(pat),
                    Institution.province.ilike(pat),
                    Institution.city.ilike(pat),
                    Campus.name.ilike(pat),
                    AcademicUnit.name.ilike(pat),
                    AcademicUnit.code.ilike(pat),
                )
            )
        # 即使关键词在 aliases_json 中（如“清华”“北师大”“地大”），也允许通过 Python 二次匹配补足
        if tokens:
            total_sql = base.count()
            rows = (
                base.options(selectinload(AcademicUnit.sources))
                .order_by(
                    case(
                        (AcademicUnit.name == TUIMIAN_UNIT_NAME, 0),
                        (AcademicUnit.unit_type.in_(CANDIDATE_UNIT_TYPES), 1),
                        else_=2,
                    ),
                    Institution.id,
                    AcademicUnit.name,
                )
                .limit(limit)
                .all()
            )
            if total_sql == 0:
                inst_rows = db.query(Institution).all()
                alias_ids = [
                    r.id
                    for r in inst_rows
                    if any(
                        tok in " ".join([*r.aliases_json, r.canonical_name]).lower()
                        for tok in tokens[:1]
                    )
                ]
                if alias_ids:
                    alias_q = (
                        db.query(AcademicUnit, Campus, Institution)
                        .join(Campus, AcademicUnit.campus_id == Campus.id)
                        .join(Institution, Campus.institution_id == Institution.id)
                        .filter(Institution.id.in_(alias_ids))
                    )
                    for tok in tokens[1:]:
                        pat = f"%{tok}%"
                        alias_q = alias_q.filter(
                            or_(
                                AcademicUnit.name.ilike(pat),
                                Campus.name.ilike(pat),
                                Institution.canonical_name.ilike(pat),
                            )
                        )
                    total_sql = alias_q.count()
                    rows = (
                        alias_q.options(selectinload(AcademicUnit.sources))
                        .order_by(
                            case(
                                (AcademicUnit.name == TUIMIAN_UNIT_NAME, 0),
                                (AcademicUnit.unit_type.in_(CANDIDATE_UNIT_TYPES), 1),
                                else_=2,
                            ),
                            Institution.id,
                            AcademicUnit.name,
                        )
                        .limit(limit)
                        .all()
                    )
        else:
            total_sql = 0
            rows = []

        data = []
        for unit, campus, inst in rows:
            primary_url = unit.sources[0].url if unit.sources else inst.official_portal_url
            is_tuimian = unit.name == TUIMIAN_UNIT_NAME
            data.append(
                {
                    "unitId": unit.id,
                    "institutionId": inst.id,
                    "schoolName": inst.current_display_name or inst.canonical_name,
                    "moe985": inst.moe_985,
                    "province": inst.province,
                    "city": inst.city,
                    "campusName": campus.name,
                    "unitName": unit.name,
                    "unitType": unit.unit_type,
                    "isTuimianColumn": is_tuimian,
                    "sourceCount": len(unit.sources),
                    "url": primary_url,
                    "enabled": any(s.enabled for s in unit.sources),
                }
            )
        return {"data": data, "total": int(total_sql)}

    @app.get("/api/v1/shadow-candidates")
    def list_shadow_candidates(
        q: str = Query(default=""),
        limit: int = Query(default=30, ge=1, le=100),
        db: Session = Depends(get_db),
    ):
        """公开只读返回已脱敏拦截后的真实官网试跑候选通知（严格排除 PII 与非推免公告）。"""
        query = (
            db.query(
                ReviewTask,
                DocumentVersion,
                SourceDocument,
                OfficialSource,
                AcademicUnit,
                Campus,
                Institution,
            )
            .join(DocumentVersion, ReviewTask.document_version_id == DocumentVersion.id)
            .join(SourceDocument, DocumentVersion.document_id == SourceDocument.id)
            .join(OfficialSource, SourceDocument.source_id == OfficialSource.id)
            .join(AcademicUnit, OfficialSource.academic_unit_id == AcademicUnit.id)
            .join(Campus, AcademicUnit.campus_id == Campus.id)
            .join(Institution, Campus.institution_id == Institution.id)
            .filter(
                ReviewTask.status == "pending",
                ReviewTask.reason_code != "suspected_pii",
            )
        )
        if q.strip():
            pat = f"%{q.strip()}%"
            query = query.filter(
                or_(
                    DocumentVersion.title_raw.ilike(pat),
                    Institution.canonical_name.ilike(pat),
                    Institution.id.ilike(pat),
                    SourceDocument.canonical_url.ilike(pat),
                )
            )
        total = query.count()
        rows = (
            query.order_by(ReviewTask.priority.asc(), ReviewTask.created_at.desc())
            .limit(limit)
            .all()
        )
        items = []
        for task, ver, sdoc, _src, unit, campus, inst in rows:
            ev = ver.evidence_json if isinstance(ver.evidence_json, dict) else {}
            date_cands = (
                ev.get("date_candidates")
                if isinstance(ev.get("date_candidates"), list)
                else []
            )
            items.append(
                {
                    "id": task.id,
                    "institutionId": inst.id,
                    "schoolName": inst.current_display_name or inst.canonical_name,
                    "moe985": inst.moe_985,
                    "campusName": campus.name,
                    "unitName": unit.name,
                    "city": inst.city,
                    "title": ver.title_raw,
                    "sourceUrl": sdoc.canonical_url,
                    "publishedAtRaw": ver.published_at_raw,
                    "retrievedAt": ver.retrieved_at.isoformat() if ver.retrieved_at else None,
                    "reasonCode": task.reason_code,
                    "dateCandidates": date_cands[:3],
                    "status": "pending_review",
                }
            )
        return {
            "data": items,
            "total": int(total),
            "meta": {
                "shadowOnly": True,
                "notice": (
                    "以下为官网公开推免专栏试跑抓取的候选标题与原文链接，"
                    "尚未完成人工核验，不触发提醒或作为已确认截止依据。"
                ),
            },
        }

    # -------------------- 邮箱验证码认证 --------------------

    @app.post("/api/v1/auth/request-code")
    def request_login_code(
        payload: RequestCodeIn,
        request: Request,
        db: Session = Depends(get_db),
        cfg: Settings = Depends(get_settings),
    ):
        email = payload.email.strip().lower()
        if not EMAIL_RE.match(email):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"code": "INVALID_EMAIL", "message": "请输入有效的电子邮箱。"},
            )

        email_hash = hmac_sha256(cfg.session_secret, email, purpose="email_lookup")
        now = datetime.now(UTC)
        latest = (
            db.query(LoginCode)
            .filter(
                LoginCode.email_lookup_hash == email_hash,
                LoginCode.purpose == "login",
            )
            .order_by(LoginCode.created_at.desc())
            .first()
        )
        if latest is not None:
            elapsed = (now - _as_utc(latest.created_at)).total_seconds()
            if elapsed < cfg.login_code_cooldown_seconds:
                retry_after = int(cfg.login_code_cooldown_seconds - elapsed) + 1
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail={
                        "code": "RATE_LIMITED",
                        "message": f"请求过于频繁，请在 {retry_after} 秒后重试。",
                        "retryAfter": retry_after,
                    },
                )

        code = generate_login_code()
        ip = request.client.host if request.client else "unknown"
        db.add(
            LoginCode(
                email_lookup_hash=email_hash,
                purpose="login",
                code_hash=hmac_sha256(cfg.session_secret, f"{email_hash}:{code}", purpose="otp"),
                expires_at=now + timedelta(seconds=cfg.login_code_ttl_seconds),
                ip_hash=hmac_sha256(cfg.session_secret, ip, purpose="ip"),
            )
        )
        db.commit()

        result: dict[str, object] = {
            "sent": True,
            "emailMasked": mask_email(email),
            "expiresInSeconds": cfg.login_code_ttl_seconds,
            "cooldownSeconds": cfg.login_code_cooldown_seconds,
        }
        if not cfg.is_production and cfg.expose_dev_login_code:
            result["devCode"] = code
        return result

    @app.post("/api/v1/auth/verify")
    def verify_login_code(
        payload: VerifyCodeIn,
        response: Response,
        request: Request,
        db: Session = Depends(get_db),
        cfg: Settings = Depends(get_settings),
    ):
        email = payload.email.strip().lower()
        email_hash = hmac_sha256(cfg.session_secret, email, purpose="email_lookup")
        now = datetime.now(UTC)

        record = (
            db.query(LoginCode)
            .filter(
                LoginCode.email_lookup_hash == email_hash,
                LoginCode.purpose == "login",
                LoginCode.consumed_at.is_(None),
            )
            .order_by(LoginCode.created_at.desc())
            .first()
        )
        if record is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"code": "CODE_NOT_FOUND", "message": "请先获取验证码。"},
            )
        if _as_utc(record.expires_at) <= now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"code": "CODE_EXPIRED", "message": "验证码已过期，请重新发送。"},
            )
        if record.attempts >= cfg.login_code_max_attempts:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={"code": "TOO_MANY_ATTEMPTS", "message": "错误次数过多，请重新获取验证码。"},
            )

        expected = hmac_sha256(
            cfg.session_secret, f"{email_hash}:{payload.code}", purpose="otp"
        )
        if not constant_time_equal(record.code_hash, expected):
            record.attempts += 1
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"code": "CODE_INVALID", "message": "验证码不正确，请核对后重试。"},
            )

        record.consumed_at = now
        user = db.query(User).filter(User.email_lookup_hash == email_hash).first()
        if user is None:
            user = User(
                email_ciphertext=encrypt_text(cfg.session_secret, email),
                email_lookup_hash=email_hash,
                role="student",
            )
            db.add(user)
            db.flush()
            db.add(
                NotificationPreference(
                    user_id=user.id,
                    email_enabled=False,
                    days_before_json=[3, 1],
                    timezone="Asia/Shanghai",
                )
            )
        elif user.deleted_at is not None:
            user.deleted_at = None
            user.email_ciphertext = encrypt_text(cfg.session_secret, email)

        raw_token = generate_session_token()
        sess = UserSession(
            user_id=user.id,
            token_hash=hmac_sha256(cfg.session_secret, raw_token, purpose="session"),
            expires_at=now + timedelta(days=cfg.session_ttl_days),
        )
        db.add(sess)
        db.add(
            AuditLog(
                actor_type=user.role,
                actor_id=user.id,
                action="auth.login",
                entity_type="user_account",
                entity_id=user.id,
                after_json={"emailMasked": mask_email(email)},
                request_id=getattr(request.state, "request_id", None),
            )
        )
        db.commit()

        response.set_cookie(
            key=cfg.session_cookie_name,
            value=raw_token,
            httponly=True,
            samesite="lax",
            secure=cfg.is_production,
            max_age=cfg.session_ttl_days * 86400,
        )
        return {
            "token": raw_token,
            "user": {
                "id": user.id,
                "emailMasked": mask_email(email),
                "role": user.role,
            },
        }

    @app.post("/api/v1/auth/logout")
    def logout(
        request: Request,
        response: Response,
        db: Session = Depends(get_db),
        cfg: Settings = Depends(get_settings),
    ):
        auth_header = request.headers.get("Authorization", "")
        raw_token = (
            auth_header.removeprefix("Bearer ").strip()
            if auth_header.startswith("Bearer ")
            else request.cookies.get(cfg.session_cookie_name)
        )
        if raw_token:
            token_hash = hmac_sha256(cfg.session_secret, raw_token, purpose="session")
            sess = db.query(UserSession).filter(UserSession.token_hash == token_hash).first()
            if sess is not None:
                sess.revoked_at = datetime.now(UTC)
                db.commit()
        response.delete_cookie(cfg.session_cookie_name)
        return {"ok": True}

    @app.get("/api/v1/auth/me")
    def auth_me(
        user: User = Depends(get_current_user),
        cfg: Settings = Depends(get_settings),
    ):
        email = decrypt_text(cfg.session_secret, user.email_ciphertext)
        return {
            "user": {
                "id": user.id,
                "emailMasked": mask_email(email),
                "role": user.role,
            }
        }

    # -------------------- 个人收藏 / 清单 / 消息 / 设置 --------------------

    @app.get("/api/v1/me/saved")
    def list_saved(
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ):
        rows = (
            db.query(SavedItem)
            .filter(SavedItem.user_id == user.id)
            .order_by(SavedItem.created_at.desc())
            .all()
        )
        return {
            "data": [
                {"batchId": row.batch_id, "createdAt": row.created_at.isoformat()} for row in rows
            ]
        }

    @app.post("/api/v1/me/saved", status_code=status.HTTP_201_CREATED)
    def save_batch(
        payload: SavedItemIn,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ):
        if db.get(OpportunityBatch, payload.batch_id) is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "BATCH_NOT_FOUND", "message": "未找到对应的报名批次。"},
            )
        existing = db.get(SavedItem, (user.id, payload.batch_id))
        if existing is None:
            existing = SavedItem(user_id=user.id, batch_id=payload.batch_id)
            db.add(existing)
            db.commit()
        return {"batchId": existing.batch_id, "saved": True}

    @app.delete("/api/v1/me/saved/{batch_id}")
    def unsave_batch(
        batch_id: str,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ):
        existing = db.get(SavedItem, (user.id, batch_id))
        if existing is not None:
            db.delete(existing)
            db.commit()
        return {"batchId": batch_id, "saved": False}

    @app.get("/api/v1/me/applications")
    def list_applications(
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
        cfg: Settings = Depends(get_settings),
    ):
        rows = (
            db.query(Application)
            .filter(Application.user_id == user.id)
            .order_by(Application.updated_at.desc())
            .all()
        )
        return {"data": [serialize_application(row, cfg.session_secret) for row in rows]}

    @app.post("/api/v1/me/applications", status_code=status.HTTP_201_CREATED)
    def create_application(
        payload: ApplicationCreateIn,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
        cfg: Settings = Depends(get_settings),
    ):
        if db.get(OpportunityBatch, payload.batch_id) is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "BATCH_NOT_FOUND", "message": "未找到对应的报名批次。"},
            )
        existing = (
            db.query(Application)
            .filter(Application.user_id == user.id, Application.batch_id == payload.batch_id)
            .first()
        )
        if existing is not None:
            return {
                "data": serialize_application(existing, cfg.session_secret),
                "created": False,
            }
        item = Application(
            user_id=user.id,
            batch_id=payload.batch_id,
            progress="准备中",
            result="未出结果",
            note_ciphertext="",
            remind_enabled=True,
        )
        db.add(item)
        db.commit()
        db.refresh(item)
        _sync_notifications_for_user(db, user, DEMO_NOW)
        return {"data": serialize_application(item, cfg.session_secret), "created": True}

    @app.patch("/api/v1/me/applications/{application_id}")
    def patch_application(
        application_id: str,
        payload: ApplicationPatchIn,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
        cfg: Settings = Depends(get_settings),
    ):
        item = (
            db.query(Application)
            .filter(Application.id == application_id, Application.user_id == user.id)
            .first()
        )
        if item is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "APPLICATION_NOT_FOUND", "message": "未找到对应的申请记录。"},
            )
        if payload.progress is not None:
            item.progress = payload.progress
        if payload.result is not None:
            item.result = payload.result
        if payload.note is not None:
            item.note_ciphertext = encrypt_text(cfg.session_secret, payload.note)
        if payload.remind_enabled is not None:
            item.remind_enabled = payload.remind_enabled
        db.commit()
        db.refresh(item)
        return {"data": serialize_application(item, cfg.session_secret)}

    @app.delete("/api/v1/me/applications/{application_id}")
    def delete_application(
        application_id: str,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ):
        item = (
            db.query(Application)
            .filter(Application.id == application_id, Application.user_id == user.id)
            .first()
        )
        if item is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "APPLICATION_NOT_FOUND", "message": "未找到对应的申请记录。"},
            )
        # 移除申请只清除本项记录与通知，不删除收藏（docs/product.md S5）
        db.delete(item)
        db.commit()
        return {"deleted": True, "id": application_id}

    @app.get("/api/v1/me/messages")
    def list_messages(
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ):
        rows = _sync_notifications_for_user(db, user, DEMO_NOW)
        return {"data": [serialize_notification(row) for row in rows]}

    @app.post("/api/v1/me/messages/{message_id}/read")
    def mark_message_read(
        message_id: str,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ):
        item = (
            db.query(UserNotification)
            .filter(UserNotification.id == message_id, UserNotification.user_id == user.id)
            .first()
        )
        if item is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "MESSAGE_NOT_FOUND", "message": "未找到对应消息。"},
            )
        if item.read_at is None:
            item.read_at = datetime.now(UTC)
            db.commit()
        return {"id": item.id, "read": True}

    @app.get("/api/v1/me/preferences")
    def get_preferences(
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ):
        pref = db.get(NotificationPreference, user.id)
        if pref is None:
            pref = NotificationPreference(
                user_id=user.id, email_enabled=False, days_before_json=[3, 1]
            )
            db.add(pref)
            db.commit()
        return {
            "data": {
                "emailEnabled": pref.email_enabled,
                "daysBefore": pref.days_before_json,
                "timezone": pref.timezone,
            }
        }

    @app.patch("/api/v1/me/preferences")
    def update_preferences(
        payload: PreferencePatchIn,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ):
        pref = db.get(NotificationPreference, user.id)
        if pref is None:
            pref = NotificationPreference(
                user_id=user.id, email_enabled=False, days_before_json=[3, 1]
            )
            db.add(pref)
        if payload.email_enabled is not None:
            pref.email_enabled = payload.email_enabled
        if payload.days_before is not None:
            cleaned = sorted({d for d in payload.days_before if 1 <= d <= 30}, reverse=True)
            pref.days_before_json = cleaned
        db.commit()
        return {
            "data": {
                "emailEnabled": pref.email_enabled,
                "daysBefore": pref.days_before_json,
                "timezone": pref.timezone,
            }
        }

    @app.delete("/api/v1/me/account")
    def delete_account(
        request: Request,
        response: Response,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
        cfg: Settings = Depends(get_settings),
    ):
        now = datetime.now(UTC)
        db.query(SavedItem).filter(SavedItem.user_id == user.id).delete()
        db.query(UserNotification).filter(UserNotification.user_id == user.id).delete()
        db.query(Application).filter(Application.user_id == user.id).delete()
        pref = db.get(NotificationPreference, user.id)
        if pref is not None:
            pref.email_enabled = False
        db.query(UserSession).filter(UserSession.user_id == user.id).update({"revoked_at": now})
        user.deleted_at = now
        user.email_ciphertext = ""
        db.add(
            AuditLog(
                actor_type="student",
                actor_id=user.id,
                action="account.delete",
                entity_type="user_account",
                entity_id=user.id,
                request_id=getattr(request.state, "request_id", None),
            )
        )
        db.commit()
        response.delete_cookie(cfg.session_cookie_name)
        return {"deleted": True}

    # -------------------- 报错提交 --------------------

    @app.post("/api/v1/bug-reports", status_code=status.HTTP_201_CREATED)
    def create_bug_report(
        payload: BugReportIn,
        db: Session = Depends(get_db),
    ):
        if db.get(Opportunity, payload.opportunity_id) is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "NOT_FOUND", "message": "未找到对应的通知。"},
            )
        report = BugReport(
            opportunity_id=payload.opportunity_id,
            batch_id=payload.batch_id,
            reason=payload.reason,
            detail=payload.detail,
        )
        db.add(report)
        db.commit()
        return {"id": report.id, "status": report.status}

    @app.get("/api/v1/unsubscribe")
    def unsubscribe_email(
        uid: str = Query(min_length=1),
        token: str = Query(min_length=1),
        db: Session = Depends(get_db),
        cfg: Settings = Depends(get_settings),
    ):
        expected = build_unsubscribe_token(cfg.session_secret, uid)
        if not constant_time_equal(token, expected):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"code": "INVALID_UNSUBSCRIBE_TOKEN", "message": "退订链接无效或已损坏。"},
            )
        pref = db.get(NotificationPreference, uid)
        if pref is not None:
            pref.email_enabled = False
            db.commit()
        return {"unsubscribed": True, "message": "已退订邮件提醒，站内提醒不受影响。"}

    # -------------------- 运营后台接口（严格权限隔离） --------------------

    @app.get("/api/v1/admin/overview")
    def admin_overview(
        _operator: User = Depends(require_operator),
        db: Session = Depends(get_db),
    ):
        return {
            "institutionBaseline": db.query(Institution).count(),
            "publishedOpportunities": db.query(Opportunity).count(),
            "pendingReviewTasks": db.query(ReviewTask)
            .filter(ReviewTask.status == "pending")
            .count(),
            "openBugReports": db.query(BugReport).filter(BugReport.status == "open").count(),
        }

    @app.get("/api/v1/admin/review-tasks")
    def admin_review_tasks(
        _operator: User = Depends(require_operator),
        db: Session = Depends(get_db),
    ):
        tasks = (
            db.query(ReviewTask)
            .order_by(ReviewTask.priority.asc(), ReviewTask.created_at.desc())
            .all()
        )
        ver_ids = [t.document_version_id for t in tasks if t.document_version_id]
        meta_by_ver: dict[str, dict[str, object]] = {}
        if ver_ids:
            joined = (
                db.query(
                    DocumentVersion,
                    SourceDocument,
                    OfficialSource,
                    AcademicUnit,
                    Campus,
                    Institution,
                )
                .join(SourceDocument, DocumentVersion.document_id == SourceDocument.id)
                .outerjoin(OfficialSource, SourceDocument.source_id == OfficialSource.id)
                .outerjoin(AcademicUnit, OfficialSource.academic_unit_id == AcademicUnit.id)
                .outerjoin(Campus, AcademicUnit.campus_id == Campus.id)
                .outerjoin(Institution, Campus.institution_id == Institution.id)
                .filter(DocumentVersion.id.in_(ver_ids))
                .all()
            )
            for ver, sdoc, _src, unit, campus, inst in joined:
                ev = ver.evidence_json if isinstance(ver.evidence_json, dict) else {}
                meta_by_ver[ver.id] = {
                    "titleRaw": ver.title_raw,
                    "sourceUrl": sdoc.canonical_url,
                    "publishedAtRaw": ver.published_at_raw,
                    "schoolName": (
                        (inst.current_display_name or inst.canonical_name)
                        if inst
                        else None
                    ),
                    "institutionId": inst.id if inst else None,
                    "campusName": campus.name if campus else None,
                    "unitName": unit.name if unit else None,
                    "dateCandidates": ev.get("date_candidates") or [],
                }
        return {
            "data": [
                {
                    "id": task.id,
                    "taskKind": task.task_kind,
                    "opportunityId": task.opportunity_id,
                    "reasonCode": task.reason_code,
                    "priority": task.priority,
                    "status": task.status,
                    **(meta_by_ver.get(task.document_version_id or "", {})),
                }
                for task in tasks
            ]
        }

    @app.post("/api/v1/admin/review-tasks/{task_id}/resolve")
    def admin_resolve_review_task(
        task_id: str,
        payload: ReviewResolveIn,
        request: Request,
        operator: User = Depends(require_operator),
        db: Session = Depends(get_db),
    ):
        task = db.get(ReviewTask, task_id)
        if task is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "TASK_NOT_FOUND", "message": "未找到对应的审核任务。"},
            )
        before_status = task.status
        task.status = f"resolved_{payload.decision}"
        task.assigned_to = operator.id
        task.resolved_at = datetime.now(UTC)
        db.add(
            AuditLog(
                actor_type=operator.role,
                actor_id=operator.id,
                action=f"review.{payload.decision}",
                entity_type="review_task",
                entity_id=task.id,
                before_json={"status": before_status},
                after_json={"status": task.status},
                reason=payload.reason,
                request_id=getattr(request.state, "request_id", None),
            )
        )
        db.commit()
        return {"id": task.id, "status": task.status, "resolvedBy": operator.id}

    @app.get("/api/v1/admin/sources")
    def admin_list_sources(
        q: str = Query(default=""),
        institution_id: str = Query(default="", alias="institutionId"),
        enabled: str = Query(default="all"),
        policy: str = Query(default="all"),
        page: int = Query(default=1, ge=1),
        page_size: int = Query(default=30, ge=1, le=100, alias="pageSize"),
        _operator: User = Depends(require_operator),
        db: Session = Depends(get_db),
    ):
        base = (
            db.query(OfficialSource, AcademicUnit, Campus, Institution)
            .join(AcademicUnit, OfficialSource.academic_unit_id == AcademicUnit.id)
            .join(Campus, AcademicUnit.campus_id == Campus.id)
            .join(Institution, Campus.institution_id == Institution.id)
        )
        if institution_id.strip():
            base = base.filter(Institution.id == institution_id.strip())
        if enabled == "true":
            base = base.filter(OfficialSource.enabled.is_(True))
        elif enabled == "false":
            base = base.filter(OfficialSource.enabled.is_(False))
        if policy != "all" and policy.strip():
            base = base.filter(OfficialSource.check_policy == policy.strip())
        if q.strip():
            pattern = f"%{q.strip()}%"
            base = base.filter(
                or_(
                    OfficialSource.url.ilike(pattern),
                    OfficialSource.scope_note.ilike(pattern),
                    AcademicUnit.name.ilike(pattern),
                    Institution.canonical_name.ilike(pattern),
                    Institution.id.ilike(pattern),
                )
            )

        total = base.count()
        enabled_count = db.query(func.count(OfficialSource.id)).filter(
            OfficialSource.enabled.is_(True)
        ).scalar() or 0
        total_pages = max(1, (total + page_size - 1) // page_size)
        safe_page = min(page, total_pages)
        rows = (
            base.order_by(Institution.id, AcademicUnit.name, OfficialSource.id)
            .offset((safe_page - 1) * page_size)
            .limit(page_size)
            .all()
        )
        return {
            "data": [
                {
                    "id": src.id,
                    "academicUnitId": src.academic_unit_id,
                    "institutionId": inst.id,
                    "schoolName": inst.current_display_name or inst.canonical_name,
                    "campusName": campus.name,
                    "unitName": unit.name,
                    "unitType": unit.unit_type,
                    "url": src.url,
                    "sourceKind": src.source_kind,
                    "scopeNote": src.scope_note,
                    "checkPolicy": src.check_policy,
                    "enabled": src.enabled,
                }
                for src, unit, campus, inst in rows
            ],
            "total": total,
            "page": safe_page,
            "pageSize": page_size,
            "totalPages": total_pages,
            "enabledCount": int(enabled_count),
        }

    @app.post("/api/v1/admin/sources", status_code=status.HTTP_201_CREATED)
    def admin_create_source(
        payload: OfficialSourceIn,
        request: Request,
        operator: User = Depends(require_operator),
        db: Session = Depends(get_db),
    ):
        normalized_url = payload.url.strip().rstrip("/")
        url_hash = hmac_sha256("source-url", normalized_url, purpose="url")
        existing = (
            db.query(OfficialSource).filter(OfficialSource.url_hash == url_hash).first()
        )
        if existing is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={"code": "SOURCE_EXISTS", "message": "该官方来源 URL 已登记。"},
            )
        src = OfficialSource(
            academic_unit_id=payload.academic_unit_id,
            url=normalized_url,
            url_hash=url_hash,
            source_kind=payload.source_kind,
            scope_note=payload.scope_note,
            check_policy=payload.check_policy,
            enabled=False,  # 核验通过前默认禁用自动采集
        )
        db.add(src)
        db.flush()
        db.add(
            AuditLog(
                actor_type=operator.role,
                actor_id=operator.id,
                action="source.create",
                entity_type="official_source",
                entity_id=src.id,
                after_json={"url": src.url, "enabled": False},
                request_id=getattr(request.state, "request_id", None),
            )
        )
        db.commit()
        return {"id": src.id, "url": src.url, "enabled": src.enabled}

    @app.post("/api/v1/admin/coverage/import")
    def admin_import_coverage(
        payload: dict,
        request: Request,
        dry_run: bool = Query(default=False, alias="dryRun"),
        operator: User = Depends(require_operator),
        db: Session = Depends(get_db),
    ):
        res = import_coverage_payload(
            db,
            payload,
            reviewer_id=operator.id,
            dry_run=dry_run,
            request_id=getattr(request.state, "request_id", None),
        )
        if not res.ok:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"code": "COVERAGE_VALIDATION_FAILED", "errors": res.errors},
            )
        return {
            "ok": True,
            "dryRun": res.dry_run,
            "campusesCreated": res.campuses_created,
            "unitsCreated": res.units_created,
            "assertionsCreated": res.assertions_created,
            "sourcesCreated": res.sources_created,
        }

    return app


app = create_app()
