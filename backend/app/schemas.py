from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

UserProgress = Literal["准备中", "已提交", "待考核", "已考核", "已结束", "已放弃"]
UserResult = Literal["未出结果", "入营", "优秀营员", "通过", "候补", "拟录取", "未通过", "其他"]


class RequestCodeIn(BaseModel):
    email: str = Field(min_length=5, max_length=254)


class VerifyCodeIn(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


class SavedItemIn(BaseModel):
    batch_id: str = Field(min_length=1, max_length=160)


class ApplicationCreateIn(BaseModel):
    batch_id: str = Field(min_length=1, max_length=160)


class ApplicationPatchIn(BaseModel):
    progress: UserProgress | None = None
    result: UserResult | None = None
    note: str | None = Field(default=None, max_length=2000)
    remind_enabled: bool | None = None


class PreferencePatchIn(BaseModel):
    email_enabled: bool | None = None
    days_before: list[int] | None = None


class BugReportIn(BaseModel):
    opportunity_id: str = Field(min_length=1, max_length=128)
    batch_id: str | None = Field(default=None, max_length=160)
    reason: str = Field(min_length=2, max_length=128)
    detail: str = Field(default="", max_length=2000)


class ReviewResolveIn(BaseModel):
    decision: Literal["approve", "reject", "merge"]
    reason: str = Field(min_length=2, max_length=500)


class OfficialSourceIn(BaseModel):
    academic_unit_id: str = Field(min_length=1, max_length=64)
    url: str = Field(min_length=8, max_length=1024)
    source_kind: Literal["html_list", "pdf_attachment", "js_rendered", "manual"] = "html_list"
    scope_note: str | None = Field(default=None, max_length=500)
    check_policy: str = Field(default="manual", max_length=64)

