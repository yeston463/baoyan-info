"""受限/待补缺口高校的合规补采脚本。

安全与合规约束：
- 严格校验证书（verify=True），绝不关闭 TLS 校验。
- 遇到 403 / 412 / 验证码 / WAF 挑战立即跳过并如实保留错误码，绝不绕过或伪造指纹。
- 仅采用合法替代渠道：延长超时重试、尝试同校官方常见目录路径（jgsz/yxsz/xyjg/jxdw 等）
  与常见研究生院官方子域名（gs/yz/yjs/gra/graduate/yjsy/yzb）。
- 仅在发现更多真实二级学院/推免专栏时增量更新 public/data/ 快照，绝不覆盖已有更优结果。
"""

from __future__ import annotations

import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx

from app.discover_colleges import (
    DIR_LINK_RE,
    DIR_PATH_RE,
    TUIMIAN_LINK_RE,
    USER_AGENT,
    _infer_unit_type,
    _parse_links,
)
from app.expand_non211 import EXT_NOISE_RE, EXT_UNIT_NAME_RE, _clean_unit_name

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"
SEEDS_DIR = Path(__file__).resolve().parent.parent / "seeds"
TIMEOUT_SECONDS = 8.0
MAX_WORKERS = 20

ALT_DIR_PATHS = [
    "/jgsz.htm",
    "/yxsz.htm",
    "/xyjg.htm",
    "/jxdw.htm",
    "/yxsz/index.htm",
    "/jgsz/index.htm",
]
ALT_GRAD_SUBS = ["yz", "yzb", "yjs", "gs", "yjsy"]


def _stable_id(*parts: str) -> str:
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:32]


def _fetch_safe(client: httpx.Client, url: str) -> tuple[int | None, str | None, str | None, str]:
    try:
        r = client.get(url)
        if r.status_code >= 400:
            return r.status_code, str(r.url), None, f"http_{r.status_code}"
        raw = r.content
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            text = raw.decode("gb18030", errors="replace")
        return r.status_code, str(r.url), text, ""
    except httpx.TimeoutException:
        return None, None, None, "timeout"
    except httpx.ConnectError as exc:
        if "CERTIFICATE_VERIFY_FAILED" in str(exc):
            return None, None, None, "tls_verify_failed"
        return None, None, None, "connect_error"
    except httpx.HTTPError:
        return None, None, None, "http_error"


def _host_ok(href: str, root_domain: str, text: str) -> bool:
    p = urlparse(href)
    if p.scheme not in {"http", "https"}:
        return False
    host = (p.hostname or "").lower()
    if not host:
        return False
    if host == root_domain or host.endswith(f".{root_domain}"):
        return True
    if "医院" in text and (host.endswith(".cn") or host.endswith(".com")):
        return True
    return False


def _extract_from_html(
    final_url: str,
    html: str,
    root_domain: str,
    seen_names: set[str],
    seen_urls: set[str],
    seen_tm: set[str],
    units: list[dict[str, Any]],
    tm_cols: list[dict[str, Any]],
    dir_cands: list[str],
) -> None:
    links = _parse_links(final_url, html)
    # 某些 200 页面将院系链接放在 JSON/JS 字符串里，合规解析同一份公开响应中的 .edu.cn 院系项
    for text, href in links:
        if not _host_ok(href, root_domain, text):
            continue
        if (
            TUIMIAN_LINK_RE.search(text)
            and href not in seen_tm
            and len(tm_cols) < 6
            and not re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", urlparse(href).path)
        ):
            seen_tm.add(href)
            tm_cols.append({"label": _clean_unit_name(text), "url": href, "found_on": final_url})
        if (
            (DIR_LINK_RE.search(text) or bool(DIR_PATH_RE.search(urlparse(href).path)))
            and href not in dir_cands
            and href != final_url
        ):
            dir_cands.append(href)
        clean = _clean_unit_name(text)
        if (
            2 <= len(clean) <= 32
            and EXT_UNIT_NAME_RE.search(clean)
            and not EXT_NOISE_RE.search(clean)
            and not re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", urlparse(href).path)
            and not urlparse(href).path.lower().endswith((".pdf", ".doc", ".docx", ".xls"))
            and clean not in seen_names
            and href not in seen_urls
        ):
            seen_names.add(clean)
            seen_urls.add(href)
            units.append(
                {
                    "name": clean,
                    "url": href,
                    "found_on": final_url,
                    "unit_type": _infer_unit_type(clean),
                }
            )


def _recover_one(inst: dict[str, Any]) -> dict[str, Any]:
    sid = inst["id"]
    root_domain = inst.get("rootDomain") or ""
    errs = " ".join(inst.get("auditErrors") or [])
    old_cnt = inst.get("candidateCollegeCount") or 0
    if not root_domain:
        return {"id": sid, "skip": "no_domain", "units": [], "tm": [], "errors": []}
    # 严格跳过已确认 403/412 WAF 或 TLS 链损坏站点，绝不绕过限制
    if "412" in errs or "403" in errs or "tls_verify_failed" in errs:
        return {"id": sid, "skip": "waf_or_tls", "units": [], "tm": [], "errors": []}

    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9",
    }
    seen_names: set[str] = set()
    seen_urls: set[str] = set()
    seen_tm: set[str] = set()
    units: list[dict[str, Any]] = []
    tm_cols: list[dict[str, Any]] = []
    dir_cands: list[str] = []
    new_errors: list[str] = []
    portal_found: str | None = None

    with httpx.Client(
        timeout=TIMEOUT_SECONDS,
        follow_redirects=True,
        verify=True,
        headers=headers,
    ) as client:
        # 1. 重试主站（含 https/www、https/bare、http/www 合法回退，如遇 403/412/TLS 立刻停止）
        home_ok = False
        base_final = None
        for home_url in [
            f"https://www.{root_domain}/",
            f"https://{root_domain}/",
            f"http://www.{root_domain}/",
        ]:
            st, final_url, html, err = _fetch_safe(client, home_url)
            if err in {"http_403", "http_412", "tls_verify_failed"}:
                new_errors.append(f"{home_url}:{err}")
                return {
                    "id": sid,
                    "skip": "waf_or_tls_hit",
                    "units": [],
                    "tm": [],
                    "errors": new_errors,
                }
            if html and final_url:
                home_ok = True
                base_final = final_url
                _extract_from_html(
                    final_url, html, root_domain, seen_names, seen_urls, seen_tm,
                    units, tm_cols, dir_cands,
                )
                break
            if err:
                new_errors.append(f"{home_url}:{err}")

        # 2. 若主站可访问但目录链接未自动识别，探测官方常见目录路径
        if home_ok and base_final and len(units) < 8:
            origin = f"{urlparse(base_final).scheme}://{urlparse(base_final).hostname}"
            # 先试从首页发现的候选目录页（最多 3 个）
            dir_cands.sort(
                key=lambda u: (
                    0 if DIR_PATH_RE.search(urlparse(u).path) else 1,
                    len(urlparse(u).path),
                )
            )
            for du in dir_cands[:4]:
                st, f_final, f_html, err = _fetch_safe(client, du)
                if f_html and f_final:
                    _extract_from_html(
                        f_final, f_html, root_domain, seen_names, seen_urls, seen_tm,
                        units, tm_cols, [],
                    )
                if len(units) >= 12:
                    break
            # 再探测常见官方静态目录路径
            if len(units) < 8:
                for p in ALT_DIR_PATHS:
                    du = urljoin(origin, p)
                    st, f_final, f_html, err = _fetch_safe(client, du)
                    if err in {"http_403", "http_412"}:
                        break
                    if f_html and f_final:
                        _extract_from_html(
                            f_final, f_html, root_domain, seen_names, seen_urls, seen_tm,
                            units, tm_cols, [],
                        )
                    if len(units) >= 12:
                        break

        # 3. 尝试研究生院官方子域名（往往是独立静态站点，能直接拿到推免专栏与培养单位列表）
        if (home_ok or len(new_errors) < 2) and (len(units) < 8 or not tm_cols):
            for sub in ALT_GRAD_SUBS:
                gu = f"https://{sub}.{root_domain}/"
                st, f_final, f_html, err = _fetch_safe(client, gu)
                if err in {"http_403", "http_412", "tls_verify_failed"}:
                    continue
                if f_html and f_final:
                    if not portal_found:
                        portal_found = f_final
                    _extract_from_html(
                        f_final, f_html, root_domain, seen_names, seen_urls, seen_tm,
                        units, tm_cols, dir_cands,
                    )
                    if len(units) >= 8 and tm_cols:
                        break

    return {
        "id": sid,
        "name": inst["canonicalName"],
        "old_cnt": old_cnt,
        "portal_found": portal_found,
        "units": units,
        "tm": tm_cols,
        "errors": new_errors[:3],
    }


def main() -> None:
    cov_path = DATA_DIR / "coverage-index.json"
    flat_path = DATA_DIR / "directory-flat.json"
    schools_dir = DATA_DIR / "schools"
    cov = json.loads(cov_path.read_text(encoding="utf-8"))
    flat_obj = json.loads(flat_path.read_text(encoding="utf-8"))
    today = datetime.now(UTC).strftime("%Y-%m-%d")

    targets = [i for i in cov["data"] if (i.get("candidateCollegeCount") or 0) < 8]
    # 跳过已明确 WAF / TLS 的站点
    runnable = [
        i
        for i in targets
        if not any(
            k in " ".join(i.get("auditErrors") or [])
            for k in ["403", "412", "tls_verify_failed"]
        )
    ]
    print(f"Total gaps={len(targets)}, runnable (non-WAF/TLS)={len(runnable)}")

    results: list[dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        futs = [pool.submit(_recover_one, i) for i in runnable]
        done = 0
        improved = 0
        for fut in as_completed(futs):
            res = fut.result()
            results.append(res)
            done += 1
            if len(res.get("units", [])) > res.get("old_cnt", 0):
                improved += 1
            if done % 20 == 0 or done == len(runnable):
                print(f"Progress {done}/{len(runnable)} (improved={improved})")

    # 合并有实质增量（新增院系 > 原数量，或新增推免专栏）的结果
    updated_ids: set[str] = set()
    res_map = {r["id"]: r for r in results}
    new_flat_additions: list[dict[str, Any]] = []
    remove_flat_ids: set[str] = set()

    for inst in cov["data"]:
        sid = inst["id"]
        res = res_map.get(sid)
        if not res or res.get("skip"):
            continue
        new_units = res["units"]
        new_tm = res["tm"]
        old_cnt = inst.get("candidateCollegeCount") or 0
        old_tm = inst.get("tuimianCount") or 0
        if len(new_units) <= old_cnt and len(new_tm) <= old_tm:
            continue

        sp = schools_dir / f"{sid}.json"
        detail = json.loads(sp.read_text(encoding="utf-8"))
        data_blk = detail["data"]

        # 合并单位（按名称去重，保留已有记录）
        existing_colleges = data_blk.get("colleges") or []
        seen_names = {u["name"] for u in existing_colleges}
        seen_urls = {
            s["url"] for u in existing_colleges for s in (u.get("sources") or [])
        }
        added_colleges: list[dict[str, Any]] = []
        for u in new_units:
            if u["name"] in seen_names or u["url"] in seen_urls:
                continue
            seen_names.add(u["name"])
            seen_urls.add(u["url"])
            u_obj = {
                "id": _stable_id(sid, "unit", u["name"], u["url"]),
                "name": u["name"],
                "code": None,
                "unitType": u["unit_type"],
                "campusName": "校本部",
                "coverageStatus": "待核实",
                "assertionType": "pending",
                "admissionYear": "2028",
                "evidenceNote": (
                    f"官方替代路径/子域名补采候选单元（抓取于 {today}） | {u['found_on']}"
                ),
                "sources": [
                    {
                        "id": _stable_id(sid, "unit_src", u["name"], u["url"]),
                        "url": u["url"],
                        "sourceKind": "html_list",
                        "scopeNote": f"官方入口（来源页：{u['found_on']}）",
                        "checkPolicy": "manual",
                        "enabled": False,
                    }
                ],
            }
            existing_colleges.append(u_obj)
            added_colleges.append(u_obj)

        # 合并推免专栏（按 URL 去重）
        existing_tm = data_blk.get("tuimianColumns") or []
        seen_tm_urls = {t["url"] for t in existing_tm}
        added_tm: list[dict[str, Any]] = []
        for c in new_tm:
            if c["url"] in seen_tm_urls:
                continue
            seen_tm_urls.add(c["url"])
            t_obj = {
                "id": _stable_id(sid, "tuimian", c["url"]),
                "url": c["url"],
                "sourceKind": "html_list",
                "scopeNote": f"推免/夏令营候选栏目：{c['label']}（来源页：{c['found_on']}）",
                "checkPolicy": "manual",
                "enabled": False,
            }
            existing_tm.append(t_obj)
            added_tm.append(t_obj)

        if not added_colleges and not added_tm:
            continue

        if res.get("portal_found") and not inst.get("officialPortalUrl"):
            inst["officialPortalUrl"] = res["portal_found"]
        data_blk["colleges"] = existing_colleges
        data_blk["tuimianColumns"] = existing_tm
        data_blk["filteredCollegeCount"] = len(existing_colleges)
        inst["candidateCollegeCount"] = len(existing_colleges)
        inst["tuimianCount"] = len(existing_tm)
        inst["unitCount"] = len(existing_colleges) + len(data_blk.get("schoolPortals") or [])
        inst["sourceCount"] = inst["unitCount"] + len(existing_tm)
        inst["auditStatus"] = (
            "discovered"
            if len(existing_colleges) >= 8
            else ("partial" if len(existing_colleges) >= 1 else "manual_review")
        )
        if len(existing_colleges) >= 8:
            inst["auditErrors"] = []
        data_blk["institution"] = inst
        sp.write_text(
            json.dumps(detail, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        updated_ids.add(sid)

        display_name = inst.get("currentDisplayName") or inst["canonicalName"]
        for t in added_tm:
            label = (
                (t["scopeNote"] or "")
                .replace("推免/夏令营候选栏目：", "")
                .split("（来源页：")[0]
            )
            new_flat_additions.append(
                {
                    "unitId": t["id"],
                    "institutionId": sid,
                    "schoolName": display_name,
                    "aliases": inst.get("aliases") or [],
                    "moe211": bool(inst.get("moe211")),
                    "moe985": bool(inst.get("moe985")),
                    "doubleFirstClass": bool(inst.get("doubleFirstClass")),
                    "added2025": bool(inst.get("added2025")),
                    "province": inst["province"],
                    "city": inst["city"],
                    "campusName": "校本部",
                    "unitName": label,
                    "unitType": "tuimian_column",
                    "isTuimianColumn": True,
                    "url": t["url"],
                }
            )
        for u in added_colleges:
            new_flat_additions.append(
                {
                    "unitId": u["id"],
                    "institutionId": sid,
                    "schoolName": display_name,
                    "aliases": inst.get("aliases") or [],
                    "moe211": bool(inst.get("moe211")),
                    "moe985": bool(inst.get("moe985")),
                    "doubleFirstClass": bool(inst.get("doubleFirstClass")),
                    "added2025": bool(inst.get("added2025")),
                    "province": inst["province"],
                    "city": inst["city"],
                    "campusName": "校本部",
                    "unitName": u["name"],
                    "unitType": u["unitType"],
                    "isTuimianColumn": False,
                    "url": u["sources"][0]["url"] if u["sources"] else None,
                }
            )
        print(
            f"  RECOVERED {sid} {inst['canonicalName']}: "
            f"{old_cnt} -> {len(existing_colleges)} units, {old_tm} -> {len(existing_tm)} tm"
        )

    if updated_ids:
        existing_unit_ids = {r["unitId"] for r in flat_obj["data"]}
        merged_flat = [
            r for r in flat_obj["data"] if r["unitId"] not in remove_flat_ids
        ] + [r for r in new_flat_additions if r["unitId"] not in existing_unit_ids]
        flat_path.write_text(
            json.dumps(
                {"data": merged_flat, "total": len(merged_flat)},
                ensure_ascii=False,
                separators=(",", ":"),
            ),
            encoding="utf-8",
        )
        all_insts = cov["data"]
        cov["generatedAt"] = today
        cov["stats"]["totalUnits"] = sum(i.get("unitCount") or 0 for i in all_insts)
        cov["stats"]["totalCandidateColleges"] = sum(
            i.get("candidateCollegeCount") or 0 for i in all_insts
        )
        cov["stats"]["totalSources"] = sum(i.get("sourceCount") or 0 for i in all_insts)
        cov["stats"]["totalTuimianColumns"] = sum(
            i.get("tuimianCount") or 0 for i in all_insts
        )
        cov["stats"]["institutionsWithGe1Unit"] = sum(
            1 for i in all_insts if (i.get("candidateCollegeCount") or 0) >= 1
        )
        cov["stats"]["institutionsWithGe8Units"] = sum(
            1 for i in all_insts if (i.get("candidateCollegeCount") or 0) >= 8
        )
        cov["stats"]["institutionsWithTuimian"] = sum(
            1 for i in all_insts if (i.get("tuimianCount") or 0) >= 1
        )
        cov["stats"]["institutionsNeedingManualReview"] = sum(
            1 for i in all_insts if (i.get("candidateCollegeCount") or 0) < 8
        )
        cov_path.write_text(
            json.dumps(cov, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    print(
        f"\n=== RECOVERY SUMMARY === updated={len(updated_ids)} schools, "
        f"new_flat={len(new_flat_additions)}, "
        f"remaining_gaps={cov['stats']['institutionsNeedingManualReview']}"
    )
    print("Stats:", json.dumps(cov["stats"], ensure_ascii=False))


if __name__ == "__main__":
    main()
