"""生成压缩搜索索引 public/data/directory-compact.json 并同步 coverage-index.json 真实统计。"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"


def _strip_www(host: str) -> str:
    h = host.strip().lower()
    return h[4:] if h.startswith("www.") else h


def _is_root_portal(url: str | None, root_domain: str | None) -> bool:
    if not url:
        return True
    parsed = urlparse(url)
    path = (parsed.path or "").rstrip("/")
    if path not in ("", "/index.html", "/index.htm", "/index.jsp", "/default.htm"):
        return False
    if parsed.query:
        return False
    if not root_domain:
        return path == ""
    return _strip_www(parsed.hostname or "") == _strip_www(root_domain)


def main() -> None:
    cov_path = DATA_DIR / "coverage-index.json"
    flat_path = DATA_DIR / "directory-flat.json"
    compact_path = DATA_DIR / "directory-compact.json"

    cov = json.loads(cov_path.read_text(encoding="utf-8"))
    flat = json.loads(flat_path.read_text(encoding="utf-8"))

    institutions = cov["data"]
    inst_by_id = {inst["id"]: inst for inst in institutions}

    schools: list[list[object]] = []
    school_idx_map: dict[str, int] = {}
    for idx, inst in enumerate(institutions):
        iid = inst["id"]
        school_idx_map[iid] = idx
        flags = 0
        if inst.get("moe211"):
            flags |= 1
        if inst.get("moe985"):
            flags |= 2
        if inst.get("doubleFirstClass"):
            flags |= 4
        if inst.get("added2025"):
            flags |= 8
        if inst.get("needsMultiCampusCheck"):
            flags |= 16
        if inst.get("tuimianReceiverOnly"):
            flags |= 32
        mode_flag = 1 if inst.get("dataSourceMode") == "public_search_index" else 0
        schools.append(
            [
                iid,
                inst.get("currentDisplayName") or inst["canonicalName"],
                inst.get("aliases") or [],
                flags,
                inst.get("province") or "",
                inst.get("city") or "",
                mode_flag,
            ]
        )

    unit_types: list[str] = []
    unit_type_map: dict[str, int] = {}
    rows: list[list[object]] = []
    https_count = 0
    http_count = 0
    root_only_count = 0

    for row in flat["data"]:
        iid = row["institutionId"]
        si = school_idx_map.get(iid)
        if si is None:
            continue
        ut = row.get("unitType") or "college"
        if ut not in unit_type_map:
            unit_type_map[ut] = len(unit_types)
            unit_types.append(ut)
        url = row.get("url")
        if url:
            if url.startswith("https://"):
                https_count += 1
            elif url.startswith("http://"):
                http_count += 1
        root_domain = (inst_by_id.get(iid) or {}).get("rootDomain")
        is_root = 1 if _is_root_portal(url, root_domain) else 0
        if is_root:
            root_only_count += 1
        rows.append(
            [
                row["unitId"],
                si,
                row.get("campusName") or "校本部",
                row["unitName"],
                unit_type_map[ut],
                1 if row.get("isTuimianColumn") else 0,
                url,
                is_root,
            ]
        )

    compact_payload = {
        "version": 1,
        "generatedAt": datetime.now(UTC).isoformat(),
        "unitTypes": unit_types,
        "schools": schools,
        "rows": rows,
    }
    compact_text = json.dumps(compact_payload, ensure_ascii=False, separators=(",", ":"))
    compact_path.write_text(compact_text, encoding="utf-8")

    search_index_only = sum(
        1 for inst in institutions if inst.get("dataSourceMode") == "public_search_index"
    )
    without_tuimian = sum(1 for inst in institutions if (inst.get("tuimianCount") or 0) == 0)
    with_tuimian = sum(1 for inst in institutions if (inst.get("tuimianCount") or 0) > 0)
    small_under_8 = sum(
        1 for inst in institutions if (inst.get("candidateCollegeCount") or 0) < 8
    )

    stats = cov.setdefault("stats", {})
    stats["institutionsWithTuimian"] = with_tuimian
    stats["institutionsWithoutTuimian"] = without_tuimian
    stats["institutionsSearchIndexOnly"] = search_index_only
    stats["institutionsWithDirectColleges"] = len(institutions) - search_index_only
    stats["institutionsNeedingManualReview"] = small_under_8
    stats["httpsUrlCount"] = https_count
    stats["httpUrlCount"] = http_count
    cov_path.write_text(
        json.dumps(cov, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    flat_size = flat_path.stat().st_size
    compact_size = compact_path.stat().st_size
    ratio = (1 - compact_size / flat_size) * 100 if flat_size else 0.0
    print(
        f"compact={compact_size:,} B vs flat={flat_size:,} B ({ratio:.1f}% smaller) | "
        f"schools={len(schools)}, rows={len(rows)}, root_only={root_only_count}, "
        f"https={https_count}, http={http_count}, "
        f"search_index_only={search_index_only}, no_tuimian={without_tuimian}, "
        f"with_tuimian={with_tuimian}, small_under_8={small_under_8}"
    )


if __name__ == "__main__":
    main()
