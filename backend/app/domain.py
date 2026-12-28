from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from .models import Opportunity, OpportunityBatch

BEIJING_TZ = timezone(timedelta(hours=8))
DEMO_NOW_ISO = "2027-06-07T10:00:00+08:00"
DEMO_NOW = datetime.fromisoformat(DEMO_NOW_ISO)

DATE_ONLY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

ENDED_STATUSES = {"已截止", "已撤销", "已满"}

STATUS_RANK = {
    "报名中": 0,
    "开始时间未说明": 1,
    "未开始": 2,
    "时间待核实": 3,
    "招满即止": 4,
    "已截止": 5,
    "已满": 6,
    "已撤销": 7,
}


def parse_beijing_dt(value: str) -> datetime:
    if DATE_ONLY_RE.match(value):
        return datetime.fromisoformat(f"{value}T00:00:00+08:00")
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        return dt.replace(tzinfo=BEIJING_TZ)
    return dt.astimezone(BEIJING_TZ)


def to_beijing_date_key(value: datetime | str) -> str:
    dt = parse_beijing_dt(value) if isinstance(value, str) else value.astimezone(BEIJING_TZ)
    return dt.strftime("%Y-%m-%d")


def get_batch_cutoff_dt(batch: OpportunityBatch) -> datetime | None:
    if not batch.end_at:
        return None
    if batch.date_precision == "datetime":
        return parse_beijing_dt(batch.end_at)
    if batch.date_precision in {"date", "rolling_until"}:
        if DATE_ONLY_RE.match(batch.end_at):
            return parse_beijing_dt(batch.end_at) + timedelta(days=1)
        return parse_beijing_dt(batch.end_at)
    return None


def compute_batch_status(batch: OpportunityBatch, now: datetime = DEMO_NOW) -> str:
    """与 docs/product.md 第 5 节严格一致的优先级状态机。"""
    if batch.cancelled:
        return "已撤销"
    if batch.filled:
        return "已满"
    if batch.paused_review or batch.date_precision == "unknown":
        return "时间待核实"

    now_bj = now.astimezone(BEIJING_TZ)
    cutoff = get_batch_cutoff_dt(batch)
    if cutoff is not None and now_bj >= cutoff:
        return "已截止"

    if batch.start_at and now_bj < parse_beijing_dt(batch.start_at):
        return "未开始"

    if batch.date_precision in {"rolling", "rolling_until"}:
        return "招满即止"

    if not batch.start_explicit and not batch.start_at:
        return "开始时间未说明"

    return "报名中"


def get_calendar_date_key(batch: OpportunityBatch) -> str | None:
    if batch.cancelled or batch.filled or batch.paused_review:
        return None
    if batch.date_precision in {"rolling", "unknown"} or not batch.end_at:
        return None
    return to_beijing_date_key(batch.end_at)


def format_deadline_short(batch: OpportunityBatch, now: datetime = DEMO_NOW) -> str:
    if batch.cancelled:
        return "已撤销"
    if batch.filled:
        return "名额已满"
    if batch.paused_review or batch.date_precision == "unknown":
        return "截止时间待核实"
    if batch.date_precision == "rolling":
        return "招满即止"
    if not batch.end_at:
        return "原文未说明"

    dt = parse_beijing_dt(batch.end_at)
    date_text = dt.strftime("%m-%d")
    time_text = dt.strftime("%H:%M")

    if batch.date_precision == "rolling_until":
        suffix = date_text if DATE_ONLY_RE.match(batch.end_at) else f"{date_text} {time_text}"
        return f"招满即止（至 {suffix}）"

    if batch.date_precision == "date":
        status = compute_batch_status(batch, now)
        if status != "已截止" and to_beijing_date_key(now) == dt.strftime("%Y-%m-%d"):
            return "今日截止"
        return date_text

    return f"{date_text} {time_text}"


def pick_primary_batch(
    opportunity: Opportunity, now: datetime = DEMO_NOW
) -> tuple[OpportunityBatch, str]:
    ranked = [
        (batch, compute_batch_status(batch, now))
        for batch in opportunity.batches
    ]
    ranked.sort(
        key=lambda pair: (
            STATUS_RANK.get(pair[1], 99),
            get_batch_cutoff_dt(pair[0]).timestamp()
            if get_batch_cutoff_dt(pair[0]) is not None
            else float("inf"),
            pair[0].id,
        )
    )
    return ranked[0]


@dataclass(frozen=True)
class ReminderPoint:
    days_before: int
    date_key: str
    fire_at_iso: str
    event_key: str
    label: str


def compute_future_reminders(
    batch: OpportunityBatch,
    progress: str,
    remind_enabled: bool,
    days_before: list[int],
    now: datetime = DEMO_NOW,
) -> list[ReminderPoint]:
    if not remind_enabled or progress != "准备中":
        return []
    status = compute_batch_status(batch, now)
    if status in {"已撤销", "已满", "时间待核实", "已截止"}:
        return []
    if not batch.end_at or batch.date_precision in {"rolling", "unknown"}:
        return []

    now_bj = now.astimezone(BEIJING_TZ)
    deadline_date = parse_beijing_dt(batch.end_at).date()
    cutoff = get_batch_cutoff_dt(batch)

    points: list[ReminderPoint] = []
    for days in sorted({d for d in days_before if d > 0}, reverse=True):
        fire_date = deadline_date - timedelta(days=days)
        fire_dt = datetime(
            fire_date.year, fire_date.month, fire_date.day, 9, 0, tzinfo=BEIJING_TZ
        )
        if fire_dt <= now_bj:
            continue
        if cutoff is not None and fire_dt >= cutoff:
            continue
        date_key = fire_date.strftime("%Y-%m-%d")
        points.append(
            ReminderPoint(
                days_before=days,
                date_key=date_key,
                fire_at_iso=fire_dt.isoformat(),
                event_key=f"reminder:{batch.id}:v{batch.version}:d{days}",
                label=f"截止前 {days} 天 · {fire_date.strftime('%m-%d')} 09:00",
            )
        )
    return points


def build_search_text(
    *,
    title: str,
    school: str,
    aliases: list[str],
    campus: str,
    unit: str,
    city: str,
    province: str,
    category: str,
    majors: list[str],
    major_codes: list[str],
    batch_labels: list[str],
) -> str:
    parts = [
        title,
        school,
        *aliases,
        campus,
        unit,
        city,
        province,
        category,
        *majors,
        *major_codes,
        *batch_labels,
    ]
    return " ".join(part.strip().lower() for part in parts if part and part.strip())
