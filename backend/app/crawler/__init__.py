"""P4 官方通知采集内核与 shadow mode 脱敏回放引擎。"""

from .adapters import (
    HtmlListDetailAdapter,
    ManualSourceAdapter,
    PdfAttachmentAdapter,
    SourceAdapter,
)
from .extract import (
    contains_suspected_pii,
    extract_notice_from_document,
)
from .pipeline import (
    decide_publish_policy,
    match_existing_opportunity,
    run_fixture_replay,
)

__all__ = [
    "HtmlListDetailAdapter",
    "ManualSourceAdapter",
    "PdfAttachmentAdapter",
    "SourceAdapter",
    "contains_suspected_pii",
    "decide_publish_policy",
    "extract_notice_from_document",
    "match_existing_opportunity",
    "run_fixture_replay",
]
