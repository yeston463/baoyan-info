from __future__ import annotations

import hashlib
import re
from html.parser import HTMLParser

from .types import DateCandidate, EvidenceSpan, ExtractedNotice, RawFetchedDocument

PARSER_VERSION = "p4-extractor-v0.1"

STAGE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("补报名", re.compile(r"(补报名|补充报名|增补)")),
    ("夏令营", re.compile(r"(夏令营|暑期(?:学术|科研|优秀大学生)?营)")),
    ("冬令营", re.compile(r"(冬令营|寒假.*营)")),
    ("预推免", re.compile(r"(预推免|预报名|提前批)")),
    ("正式推免", re.compile(r"(正式推免|接收推荐免试|推免(?:生)?接收|直博(?:生)?招生)")),
]

EXCLUSION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("excluded_gaokao_or_unified_exam", re.compile(r"(全国硕士研究生统一招生考试|统考招生简章)")),
    ("excluded_admitted_list", re.compile(r"(拟录取名单公示|公示名单|入营名单公示)")),
    ("excluded_advertisement", re.compile(r"(培训班招生|考研辅导|商业广告)")),
]

ATTACHMENT_ONLY_RE = re.compile(r"(详见附件|见附件|具体安排见附件|请下载附件)")

# 中文日期 + 可选时分（北京时间语义）
DATETIME_RE = re.compile(
    r"(?:(20\d{2})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日"
    r"(?:\s*(\d{1,2})[:：](\d{2}))?"
)

ROLLING_RE = re.compile(r"(招满即止|额满即止|报满即止)")

# 疑似学生个人信息（18 位身份证号 / 大陆 11 位手机号 / 考生编号表头）
ID_CARD_RE = re.compile(r"\b\d{17}[\dXx]\b")
PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
PII_TABLE_HINT_RE = re.compile(r"(身份证号|手机号|联系电话|准考证号|考生编号)")

APPLY_URL_RE = re.compile(r"https?://[^\s\"'<>]*(?:apply|bm|yjs|recruit|zhaosheng)[^\s\"'<>]*")


class _VisibleTextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._skip = False
        self.parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style"}:
            self._skip = True

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style"}:
            self._skip = False
        if tag in {"p", "br", "li", "div", "tr", "h1", "h2", "h3"}:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self._skip and data.strip():
            self.parts.append(data.strip())


def html_to_text(html: str) -> str:
    parser = _VisibleTextExtractor()
    parser.feed(html)
    lines = [line.strip() for line in "".join(parser.parts).splitlines() if line.strip()]
    return "\n".join(lines)


def compute_body_hash(text: str) -> str:
    normalized = re.sub(r"\s+", " ", text).strip().encode("utf-8")
    return hashlib.sha256(normalized).hexdigest()


def contains_suspected_pii(text: str) -> bool:
    if ID_CARD_RE.search(text):
        return True
    # 若同时出现表格表头关键词和手机号，判定为疑似包含学生个人信息
    if PII_TABLE_HINT_RE.search(text) and PHONE_RE.search(text):
        return True
    return False


def _detect_purpose(sentence: str) -> str:
    if any(token in sentence for token in ("邮寄", "寄达", "纸质")):
        return "纸质邮寄"
    if any(token in sentence for token in ("面试", "考核", "复试")):
        return "考核面试"
    if any(token in sentence for token in ("系统确认", "意向确认", "确认参加")):
        return "系统确认"
    return "网上报名"


def _format_iso(year: str, month: str, day: str, hour: str | None, minute: str | None) -> str:
    mm = f"{int(month):02d}"
    dd = f"{int(day):02d}"
    if hour is not None and minute is not None:
        return f"{year}-{mm}-{dd}T{int(hour):02d}:{int(minute):02d}:00+08:00"
    return f"{year}-{mm}-{dd}"


def extract_stage(title: str, body: str) -> tuple[str | None, str | None]:
    for stage, pattern in STAGE_PATTERNS:
        m = pattern.search(title)
        if m:
            return stage, m.group(0)
    for stage, pattern in STAGE_PATTERNS:
        m = pattern.search(body)
        if m:
            return stage, m.group(0)
    return None, None


def extract_excluded_reason(title: str, body: str) -> str | None:
    combined = f"{title}\n{body}"
    for code, pattern in EXCLUSION_PATTERNS:
        if pattern.search(combined):
            return code
    return None


def extract_years(
    title: str, body: str, published_at_raw: str | None
) -> tuple[str | None, str | None, str | None]:
    """区分公告年、活动年与入学年，绝不互相推测填补。"""
    announcement_year: str | None = None
    if published_at_raw:
        m_pub = re.search(r"(20\d{2})", published_at_raw)
        if m_pub:
            announcement_year = m_pub.group(1)

    admission_year: str | None = None
    m_adm = re.search(r"(20\d{2})\s*(?:年\s*入学|级|年\s*(?:接收|推免|硕士|直博))", title)
    if not m_adm:
        m_adm = re.search(
            r"面向\s*(20\d{2})\s*届|(20\d{2})\s*年\s*入学|(20\d{2})\s*级\s*推免", body
        )
    if m_adm:
        admission_year = next(g for g in m_adm.groups() if g)

    activity_year: str | None = None
    m_act = re.search(r"(20\d{2})\s*年\s*(?:夏令营|冬令营|暑期)", title)
    if m_act:
        activity_year = m_act.group(1)
    elif announcement_year:
        activity_year = announcement_year

    return announcement_year, activity_year, admission_year


def extract_date_candidates(
    body: str, fallback_year: str | None
) -> list[DateCandidate]:
    candidates: list[DateCandidate] = []
    sentences = [s.strip() for s in re.split(r"[。\n；;]", body) if s.strip()]

    for sentence in sentences:
        purpose = _detect_purpose(sentence)
        has_rolling = bool(ROLLING_RE.search(sentence))
        date_matches = list(DATETIME_RE.finditer(sentence))

        if has_rolling and purpose == "网上报名":
            if date_matches:
                # 招满即止 + 最晚日期：取最后一个明确截止日期
                match = date_matches[-1]
                year = match.group(1) or fallback_year
                if year:
                    iso = _format_iso(
                        year, match.group(2), match.group(3), match.group(4), match.group(5)
                    )
                    candidates.append(
                        DateCandidate(
                            purpose="网上报名",
                            precision="rolling_until",
                            iso_value=iso,
                            raw_text=sentence,
                            snippet=match.group(0),
                        )
                    )
                    continue
            candidates.append(
                DateCandidate(
                    purpose="网上报名",
                    precision="rolling",
                    iso_value=None,
                    raw_text=sentence,
                    snippet=ROLLING_RE.search(sentence).group(0),  # type: ignore[union-attr]
                )
            )
            continue

        if not date_matches:
            continue

        # 对于报名截止行，取带“截止 / 截至 / 至”上下文的目标日期；避免把开始日期误作截止
        is_deadline_sentence = any(
            kw in sentence for kw in ("截止", "截至", "延期至", "延至", "前寄达", "前完成", "最晚")
        )
        if purpose == "网上报名" and not is_deadline_sentence and "延期" not in sentence:
            # 普通提及发布或开始日期的行不作为报名截止候选
            continue

        # 对“原 X 日延期至 Y 日”取“延期至”之后的日期作为新截止候选
        target_matches = date_matches
        if "延期至" in sentence or "延至" in sentence:
            after = re.split(r"(?:延期至|延至)", sentence, maxsplit=1)[-1]
            after_matches = list(DATETIME_RE.finditer(after))
            if after_matches:
                target_matches = [after_matches[0]]

        for match in target_matches:
            year = match.group(1) or fallback_year
            if not year:
                continue
            precision = "datetime" if (match.group(4) and match.group(5)) else "date"
            iso = _format_iso(
                year, match.group(2), match.group(3), match.group(4), match.group(5)
            )
            candidates.append(
                DateCandidate(
                    purpose=purpose,
                    precision=precision,
                    iso_value=iso,
                    raw_text=sentence,
                    snippet=match.group(0),
                )
            )

    return candidates


def extract_notice_from_document(doc: RawFetchedDocument) -> ExtractedNotice:
    body_text = doc.body_text.strip() or (html_to_text(doc.html_raw) if doc.html_raw else "")
    body_hash = doc.body_hash_override or compute_body_hash(body_text)
    evidence: list[EvidenceSpan] = []

    phase, phase_snippet = extract_stage(doc.title_raw, body_text)
    if phase and phase_snippet:
        evidence.append(
            EvidenceSpan(
                field_name="phase",
                snippet=phase_snippet,
                locator="title/body",
                source_url=doc.url,
            )
        )

    ann_year, act_year, adm_year = extract_years(
        doc.title_raw, body_text, doc.published_at_raw
    )
    if adm_year:
        evidence.append(
            EvidenceSpan(
                field_name="admission_year",
                snippet=adm_year,
                locator="title/body",
                source_url=doc.url,
            )
        )

    excluded_reason = extract_excluded_reason(doc.title_raw, body_text)
    suspected_pii = contains_suspected_pii(body_text)
    attachment_only = bool(ATTACHMENT_ONLY_RE.search(body_text)) and not DATETIME_RE.search(
        body_text
    ) and not ROLLING_RE.search(body_text)

    fallback_year = act_year or ann_year
    date_candidates = extract_date_candidates(body_text, fallback_year)
    apply_candidates = [c for c in date_candidates if c.purpose == "网上报名"]

    # 多个不同报名截止日期（排除完全相同值）判定为日期冲突
    unique_iso = {c.iso_value for c in apply_candidates if c.iso_value is not None}
    has_date_conflict = len(unique_iso) > 1

    deadline_precision = "unknown"
    deadline_end_at: str | None = None
    deadline_raw = "原文未明确说明报名截止日期"
    rolling_note: str | None = None

    if len(apply_candidates) == 1 or (len(unique_iso) == 1 and apply_candidates):
        chosen = apply_candidates[-1]
        deadline_precision = chosen.precision
        deadline_end_at = chosen.iso_value
        deadline_raw = chosen.raw_text
        if chosen.precision in {"rolling", "rolling_until"}:
            rolling_note = "原文含招满即止表述，可能提前额满。"
        evidence.append(
            EvidenceSpan(
                field_name="deadline",
                snippet=chosen.snippet,
                locator="body",
                source_url=doc.url,
            )
        )
    elif has_date_conflict:
        deadline_raw = "；".join(c.raw_text for c in apply_candidates[:3])

    apply_url = doc.explicit_apply_url
    if not apply_url:
        m_url = APPLY_URL_RE.search(body_text)
        if m_url:
            apply_url = m_url.group(0)

    is_ext = doc.is_extension_notice or bool(
        re.search(r"(延期|延长.{0,20}报名时间|报名时间延长)", doc.title_raw)
    )
    is_rev = doc.is_revocation_notice or bool(re.search(r"(取消|撤销).*通知", doc.title_raw))
    is_fill = doc.is_filled_notice or bool(
        re.search(r"(名额已满|报名已满|停止报名)", doc.title_raw)
    )

    return ExtractedNotice(
        source_url=doc.url,
        title_raw=doc.title_raw,
        body_hash=body_hash,
        school=doc.school,
        campus=doc.campus,
        unit=doc.unit,
        city=doc.city,
        province=doc.province,
        tier=doc.tier,
        batch_label=doc.batch_label,
        phase=phase,
        announcement_year=ann_year,
        activity_year=act_year,
        admission_year=adm_year,
        apply_url=apply_url,
        deadline_precision=deadline_precision,
        deadline_end_at=deadline_end_at,
        deadline_raw=deadline_raw,
        rolling_note=rolling_note,
        date_candidates=date_candidates,
        evidence=evidence,
        has_date_conflict=has_date_conflict,
        attachment_only=attachment_only,
        attachment_parse_error=doc.attachment_parse_error,
        excluded_reason=excluded_reason,
        suspected_pii=suspected_pii,
        is_extension_notice=is_ext,
        is_revocation_notice=is_rev,
        is_filled_notice=is_fill,
        parser_version=PARSER_VERSION,
    )
