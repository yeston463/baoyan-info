from __future__ import annotations

import hashlib
from html.parser import HTMLParser
from typing import Protocol
from urllib.parse import urljoin

from .extract import html_to_text
from .types import RawFetchedDocument, RawListItem


class SourceAdapter(Protocol):
    adapter_name: str

    def parse_list(self, html: str, base_url: str) -> list[RawListItem]: ...
    def parse_detail(
        self,
        html: str,
        url: str,
        *,
        school: str,
        campus: str,
        unit: str,
        city: str,
        province: str,
        tier: str,
        published_at_raw: str | None = None,
    ) -> RawFetchedDocument: ...


class _ListLinkParser(HTMLParser):
    def __init__(self, base_url: str) -> None:
        super().__init__()
        self.base_url = base_url
        self.items: list[RawListItem] = []
        self._current_href: str | None = None
        self._current_text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "a":
            attr_map = dict(attrs)
            href = attr_map.get("href")
            if href and not href.startswith("#") and not href.startswith("javascript:"):
                self._current_href = urljoin(self.base_url, href)
                self._current_text = []

    def handle_data(self, data: str) -> None:
        if self._current_href is not None:
            self._current_text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._current_href is not None:
            title = "".join(self._current_text).strip()
            if title:
                self.items.append(RawListItem(title=title, url=self._current_href))
            self._current_href = None
            self._current_text = []


class _DetailMetaParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._in_title = False
        self._in_h1 = False
        self.h1_parts: list[str] = []
        self.title_parts: list[str] = []
        self.attachment_urls: list[str] = []
        self.published_at_raw: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = dict(attrs)
        if tag == "h1":
            self._in_h1 = True
        elif tag == "title":
            self._in_title = True
        elif tag == "meta" and attr_map.get("name") in {"publish-date", "pubdate"}:
            self.published_at_raw = attr_map.get("content")
        elif tag == "a":
            href = attr_map.get("href") or ""
            if href.lower().endswith((".pdf", ".doc", ".docx")):
                self.attachment_urls.append(href)

    def handle_data(self, data: str) -> None:
        if self._in_h1:
            self.h1_parts.append(data)
        if self._in_title:
            self.title_parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "h1":
            self._in_h1 = False
        elif tag == "title":
            self._in_title = False


class HtmlListDetailAdapter:
    """适用常规 HTML 栏目列表页与详情页（零外部解析依赖）。"""

    adapter_name = "html_list_detail"

    def parse_list(self, html: str, base_url: str) -> list[RawListItem]:
        parser = _ListLinkParser(base_url)
        parser.feed(html)
        return parser.items

    def parse_detail(
        self,
        html: str,
        url: str,
        *,
        school: str,
        campus: str,
        unit: str,
        city: str,
        province: str,
        tier: str,
        published_at_raw: str | None = None,
    ) -> RawFetchedDocument:
        meta = _DetailMetaParser()
        meta.feed(html)
        title = "".join(meta.h1_parts).strip() or "".join(meta.title_parts).strip()
        body = html_to_text(html)
        attachments = tuple(urljoin(url, href) for href in meta.attachment_urls)
        return RawFetchedDocument(
            url=url,
            title_raw=title,
            body_text=body,
            html_raw=html,
            mime_type="text/html",
            published_at_raw=published_at_raw or meta.published_at_raw,
            school=school,
            campus=campus,
            unit=unit,
            city=city,
            province=province,
            tier=tier,
            attachment_urls=attachments,
        )


class PdfAttachmentAdapter:
    """公开 PDF 附件解析适配器：解析失败时显式标记错误，不覆盖上一版本。"""

    adapter_name = "pdf_attachment"

    def inspect_bytes(self, pdf_bytes: bytes, url: str) -> tuple[str | None, str | None, str]:
        digest = hashlib.sha256(pdf_bytes).hexdigest()
        if not pdf_bytes or not pdf_bytes.startswith(b"%PDF-"):
            return None, "invalid_or_unreadable_pdf", digest
        # 仅在显式提供文本层时提取；复杂/扫描件交由人工复核，不编造日期
        decoded = pdf_bytes.decode("utf-8", errors="ignore")
        if "BT" in decoded and ("夏令营" in decoded or "推免" in decoded):
            return decoded, None, digest
        return None, "pdf_text_layer_unavailable", digest


class ManualSourceAdapter:
    """人工跟踪渠道：记录原文 URL、人工录入说明与逐字段证据。"""

    adapter_name = "manual_source"

    def build_document(
        self,
        *,
        url: str,
        title_raw: str,
        body_text: str,
        school: str,
        campus: str,
        unit: str,
        city: str,
        province: str,
        tier: str,
        published_at_raw: str | None = None,
    ) -> RawFetchedDocument:
        return RawFetchedDocument(
            url=url,
            title_raw=title_raw,
            body_text=body_text,
            mime_type="text/plain",
            published_at_raw=published_at_raw,
            school=school,
            campus=campus,
            unit=unit,
            city=city,
            province=province,
            tier=tier,
        )
