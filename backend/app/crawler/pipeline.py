from __future__ import annotations

import hashlib
from dataclasses import asdict
from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy.orm import Session

from ..domain import build_search_text
from ..models import (
    AuditLog,
    ChangeEvent,
    DocumentOpportunity,
    DocumentVersion,
    JobRun,
    Opportunity,
    OpportunityBatch,
    OpportunityEvent,
    ReviewTask,
    SourceCheck,
    SourceDocument,
)
from .extract import extract_notice_from_document
from .types import ExtractedNotice, MatchResult, PublishDecision, RawFetchedDocument

POLICY_RULE_VERSION = "policy-v0.1"


def _slug(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def match_existing_opportunity(
    session: Session, extracted: ExtractedNotice
) -> MatchResult:
    """按 docs/crawler.md 第 5 节匹配已有机会与批次：

    1. 相同 body_hash（转载或重复检查）-> duplicate_attach_source
    2. 同一 URL 但年份发生变化 -> url_year_mismatch（禁止覆盖往年记录）
    3. 同校同院同校区同入学年同阶段同批次 -> exact_batch
    4. 同标题不同校区 -> same_title_diff_campus（保留独立机会）
    5. 同校同院同阶段但批次无法唯一确定 -> ambiguous_candidate（人工复核）
    """
    existing_ver = (
        session.query(DocumentVersion)
        .filter(DocumentVersion.body_hash == extracted.body_hash)
        .first()
    )
    if existing_ver is not None:
        link = (
            session.query(DocumentOpportunity)
            .filter(DocumentOpportunity.document_version_id == existing_ver.id)
            .first()
        )
        if link is not None:
            return MatchResult(
                kind="exact_same_hash",
                opportunity_id=link.opportunity_id,
                reason="相同正文哈希，补充来源出处而不重复发布。",
            )

    existing_doc = (
        session.query(SourceDocument)
        .filter(SourceDocument.canonical_url == extracted.source_url)
        .first()
    )
    if existing_doc is not None and existing_doc.latest_version_id:
        link = (
            session.query(DocumentOpportunity)
            .filter(DocumentOpportunity.document_version_id == existing_doc.latest_version_id)
            .first()
        )
        if link is not None:
            linked_opp = session.get(Opportunity, link.opportunity_id)
            if (
                linked_opp is not None
                and extracted.admission_year
                and linked_opp.admission_year
                and linked_opp.admission_year != extracted.admission_year
            ):
                return MatchResult(
                    kind="url_year_mismatch",
                    opportunity_id=linked_opp.id,
                    reason="同一 URL 出现不同入学年份，禁止覆盖往年项目。",
                )

    candidates = (
        session.query(Opportunity)
        .filter(
            Opportunity.school_name == extracted.school,
            Opportunity.unit_name == extracted.unit,
        )
        .all()
    )
    for opp in candidates:
        if opp.title == extracted.title_raw and opp.campus_name != extracted.campus:
            continue
        if (
            opp.campus_name == extracted.campus
            and opp.phase == (extracted.phase or opp.phase)
            and (
                not extracted.admission_year
                or not opp.admission_year
                or opp.admission_year == extracted.admission_year
            )
        ):
            matching_batch = next(
                (b for b in opp.batches if b.batch_label == extracted.batch_label),
                None,
            )
            if matching_batch is not None:
                return MatchResult(
                    kind="exact_batch",
                    opportunity_id=opp.id,
                    batch_id=matching_batch.id,
                    reason="唯一匹配到既有项目与批次。",
                )
            if extracted.is_extension_notice and len(opp.batches) == 1:
                return MatchResult(
                    kind="exact_batch",
                    opportunity_id=opp.id,
                    batch_id=opp.batches[0].id,
                    reason="延期通知唯一指向该单批次项目。",
                )
            if extracted.is_extension_notice and len(opp.batches) > 1:
                return MatchResult(
                    kind="ambiguous_candidate",
                    opportunity_id=opp.id,
                    reason="延期通知未唯一指定目标批次，交人工复核。",
                )

    diff_campus_hit = (
        session.query(Opportunity)
        .filter(
            Opportunity.school_name == extracted.school,
            Opportunity.title == extracted.title_raw,
            Opportunity.campus_name != extracted.campus,
        )
        .first()
    )
    if diff_campus_hit is not None:
        return MatchResult(
            kind="same_title_diff_campus",
            reason="同标题但校区不同，保留为独立机会。",
        )

    return MatchResult(kind="new", reason="未命中既有项目，作为新候选处理。")


def decide_publish_policy(
    extracted: ExtractedNotice,
    match: MatchResult,
    *,
    source_verified: bool,
    shadow_mode: bool = True,
) -> PublishDecision:
    """集中式自动发布策略（docs/crawler.md 第 6 节）。"""
    if extracted.excluded_reason:
        return PublishDecision(
            action="exclude",
            reason_code=extracted.excluded_reason,
            detail="命中首版排除规则（统考/公示名单/广告），记录原因且不发布。",
        )

    if extracted.suspected_pii:
        return PublishDecision(
            action="queue_review",
            reason_code="suspected_pii",
            detail="正文疑似包含学生身份证或手机号等个人信息，拦截自动发布并交人工核查。",
        )

    if extracted.attachment_parse_error:
        return PublishDecision(
            action="queue_review",
            reason_code=extracted.attachment_parse_error,
            detail="附件解析失败，保留上一版本并转人工复核。",
        )

    if extracted.attachment_only:
        return PublishDecision(
            action="queue_review",
            reason_code="attachment_only_unread",
            detail="正文仅提示详见附件且无明确日期，转人工复核。",
        )

    if match.kind == "exact_same_hash":
        return PublishDecision(
            action="duplicate_attach_source",
            reason_code="duplicate_body_hash",
            detail="重复内容，仅关联新出处。",
            target_opportunity_id=match.opportunity_id,
        )

    if match.kind == "url_year_mismatch":
        return PublishDecision(
            action="queue_review",
            reason_code="url_reused_across_years",
            detail=match.reason,
            target_opportunity_id=match.opportunity_id,
        )

    if match.kind == "ambiguous_candidate":
        return PublishDecision(
            action="queue_review",
            reason_code="ambiguous_batch_match",
            detail=match.reason,
            target_opportunity_id=match.opportunity_id,
        )

    if extracted.is_revocation_notice or extracted.is_filled_notice:
        return PublishDecision(
            action="queue_review",
            reason_code="revocation_or_filled_verify",
            detail="疑似撤销或名额已满，优先人工核实后生效。",
            target_opportunity_id=match.opportunity_id,
            target_batch_id=match.batch_id,
        )

    if extracted.has_date_conflict:
        return PublishDecision(
            action="queue_review",
            reason_code="deadline_conflict",
            detail="同一报名节点出现多个不一致日期，暂停自动发布。",
        )

    if not extracted.school or not extracted.unit or not extracted.phase:
        return PublishDecision(
            action="queue_review",
            reason_code="missing_required_identity",
            detail="缺少学校、院系或项目阶段依据，交人工补充。",
        )

    if extracted.deadline_precision == "unknown":
        return PublishDecision(
            action="queue_review",
            reason_code="deadline_unknown",
            detail="未能确定报名截止时间或滚动规则，交人工核实。",
        )

    if not extracted.evidence:
        return PublishDecision(
            action="queue_review",
            reason_code="missing_evidence",
            detail="缺少字段原文证据片段，禁止自动发布。",
        )

    if not source_verified:
        return PublishDecision(
            action="queue_review",
            reason_code="unverified_source",
            detail="来源尚未通过覆盖核验，进入审核队列。",
        )

    if extracted.is_extension_notice and match.kind == "exact_batch":
        return PublishDecision(
            action="queue_review" if shadow_mode else "auto_update_extension",
            reason_code="shadow_mode_extension" if shadow_mode else "verified_extension",
            detail=(
                "shadow mode 下仅记录延期差异与审核任务，不直接改写线上批次。"
                if shadow_mode
                else "已核验来源明确唯一指向既有批次的正式延期，自动更新并留存变更记录。"
            ),
            shadow_blocked=shadow_mode,
            target_opportunity_id=match.opportunity_id,
            target_batch_id=match.batch_id,
        )

    if shadow_mode:
        return PublishDecision(
            action="queue_review",
            reason_code="shadow_mode_candidate",
            detail="shadow mode 下已通过全部自动发布规则校验，仅保存候选与证据，不自动发布。",
            shadow_blocked=True,
        )

    return PublishDecision(
        action="auto_publish",
        reason_code="eligible_auto_publish",
        detail="来源已核验、字段唯一、证据齐全且无冲突，允许自动发布。",
    )


def run_fixture_replay(
    session: Session,
    *,
    source_id: str | None,
    docs: list[RawFetchedDocument],
    source_verified: bool = True,
    shadow_mode: bool = True,
) -> list[dict[str, object]]:
    """幂等回放一批脱敏抓取文档，写入不可变版本、审计记录与审核队列/变更。"""
    results: list[dict[str, object]] = []
    now = datetime.now(UTC)

    for doc in docs:
        extracted = extract_notice_from_document(doc)
        dedupe_key = (
            f"replay:{source_id or 'fixture'}:{doc.url}:{extracted.body_hash}"
            f":s{int(shadow_mode)}"
        )

        existing_job = session.query(JobRun).filter(JobRun.dedupe_key == dedupe_key).first()
        if existing_job is not None and existing_job.status == "succeeded":
            results.append(
                {
                    "url": doc.url,
                    "skippedDuplicateJob": True,
                    "dedupeKey": dedupe_key,
                }
            )
            continue

        trace_id = uuid4().hex
        if source_id is not None:
            session.add(
                SourceCheck(
                    source_id=source_id,
                    started_at=now,
                    finished_at=now,
                    status="error" if extracted.attachment_parse_error else "ok",
                    http_status=200,
                    content_hash=extracted.body_hash,
                    error_code=extracted.attachment_parse_error,
                    trace_id=trace_id,
                )
            )

        src_doc = (
            session.query(SourceDocument)
            .filter(SourceDocument.canonical_url == doc.url)
            .first()
        )
        if src_doc is None:
            src_doc = SourceDocument(
                source_id=source_id,
                canonical_url=doc.url,
                document_kind="notice",
            )
            session.add(src_doc)
            session.flush()

        match = match_existing_opportunity(session, extracted)
        decision = decide_publish_policy(
            extracted,
            match,
            source_verified=source_verified,
            shadow_mode=shadow_mode,
        )

        # 保存不可变原文版本（重复 body_hash 复用已有版本 ID）
        doc_ver = (
            session.query(DocumentVersion)
            .filter(
                DocumentVersion.document_id == src_doc.id,
                DocumentVersion.body_hash == extracted.body_hash,
            )
            .first()
        )
        if doc_ver is None:
            doc_ver = DocumentVersion(
                document_id=src_doc.id,
                published_at_raw=doc.published_at_raw,
                title_raw=extracted.title_raw,
                body_hash=extracted.body_hash,
                mime_type=doc.mime_type,
                evidence_json={
                    "parser_version": extracted.parser_version,
                    "rule_version": decision.rule_version,
                    "evidence": [asdict(ev) for ev in extracted.evidence],
                    "date_candidates": [asdict(dc) for dc in extracted.date_candidates],
                },
            )
            session.add(doc_ver)
            session.flush()
            src_doc.latest_version_id = doc_ver.id

        if decision.action == "duplicate_attach_source" and decision.target_opportunity_id:
            if (
                session.get(DocumentOpportunity, (doc_ver.id, decision.target_opportunity_id))
                is None
            ):
                session.add(
                    DocumentOpportunity(
                        document_version_id=doc_ver.id,
                        opportunity_id=decision.target_opportunity_id,
                        relation_kind="repost_source",
                    )
                )

        elif decision.action == "auto_publish":
            stable_key = (
                f"{extracted.school}:{extracted.campus}:{extracted.unit}:"
                f"{extracted.phase}:{extracted.admission_year or 'unknown'}:"
                f"{_slug(extracted.title_raw)}"
            )
            opp = (
                session.query(Opportunity)
                .filter(Opportunity.stable_key == stable_key)
                .first()
            )
            if opp is None:
                opp_id = f"rep-{_slug(stable_key)}"
                opp = Opportunity(
                    id=opp_id,
                    stable_key=stable_key,
                    school_name=extracted.school,
                    school_aliases_json=[],
                    campus_name=extracted.campus,
                    unit_name=extracted.unit,
                    city=extracted.city or "待核实",
                    province=extracted.province or "待核实",
                    tier=extracted.tier,
                    title=extracted.title_raw,
                    phase=extracted.phase or "夏令营",
                    announcement_year=extracted.announcement_year or "2027",
                    activity_year=extracted.activity_year or extracted.announcement_year or "2027",
                    admission_year=extracted.admission_year,
                    category=extracted.unit,
                    majors_json=[],
                    major_codes_json=[],
                    summary=doc.body_text[:180],
                    eligibility="详见官方原文",
                    materials="详见官方原文",
                    source_label=f"{extracted.school}{extracted.unit}",
                    source_url=doc.url,
                    source_healthy=True,
                    visibility="published",
                    posted_at=doc.published_at_raw or "2027-06-07",
                    first_seen_at=now.isoformat(),
                    verified_at=now.isoformat(),
                    search_text=build_search_text(
                        title=extracted.title_raw,
                        school=extracted.school,
                        aliases=[],
                        campus=extracted.campus,
                        unit=extracted.unit,
                        city=extracted.city,
                        province=extracted.province,
                        category=extracted.unit,
                        majors=[],
                        major_codes=[],
                        batch_labels=[extracted.batch_label],
                    ),
                    data_version=1,
                    is_demo=True,
                )
                session.add(opp)
                session.flush()

                batch = OpportunityBatch(
                    id=f"{opp.id}-b1",
                    opportunity_id=opp.id,
                    batch_label=extracted.batch_label,
                    application_status="open",
                    end_at=extracted.deadline_end_at,
                    start_explicit=True,
                    date_precision=extracted.deadline_precision,
                    deadline_raw=extracted.deadline_raw,
                    rolling_note=extracted.rolling_note,
                    apply_url=extracted.apply_url,
                    majors_json=[],
                    cultivation_types_json=["未说明"],
                    updated_from_version_id=doc_ver.id,
                    version=1,
                )
                session.add(batch)
                session.flush()

                for idx, cand in enumerate(extracted.date_candidates):
                    session.add(
                        OpportunityEvent(
                            id=f"{batch.id}-ev-{idx}",
                            batch_id=batch.id,
                            event_type=cand.purpose,
                            ends_at=cand.iso_value,
                            date_precision=cand.precision,
                            raw_text=cand.raw_text,
                            source_version_id=doc_ver.id,
                        )
                    )

            if session.get(DocumentOpportunity, (doc_ver.id, opp.id)) is None:
                session.add(
                    DocumentOpportunity(
                        document_version_id=doc_ver.id,
                        opportunity_id=opp.id,
                        relation_kind="primary_notice",
                    )
                )

        elif decision.action == "auto_update_extension" and decision.target_batch_id:
            target_batch = session.get(OpportunityBatch, decision.target_batch_id)
            if target_batch is not None and target_batch.end_at != extracted.deadline_end_at:
                old_end = target_batch.end_at or "未定"
                target_batch.end_at = extracted.deadline_end_at
                target_batch.date_precision = extracted.deadline_precision
                target_batch.deadline_raw = extracted.deadline_raw
                target_batch.version += 1
                target_batch.updated_from_version_id = doc_ver.id
                session.add(
                    ChangeEvent(
                        id=f"chg-{_slug(doc_ver.id + target_batch.id)}",
                        opportunity_id=target_batch.opportunity_id,
                        batch_id=target_batch.id,
                        event_kind="延期",
                        field_label="网上报名截止",
                        old_value=old_end,
                        new_value=extracted.deadline_end_at or "未定",
                        summary=f"依据官方延期公告自动更新：{extracted.deadline_raw}",
                        source_url=doc.url,
                        verified=True,
                        changed_at=doc.published_at_raw or now.isoformat(),
                        document_version_id=doc_ver.id,
                        decision="auto",
                    )
                )

        elif decision.action == "queue_review":
            high_priority = {
                "deadline_conflict",
                "revocation_or_filled_verify",
                "suspected_pii",
            }
            priority = 10 if decision.reason_code in high_priority else 30
            session.add(
                ReviewTask(
                    task_kind="candidate_review",
                    document_version_id=doc_ver.id,
                    opportunity_id=decision.target_opportunity_id,
                    reason_code=decision.reason_code,
                    priority=priority,
                    status="pending",
                )
            )

        session.add(
            AuditLog(
                actor_type="system",
                actor_id="crawler_pipeline",
                action=f"crawler.{decision.action}",
                entity_type="document_version",
                entity_id=doc_ver.id,
                after_json={
                    "reason_code": decision.reason_code,
                    "shadow_mode": shadow_mode,
                    "rule_version": decision.rule_version,
                    "parser_version": extracted.parser_version,
                },
                reason=decision.detail,
                request_id=trace_id,
            )
        )
        session.add(
            JobRun(
                job_kind="fixture_replay",
                dedupe_key=dedupe_key,
                status="succeeded",
                started_at=now,
                finished_at=now,
                attempt=1,
                trace_id=trace_id,
            )
        )
        session.commit()

        results.append(
            {
                "url": doc.url,
                "action": decision.action,
                "reasonCode": decision.reason_code,
                "shadowBlocked": decision.shadow_blocked,
                "matchKind": match.kind,
                "admissionYear": extracted.admission_year,
                "announcementYear": extracted.announcement_year,
                "deadlinePrecision": extracted.deadline_precision,
                "deadlineEndAt": extracted.deadline_end_at,
                "datePurposes": [c.purpose for c in extracted.date_candidates],
                "suspectedPii": extracted.suspected_pii,
                "skippedDuplicateJob": False,
            }
        )

    return results
