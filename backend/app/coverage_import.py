from __future__ import annotations

import argparse
import json
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from sqlalchemy.orm import Session

from .db import get_session_factory
from .models import (
    AcademicUnit,
    AuditLog,
    Campus,
    CoverageAssertion,
    Institution,
    OfficialSource,
)
from .security import hmac_sha256

ALLOWED_ASSERTION_TYPES = {"independent", "unified", "both", "not_applicable", "pending"}
ALLOWED_SOURCE_KINDS = {"html_list", "pdf_attachment", "js_rendered", "manual"}


@dataclass
class ImportValidationResult:
    errors: list[str] = field(default_factory=list)
    campuses_created: int = 0
    units_created: int = 0
    assertions_created: int = 0
    sources_created: int = 0
    dry_run: bool = False

    @property
    def ok(self) -> bool:
        return len(self.errors) == 0


def _is_valid_http_url(url: str) -> bool:
    parsed = urlparse(url.strip())
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def import_coverage_payload(
    session: Session,
    payload: dict[str, Any],
    *,
    reviewer_id: str | None = None,
    dry_run: bool = False,
    request_id: str | None = None,
) -> ImportValidationResult:
    """校验并幂等导入年度招生单元清册与来源台账（docs/coverage.md §3.2）。

    强约束：
    - institution_id 必须存在于 112 基线表中；
    - unified / not_applicable 必须提供 evidence_note 或 evidence_url（禁止无依据排除）；
    - 新导入的 OfficialSource 一律 enabled=False，须经回放与连续成功检查后才可启用。
    """
    result = ImportValidationResult(dry_run=dry_run)
    admission_year = str(payload.get("admission_year") or "").strip()
    if len(admission_year) != 4 or not admission_year.isdigit():
        result.errors.append("admission_year 必须为 4 位数字年份。")
        return result

    raw_units = payload.get("units") or []
    raw_sources = payload.get("sources") or []
    if not isinstance(raw_units, list) or not isinstance(raw_sources, list):
        result.errors.append("units 和 sources 必须为数组。")
        return result

    # 第一遍：纯校验（有任何错误直接拒绝写入，保证批次原子性）
    for idx, unit in enumerate(raw_units):
        prefix = f"units[{idx}]"
        inst_id = str(unit.get("institution_id") or "").strip()
        if not inst_id or session.get(Institution, inst_id) is None:
            result.errors.append(f"{prefix}: 未知的基线学校编号 '{inst_id}'。")
        campus_name = str(unit.get("campus_name") or "").strip()
        unit_name = str(unit.get("unit_name") or "").strip()
        if not campus_name or not unit_name:
            result.errors.append(f"{prefix}: campus_name 和 unit_name 不能为空。")

        assertion_type = str(unit.get("assertion_type") or "pending").strip()
        if assertion_type not in ALLOWED_ASSERTION_TYPES:
            result.errors.append(f"{prefix}: 无效的 assertion_type '{assertion_type}'。")
        if assertion_type in {"unified", "not_applicable"}:
            ev_note = str(unit.get("evidence_note") or "").strip()
            ev_url = str(unit.get("evidence_url") or "").strip()
            if not ev_note and not ev_url:
                result.errors.append(
                    f"{prefix}: assertion_type='{assertion_type}' 必须提供官方依据说明或 URL。"
                )
            elif ev_url and not _is_valid_http_url(ev_url):
                result.errors.append(f"{prefix}: evidence_url 不是合法的 http/https 地址。")

    for idx, src in enumerate(raw_sources):
        prefix = f"sources[{idx}]"
        inst_id = str(src.get("institution_id") or "").strip()
        if not inst_id or session.get(Institution, inst_id) is None:
            result.errors.append(f"{prefix}: 未知的基线学校编号 '{inst_id}'。")
        if not str(src.get("campus_name") or "").strip() or not str(
            src.get("unit_name") or ""
        ).strip():
            result.errors.append(f"{prefix}: campus_name 和 unit_name 不能为空。")
        url = str(src.get("url") or "").strip()
        if not _is_valid_http_url(url):
            result.errors.append(f"{prefix}: url 不是合法的 http/https 地址。")
        kind = str(src.get("source_kind") or "html_list").strip()
        if kind not in ALLOWED_SOURCE_KINDS:
            result.errors.append(f"{prefix}: 无效的 source_kind '{kind}'。")

    if not result.ok or dry_run:
        return result

    # 第二遍：幂等落库
    now = datetime.now(UTC)

    def _get_or_create_campus(inst_id: str, campus_name: str, city: str) -> Campus:
        campus = (
            session.query(Campus)
            .filter(Campus.institution_id == inst_id, Campus.name == campus_name)
            .first()
        )
        if campus is None:
            inst = session.get(Institution, inst_id)
            campus = Campus(
                institution_id=inst_id,
                name=campus_name,
                city=city or (inst.city if inst else "待核实"),
                province=inst.province if inst else "待核实",
            )
            session.add(campus)
            session.flush()
            result.campuses_created += 1
        return campus

    def _get_or_create_unit(
        campus: Campus, unit_name: str, unit_type: str = "college", code: str | None = None
    ) -> AcademicUnit:
        unit = (
            session.query(AcademicUnit)
            .filter(AcademicUnit.campus_id == campus.id, AcademicUnit.name == unit_name)
            .first()
        )
        if unit is None:
            unit = AcademicUnit(
                campus_id=campus.id,
                unit_type=unit_type,
                name=unit_name,
                code=code,
                coverage_status="待核实",
            )
            session.add(unit)
            session.flush()
            result.units_created += 1
        return unit

    for item in raw_units:
        campus = _get_or_create_campus(
            str(item["institution_id"]).strip(),
            str(item["campus_name"]).strip(),
            str(item.get("city") or "").strip(),
        )
        unit = _get_or_create_unit(
            campus,
            str(item["unit_name"]).strip(),
            str(item.get("unit_type") or "college").strip(),
            str(item.get("unit_code") or "").strip() or None,
        )
        assertion_type = str(item.get("assertion_type") or "pending").strip()
        existing_assertion = (
            session.query(CoverageAssertion)
            .filter(
                CoverageAssertion.academic_unit_id == unit.id,
                CoverageAssertion.admission_year == admission_year,
                CoverageAssertion.assertion_type == assertion_type,
            )
            .first()
        )
        if existing_assertion is None:
            note_parts = [
                str(item.get("evidence_note") or "").strip(),
                str(item.get("evidence_url") or "").strip(),
            ]
            session.add(
                CoverageAssertion(
                    academic_unit_id=unit.id,
                    admission_year=admission_year,
                    assertion_type=assertion_type,
                    reviewer_id=reviewer_id,
                    reviewed_at=now if assertion_type != "pending" else None,
                    note=" | ".join(p for p in note_parts if p) or None,
                )
            )
            result.assertions_created += 1

    for src in raw_sources:
        campus = _get_or_create_campus(
            str(src["institution_id"]).strip(),
            str(src["campus_name"]).strip(),
            str(src.get("city") or "").strip(),
        )
        unit = _get_or_create_unit(campus, str(src["unit_name"]).strip())
        normalized_url = str(src["url"]).strip().rstrip("/")
        url_hash = hmac_sha256("source-url", normalized_url, purpose="url")
        existing_src = (
            session.query(OfficialSource).filter(OfficialSource.url_hash == url_hash).first()
        )
        if existing_src is None:
            session.add(
                OfficialSource(
                    academic_unit_id=unit.id,
                    url=normalized_url,
                    url_hash=url_hash,
                    source_kind=str(src.get("source_kind") or "html_list").strip(),
                    scope_note=str(src.get("scope_note") or "").strip() or None,
                    check_policy=str(src.get("check_policy") or "manual").strip(),
                    enabled=False,  # 核验完成前强制保持禁用
                )
            )
            result.sources_created += 1

    session.add(
        AuditLog(
            actor_type="operator" if reviewer_id else "system",
            actor_id=reviewer_id or "coverage_import_cli",
            action="coverage.import",
            entity_type="coverage_ledger",
            entity_id=admission_year,
            after_json={
                "campuses_created": result.campuses_created,
                "units_created": result.units_created,
                "assertions_created": result.assertions_created,
                "sources_created": result.sources_created,
            },
            request_id=request_id,
        )
    )
    session.commit()
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="校验并幂等导入年度招生单元清册与来源台账")
    parser.add_argument("file", type=Path, help="导入 JSON 文件路径")
    parser.add_argument("--dry-run", action="store_true", help="仅校验格式与依据，不写入数据库")
    args = parser.parse_args()

    payload = json.loads(args.file.read_text(encoding="utf-8"))
    with get_session_factory()() as session:
        res = import_coverage_payload(session, payload, dry_run=args.dry_run)
        print(
            json.dumps(
                {
                    "ok": res.ok,
                    "dryRun": res.dry_run,
                    "errors": res.errors,
                    "campusesCreated": res.campuses_created,
                    "unitsCreated": res.units_created,
                    "assertionsCreated": res.assertions_created,
                    "sourcesCreated": res.sources_created,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        if not res.ok:
            raise SystemExit(1)


if __name__ == "__main__":
    main()
