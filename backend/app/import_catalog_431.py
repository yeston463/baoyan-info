"""幂等导入全部 431 所高校与院所静态快照（public/data/*.json）至 PostgreSQL / Neon 或 SQLite。

严格保留 public/data/schools/*.json 中原有的 institution.id、academic_unit.id 与
official_source.id，确保已收藏在用户浏览器 localStorage 里的关注 ID 100% 兼容。
"""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

from sqlalchemy import delete, func, select

from .db import configure_database, get_session_factory
from .models import AcademicUnit, Campus, CoverageAssertion, Institution, OfficialSource

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"
TUIMIAN_UNIT_NAME = "研究生院（推免专栏候选）"


def _stable_id(*parts: str) -> str:
    return hashlib.sha1("|".join(parts).encode("utf-8")).hexdigest()[:32]


def _url_hash(url: str) -> str:
    return hashlib.sha256(url.strip().encode("utf-8")).hexdigest()


def _upsert_batch(
    session,
    model,
    rows: list[dict],
    conflict_cols: list[str],
    update_cols: list[str],
    chunk_size: int = 500,
) -> None:
    if not rows:
        return
    dialect = session.bind.dialect.name
    if dialect == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        for i in range(0, len(rows), chunk_size):
            batch = rows[i : i + chunk_size]
            stmt = pg_insert(model).values(batch)
            stmt = stmt.on_conflict_do_update(
                index_elements=conflict_cols,
                set_={c: stmt.excluded[c] for c in update_cols},
            )
            session.execute(stmt)
    else:
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert

        for i in range(0, len(rows), chunk_size):
            batch = rows[i : i + chunk_size]
            stmt = sqlite_insert(model).values(batch)
            stmt = stmt.on_conflict_do_update(
                index_elements=conflict_cols,
                set_={c: stmt.excluded[c] for c in update_cols},
            )
            session.execute(stmt)


def import_all(database_url: str | None = None, reset_catalog: bool = False) -> dict[str, int]:
    url = database_url or os.getenv("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is required")
    configure_database(url)

    cov = json.loads((DATA_DIR / "coverage-index.json").read_text(encoding="utf-8"))
    schools_dir = DATA_DIR / "schools"

    inst_rows: list[dict] = []
    campus_rows: dict[tuple[str, str], dict] = {}
    unit_rows: dict[str, dict] = {}
    source_rows: dict[str, dict] = {}
    assertion_rows: list[dict] = []

    for inst in cov["data"]:
        iid = inst["id"]
        doc = json.loads((schools_dir / f"{iid}.json").read_text(encoding="utf-8"))
        blk = doc["data"]
        meta = blk["institution"]
        province = meta.get("province") or inst.get("province") or ""
        city = meta.get("city") or inst.get("city") or ""

        inst_rows.append(
            {
                "id": iid,
                "canonical_name": meta.get("canonicalName") or inst["canonicalName"],
                "current_display_name": meta.get("currentDisplayName")
                or inst.get("currentDisplayName"),
                "aliases_json": meta.get("aliases") or inst.get("aliases") or [],
                "province": province,
                "city": city,
                "moe_211": bool(meta.get("moe211", inst.get("moe211", False))),
                "moe_985": bool(meta.get("moe985", inst.get("moe985", False))),
                "double_first_class": bool(
                    meta.get("doubleFirstClass", inst.get("doubleFirstClass", False))
                ),
                "tuimian_eligible": bool(
                    meta.get("tuimianEligible", inst.get("tuimianEligible", True))
                ),
                "tuimian_receiver_only": bool(
                    meta.get("tuimianReceiverOnly", inst.get("tuimianReceiverOnly", False))
                ),
                "added_2025": bool(meta.get("added2025", inst.get("added2025", False))),
                "expansion_group": meta.get("expansionGroup") or inst.get("expansionGroup"),
                "data_source_mode": meta.get("dataSourceMode") or inst.get("dataSourceMode"),
                "root_domain": meta.get("rootDomain") or inst.get("rootDomain"),
                "audit_errors_json": meta.get("auditErrors") or inst.get("auditErrors") or [],
                "needs_multi_campus_check": bool(
                    meta.get(
                        "needsMultiCampusCheck", inst.get("needsMultiCampusCheck", False)
                    )
                ),
                "rename_note": meta.get("renameNote") or inst.get("renameNote"),
                "coverage_status": meta.get("coverageStatus")
                or inst.get("coverageStatus")
                or "待核实",
                "status": "active",
                "official_portal_url": meta.get("officialPortalUrl")
                or inst.get("officialPortalUrl"),
            }
        )

        def ensure_campus(
            cname: str,
            cnote: str = "",
            ccity: str = city,
            _iid: str = iid,
            _city: str = city,
            _province: str = province,
        ) -> str:
            key = (_iid, cname or "校本部")
            if key not in campus_rows:
                campus_rows[key] = {
                    "id": _stable_id("campus", _iid, key[1]),
                    "institution_id": _iid,
                    "name": key[1],
                    "city": ccity or _city,
                    "province": _province,
                    "admission_unit_code": None,
                    "scope_note": cnote or None,
                }
            return campus_rows[key]["id"]

        for cn in meta.get("campusNotes") or [{"name": "校本部", "city": city, "note": ""}]:
            ensure_campus(cn.get("name") or "校本部", cn.get("note") or "", cn.get("city") or city)

        default_campus_id = ensure_campus("校本部")

        # 推免/夏令营专栏挂在一个统一的虚拟学术单元下，方便 API 精确聚合
        tm_list = blk.get("tuimianColumns") or []
        if tm_list:
            tm_unit_id = _stable_id("tuimian-unit", iid)
            unit_rows[tm_unit_id] = {
                "id": tm_unit_id,
                "campus_id": default_campus_id,
                "parent_id": None,
                "unit_type": "graduate_school",
                "name": TUIMIAN_UNIT_NAME,
                "code": None,
                "coverage_status": "待核实",
            }
            seen_tm_hashes: set[str] = set()
            for tm in tm_list:
                turl = (tm.get("url") or "").strip()
                if not turl:
                    continue
                uh = _url_hash(turl)
                if uh in seen_tm_hashes:
                    continue
                seen_tm_hashes.add(uh)
                source_rows[tm["id"]] = {
                    "id": tm["id"],
                    "academic_unit_id": tm_unit_id,
                    "url": turl,
                    "url_hash": uh,
                    "source_kind": tm.get("sourceKind") or "tuimian_column",
                    "scope_note": tm.get("scopeNote"),
                    "check_policy": tm.get("checkPolicy") or "manual",
                    "enabled": bool(tm.get("enabled", False)),
                }

        for group_key in ("schoolPortals", "colleges"):
            for u in blk.get(group_key) or []:
                cid = ensure_campus(u.get("campusName") or "校本部")
                uid = u["id"]
                unit_rows[uid] = {
                    "id": uid,
                    "campus_id": cid,
                    "parent_id": None,
                    "unit_type": u.get("unitType") or "college",
                    "name": u["name"],
                    "code": u.get("code"),
                    "coverage_status": u.get("coverageStatus") or "待核实",
                }
                if u.get("evidenceNote"):
                    assertion_rows.append(
                        {
                            "id": _stable_id("assert", uid, u.get("admissionYear") or "2028"),
                            "academic_unit_id": uid,
                            "admission_year": u.get("admissionYear") or "2028",
                            "assertion_type": u.get("assertionType") or "pending",
                            "note": u.get("evidenceNote"),
                        }
                    )
                seen_unit_hashes: set[str] = set()
                for s in u.get("sources") or []:
                    surl = (s.get("url") or "").strip()
                    if not surl:
                        continue
                    uh = _url_hash(surl)
                    if uh in seen_unit_hashes:
                        continue
                    seen_unit_hashes.add(uh)
                    source_rows[s["id"]] = {
                        "id": s["id"],
                        "academic_unit_id": uid,
                        "url": surl,
                        "url_hash": uh,
                        "source_kind": s.get("sourceKind") or "html_list",
                        "scope_note": s.get("scopeNote"),
                        "check_policy": s.get("checkPolicy") or "manual",
                        "enabled": bool(s.get("enabled", False)),
                    }

    with get_session_factory()() as session:
        if reset_catalog:
            # 清理旧的目录表（CASCADE 会级联清 campus/unit/source/assertion）
            session.execute(delete(CoverageAssertion))
            session.execute(delete(OfficialSource))
            session.execute(delete(AcademicUnit))
            session.execute(delete(Campus))
            session.execute(delete(Institution))
            session.flush()

        _upsert_batch(
            session,
            Institution,
            inst_rows,
            ["id"],
            [
                "canonical_name",
                "current_display_name",
                "aliases_json",
                "province",
                "city",
                "moe_211",
                "moe_985",
                "double_first_class",
                "tuimian_eligible",
                "tuimian_receiver_only",
                "added_2025",
                "expansion_group",
                "data_source_mode",
                "root_domain",
                "audit_errors_json",
                "needs_multi_campus_check",
                "rename_note",
                "coverage_status",
                "status",
                "official_portal_url",
            ],
        )
        _upsert_batch(
            session,
            Campus,
            list(campus_rows.values()),
            ["id"],
            ["institution_id", "name", "city", "province", "scope_note"],
        )
        _upsert_batch(
            session,
            AcademicUnit,
            list(unit_rows.values()),
            ["id"],
            ["campus_id", "unit_type", "name", "code", "coverage_status"],
        )
        _upsert_batch(
            session,
            OfficialSource,
            list(source_rows.values()),
            ["id"],
            [
                "academic_unit_id",
                "url",
                "url_hash",
                "source_kind",
                "scope_note",
                "check_policy",
                "enabled",
            ],
        )
        _upsert_batch(
            session,
            CoverageAssertion,
            assertion_rows,
            ["id"],
            ["academic_unit_id", "admission_year", "assertion_type", "note"],
        )
        session.commit()

        counts = {
            "institutions": int(session.scalar(select(func.count()).select_from(Institution)) or 0),
            "campuses": int(session.scalar(select(func.count()).select_from(Campus)) or 0),
            "units": int(session.scalar(select(func.count()).select_from(AcademicUnit)) or 0),
            "sources": int(session.scalar(select(func.count()).select_from(OfficialSource)) or 0),
            "assertions": int(
                session.scalar(select(func.count()).select_from(CoverageAssertion)) or 0
            ),
            "tuimian_sources": int(
                session.scalar(
                    select(func.count())
                    .select_from(OfficialSource)
                    .join(AcademicUnit, AcademicUnit.id == OfficialSource.academic_unit_id)
                    .where(AcademicUnit.name == TUIMIAN_UNIT_NAME)
                )
                or 0
            ),
        }
    return counts


def main() -> None:
    counts = import_all(reset_catalog=os.getenv("RESET_CATALOG") == "1")
    print("DONE:", json.dumps(counts, ensure_ascii=False))


if __name__ == "__main__":
    main()
