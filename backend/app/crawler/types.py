from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

DecisionAction = Literal[
    "auto_publish",
    "auto_update_extension",
    "duplicate_attach_source",
    "queue_review",
    "exclude",
]


@dataclass(frozen=True)
class EvidenceSpan:
    field_name: str
    snippet: str
    locator: str
    source_url: str


@dataclass(frozen=True)
class RawListItem:
    title: str
    url: str
    published_at_raw: str | None = None


@dataclass(frozen=True)
class RawFetchedDocument:
    url: str
    title_raw: str
    body_text: str
    html_raw: str = ""
    mime_type: str = "text/html"
    published_at_raw: str | None = None
    school: str = ""
    campus: str = "主校区"
    unit: str = ""
    city: str = ""
    province: str = ""
    tier: str = "211"
    batch_label: str = "统一批次"
    attachment_urls: tuple[str, ...] = ()
    attachment_bytes: bytes | None = None
    attachment_parse_error: str | None = None
    explicit_apply_url: str | None = None
    is_extension_notice: bool = False
    is_revocation_notice: bool = False
    is_filled_notice: bool = False
    body_hash_override: str | None = None


@dataclass(frozen=True)
class DateCandidate:
    purpose: str  # 网上报名 / 纸质邮寄 / 考核面试 / 系统确认
    precision: str  # datetime / date / rolling / rolling_until / unknown
    iso_value: str | None
    raw_text: str
    snippet: str


@dataclass
class ExtractedNotice:
    source_url: str
    title_raw: str
    body_hash: str
    school: str
    campus: str
    unit: str
    city: str
    province: str
    tier: str
    batch_label: str
    phase: str | None
    announcement_year: str | None
    activity_year: str | None
    admission_year: str | None
    apply_url: str | None
    deadline_precision: str
    deadline_end_at: str | None
    deadline_raw: str
    rolling_note: str | None
    date_candidates: list[DateCandidate] = field(default_factory=list)
    evidence: list[EvidenceSpan] = field(default_factory=list)
    has_date_conflict: bool = False
    attachment_only: bool = False
    attachment_parse_error: str | None = None
    excluded_reason: str | None = None
    suspected_pii: bool = False
    is_extension_notice: bool = False
    is_revocation_notice: bool = False
    is_filled_notice: bool = False
    parser_version: str = "p4-extractor-v0.1"


@dataclass(frozen=True)
class MatchResult:
    kind: Literal[
        "exact_same_hash",
        "exact_batch",
        "url_year_mismatch",
        "same_title_diff_campus",
        "ambiguous_candidate",
        "new",
    ]
    opportunity_id: str | None = None
    batch_id: str | None = None
    reason: str = ""


@dataclass(frozen=True)
class PublishDecision:
    action: DecisionAction
    reason_code: str
    detail: str
    shadow_blocked: bool = False
    target_opportunity_id: str | None = None
    target_batch_id: str | None = None
    rule_version: str = "policy-v0.1"
