from __future__ import annotations

import logging
from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy.orm import Session

from .config import Settings
from .domain import DEMO_NOW, compute_batch_status, compute_future_reminders, parse_beijing_dt
from .mailer import Mailer, SmtpMailer, build_unsubscribe_url
from .models import (
    Application,
    DeliveryAttempt,
    JobRun,
    NotificationPreference,
    OpportunityBatch,
    User,
    UserNotification,
)
from .security import decrypt_text

logger = logging.getLogger("baoyan.worker")


def enqueue_due_deliveries(
    session: Session,
    *,
    now: datetime = DEMO_NOW,
) -> int:
    """扫描已生成但尚未创建投递任务的站内/邮件通知，写入幂等 outbox。

    注意：邮件仅对 email_enabled=True 且未注销的用户创建；站内提醒默认开启。
    绝不包含私人备注、成绩或申请结果。
    """
    created = 0
    notifications = session.query(UserNotification).all()

    for notif in notifications:
        user = session.get(User, notif.user_id)
        if user is None or user.deleted_at is not None:
            continue
        pref = session.get(NotificationPreference, user.id)
        email_enabled = bool(pref.email_enabled) if pref else False

        channels = ["in_app"]
        if email_enabled:
            channels.append("email")

        fire_at_raw = (notif.payload_json or {}).get("fireAt")
        scheduled_at = (
            parse_beijing_dt(fire_at_raw).astimezone(UTC)
            if isinstance(fire_at_raw, str)
            else now.astimezone(UTC)
        )

        for channel in channels:
            exists = (
                session.query(DeliveryAttempt)
                .filter(
                    DeliveryAttempt.notification_id == notif.id,
                    DeliveryAttempt.channel == channel,
                )
                .first()
            )
            if exists is not None:
                continue
            session.add(
                DeliveryAttempt(
                    notification_id=notif.id,
                    channel=channel,
                    scheduled_at=scheduled_at,
                    status="pending",
                    attempt_count=0,
                )
            )
            created += 1

    if created:
        session.commit()
    return created


def process_pending_deliveries(
    session: Session,
    settings: Settings,
    mailer: Mailer | None = None,
    *,
    now: datetime = DEMO_NOW,
) -> dict[str, int]:
    """发送前二次校验订阅状态、进度、批次版本与有效性（D04/D05/D06）。"""
    active_mailer: Mailer = mailer or SmtpMailer(settings)
    now_utc = now.astimezone(UTC)
    stats = {"sent": 0, "skipped_stale": 0, "failed": 0}

    pending = (
        session.query(DeliveryAttempt)
        .filter(DeliveryAttempt.status.in_(["pending", "retry"]))
        .all()
    )

    for attempt in pending:
        sched = attempt.scheduled_at
        if sched.tzinfo is None:
            sched = sched.replace(tzinfo=UTC)
        if sched > now_utc:
            continue

        notif = session.get(UserNotification, attempt.notification_id)
        if notif is None:
            attempt.status = "skipped_missing"
            stats["skipped_stale"] += 1
            continue

        user = session.get(User, notif.user_id)
        if user is None or user.deleted_at is not None:
            attempt.status = "skipped_account_deleted"
            stats["skipped_stale"] += 1
            continue

        # 复查关联申请与批次当前状态
        app = session.get(Application, notif.application_id) if notif.application_id else None
        if notif.kind == "临期提醒":
            if app is None or app.progress != "准备中" or not app.remind_enabled:
                attempt.status = "skipped_progress_or_disabled"
                stats["skipped_stale"] += 1
                continue
            batch = session.get(OpportunityBatch, app.batch_id)
            if batch is None:
                attempt.status = "skipped_batch_missing"
                stats["skipped_stale"] += 1
                continue
            # D06: 批次版本变化或已撤销/已满/待核实/已截止 -> 舍弃旧任务
            expected_prefix = f"{user.id}:reminder:{batch.id}:v{batch.version}:"
            st = compute_batch_status(batch, now)
            if not notif.event_key.startswith(expected_prefix) or st in {
                "已撤销",
                "已满",
                "时间待核实",
                "已截止",
            }:
                attempt.status = "skipped_stale_version"
                stats["skipped_stale"] += 1
                continue

        if attempt.channel == "in_app":
            attempt.status = "delivered"
            attempt.attempt_count += 1
            attempt.provider_id = "in_app"
            stats["sent"] += 1
            continue

        # 邮件渠道复查全局订阅开关
        pref = session.get(NotificationPreference, user.id)
        if pref is None or not pref.email_enabled:
            attempt.status = "skipped_unsubscribed"
            stats["skipped_stale"] += 1
            continue

        to_email = decrypt_text(settings.session_secret, user.email_ciphertext)
        if not to_email:
            attempt.status = "failed"
            attempt.error_code = "missing_email"
            stats["failed"] += 1
            continue

        payload = notif.payload_json or {}
        subject = f"[保研信息网] {payload.get('title', notif.kind)}"
        # 邮件正文严格不写入私人备注、成绩或申请结果
        body_lines = [
            str(payload.get("body", "")),
        ]
        if payload.get("oldValue") and payload.get("newValue"):
            body_lines.append(f"变更：{payload['oldValue']} -> {payload['newValue']}")
        if payload.get("sourceUrl"):
            body_lines.append(f"官方原文：{payload['sourceUrl']}")
        body_lines.append("说明：本邮件不含私人备注或申请结果；状态以高校官方原文为准。")

        res = active_mailer.send(
            to_email=to_email,
            subject=subject,
            body_text="\n".join(line for line in body_lines if line),
            unsubscribe_url=build_unsubscribe_url(
                settings.app_base_url, settings.session_secret, user.id
            ),
        )
        attempt.attempt_count += 1
        if res.ok:
            attempt.status = "delivered"
            attempt.provider_id = res.provider_id
            attempt.error_code = None
            stats["sent"] += 1
        else:
            attempt.status = "retry" if attempt.attempt_count < 3 else "failed"
            attempt.error_code = res.error_code
            stats["failed"] += 1

    session.commit()
    return stats


def run_reminder_tick(
    session: Session,
    settings: Settings,
    mailer: Mailer | None = None,
    *,
    now: datetime = DEMO_NOW,
) -> dict[str, int]:
    """幂等调度入口：生成待投递提醒 -> 入 outbox -> 复核并发送。"""
    tick_key = f"scheduler:reminder_tick:{now.astimezone(UTC).strftime('%Y-%m-%dT%H:%M')}"
    existing = session.query(JobRun).filter(JobRun.dedupe_key == tick_key).first()
    if existing is not None and existing.status == "succeeded":
        return {"enqueued": 0, "sent": 0, "skipped_stale": 0, "failed": 0, "duplicate_tick": 1}

    trace_id = uuid4().hex
    job = JobRun(
        job_kind="reminder_tick",
        dedupe_key=tick_key,
        status="running",
        started_at=datetime.now(UTC),
        attempt=1,
        trace_id=trace_id,
    )
    session.add(job)
    session.flush()

    # 为所有处于“准备中”的申请补齐尚未入表的临期提醒事件
    apps = session.query(Application).filter(Application.progress == "准备中").all()
    existing_keys = {row[0] for row in session.query(UserNotification.event_key).all()}
    for app in apps:
        user = session.get(User, app.user_id)
        if user is None or user.deleted_at is not None:
            continue
        pref = session.get(NotificationPreference, user.id)
        days_before = pref.days_before_json if pref else [3, 1]
        batch = session.get(OpportunityBatch, app.batch_id)
        if batch is None:
            continue
        for pt in compute_future_reminders(
            batch, app.progress, app.remind_enabled, days_before, now
        ):
            key = f"{user.id}:{pt.event_key}"
            if key in existing_keys:
                continue
            session.add(
                UserNotification(
                    user_id=user.id,
                    application_id=app.id,
                    kind="临期提醒",
                    event_key=key,
                    payload_json={
                        "opportunityId": batch.opportunity_id,
                        "batchId": batch.id,
                        "title": f"待触发：{batch.batch_label}",
                        "body": f"计划于北京时间 {pt.label} 发送提醒。",
                        "fireAt": pt.fire_at_iso,
                    },
                )
            )
            existing_keys.add(key)

    session.commit()
    enqueued = enqueue_due_deliveries(session, now=now)
    result = process_pending_deliveries(session, settings, mailer=mailer, now=now)

    job.status = "succeeded"
    job.finished_at = datetime.now(UTC)
    session.commit()
    return {"enqueued": enqueued, "duplicate_tick": 0, **result}
