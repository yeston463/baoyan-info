"""补齐 11 所 985 与 8 所 211 的官方推免/夏令营入口，以及重点待补直链高校的官方学院子域名。

所有候选 URL 均来自公开搜索结果（search_web），写入前执行严格域名归属校验、DNS 解析
与合规 HEAD/GET 校验（verify=True，绝不绕过 WAF/TLS，丢弃 NXDOMAIN 与 404/410）。
"""

from __future__ import annotations

import hashlib
import json
import socket
import ssl
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlparse

import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"
TIMEOUT = httpx.Timeout(5.0, connect=3.5)
SSL_CTX = ssl.create_default_context()

# (institution_id, label, url)
TUIMIAN_ENTRIES: list[tuple[str, str, str]] = [
    # 11 所缺少推免专栏的 985
    ("006", "研究生招生网（推免/夏令营）", "https://yzb.buaa.edu.cn/"),
    ("007", "推免生与夏令营预报名系统", "https://yz.bit.edu.cn/yzbm/logon"),
    ("032", "研究生招生信息网（推免工作）", "https://yz.neu.edu.cn/"),
    ("037", "研究生招生网（推免/夏令营）", "https://yzb.hit.edu.cn/"),
    ("037", "夏令营及推免报名系统", "https://hityzb.hit.edu.cn/"),
    ("062", "研究生招生网（推免/夏令营）", "https://www.grs.zju.edu.cn/yjszs/main.htm"),
    ("062", "推免生与夏令营服务系统", "https://yjsy.zju.edu.cn/grsinfo/zs/user/login"),
    ("062", "各招生院系联系方式汇总", "https://www.grs.zju.edu.cn/yjszs/28468/list.htm"),
    ("064", "研究生招生在线（推免专栏）", "https://yz.ustc.edu.cn/"),
    ("064", "优秀大学生夏令营官网", "https://xly.ustc.edu.cn/"),
    ("064", "推免及夏令营网报系统", "https://tqms.ustc.edu.cn/"),
    ("066", "厦门大学招生网（推免/夏令营）", "https://zs.xmu.edu.cn/"),
    ("066", "硕博与推免/夏令营报名系统", "https://ssyjsbm.xmu.edu.cn/"),
    ("073", "研究生院官网（推免通知）", "https://gs.whu.edu.cn/"),
    ("073", "研究生招生服务系统（夏令营/推免）", "https://yz.whu.edu.cn/"),
    ("083", "研究生招生信息网（推荐免试平台）", "https://yjszs.nudt.edu.cn/"),
    ("084", "研究生招生网（推免/夏令营）", "https://graduate.sysu.edu.cn/zsw/"),
    ("084", "研究生招生夏令营/预推免报名系统", "https://enroll.sysu.edu.cn/"),
    ("108", "研究生招生信息网（推荐免试）", "https://yz.lzu.edu.cn/"),
    ("108", "推免生预接收报名系统", "https://yjszs.lzu.edu.cn/lzuyjsytms/wlogin.html"),
    # 8 所缺少推免专栏的非 985 211（public_search_index）
    ("004", "研究生院招生专题网（推免/夏令营）", "https://gs.bjtu.edu.cn/cms/zszt/"),
    ("004", "推免预报名系统", "https://gsadmission.bjtu.edu.cn/recommend/signin/"),
    ("010", "研究生招生网（推免/夏令营）", "https://yzb.bupt.edu.cn/"),
    ("010", "推免生招生系统", "https://yzfs.bupt.edu.cn/MasterTm/Signin.aspx"),
    ("022", "研究生院官网（推免/夏令营）", "https://yjsy.cupl.edu.cn/"),
    ("022", "研究生招生平台（推免预报名）", "https://yzbm.cupl.edu.cn/logon"),
    ("026", "研究生院官网（推免/夏令营）", "https://gs.tmu.edu.cn/"),
    ("026", "研究生报考服务系统（推免预报名）", "https://yzbm.tmu.edu.cn/"),
    ("035", "研究生院官网（推免通知）", "https://grad.ybu.edu.cn/"),
    ("061", "研究生招生网（推荐免试）", "https://yjszs.njnu.edu.cn/"),
    ("061", "推免生预报名系统", "http://yz.njnu.edu.cn/login/sstm/login.jsp"),
    ("079", "研究生招生网（推免生工作）", "https://yz.zuel.edu.cn/"),
    ("112", "石河子大学官网（推免细则见各院系）", "https://www.shzu.edu.cn/"),
]

# (institution_id, unit_name, url) — 只放 search_web 返回的官方学院主页
COLLEGE_DIRECT_URLS: list[tuple[str, str, str]] = [
    # 062 浙江大学
    ("062", "计算机科学与技术学院", "https://www.cs.zju.edu.cn/"),
    ("062", "经济学院", "https://www.cec.zju.edu.cn/"),
    ("062", "光华法学院", "https://www.ghls.zju.edu.cn/"),
    ("062", "管理学院", "https://www.som.zju.edu.cn/"),
    ("062", "信息与电子工程学院", "https://www.isee.zju.edu.cn/"),
    ("062", "数学科学学院", "https://www.math.zju.edu.cn/"),
    ("062", "软件学院", "https://www.cst.zju.edu.cn/"),
    ("062", "控制科学与工程学院", "https://www.cse.zju.edu.cn/"),
    ("062", "电气工程学院", "https://ee.zju.edu.cn/"),
    ("062", "化学工程与生物工程学院", "https://che.zju.edu.cn/"),
    ("062", "机械工程学院", "https://me.zju.edu.cn/"),
    ("062", "生命科学学院", "https://www.cls.zju.edu.cn/"),
    ("062", "医学院", "https://cmm.zju.edu.cn/"),
    # 086 华南理工大学
    ("086", "计算机科学与工程学院", "https://www2.scut.edu.cn/cs/"),
    ("086", "软件学院", "https://www2.scut.edu.cn/software/"),
    ("086", "电子与信息学院", "https://www2.scut.edu.cn/ese/"),
    ("086", "经济与金融学院", "https://www2.scut.edu.cn/jjyjr/"),
    ("086", "自动化科学与工程学院", "https://www2.scut.edu.cn/automation/"),
    ("086", "机械与汽车工程学院", "https://www2.scut.edu.cn/me/"),
    ("086", "电力学院", "https://www2.scut.edu.cn/dlxy/"),
    ("086", "化学与化工学院", "https://www2.scut.edu.cn/ce/"),
    ("086", "材料科学与工程学院", "https://www2.scut.edu.cn/mat/"),
    ("086", "工商管理学院", "https://cnsba.scut.edu.cn/"),
    ("086", "法学院（知识产权学院）", "https://www2.scut.edu.cn/law/"),
    ("086", "未来技术学院", "https://www2.scut.edu.cn/future/"),
    # 108 兰州大学
    ("108", "信息科学与工程学院", "https://xxxy.lzu.edu.cn/"),
    ("108", "数学与统计学院", "https://math.lzu.edu.cn/"),
    ("108", "物理科学与技术学院", "https://phy.lzu.edu.cn/"),
    ("108", "化学化工学院", "https://chem.lzu.edu.cn/"),
    ("108", "生命科学学院", "https://lifesc.lzu.edu.cn/"),
    ("108", "管理学院", "https://ms.lzu.edu.cn/"),
    ("108", "经济学院", "https://jjxy.lzu.edu.cn/"),
    # 004 北京交通大学
    ("004", "计算机科学与技术学院", "https://cs.bjtu.edu.cn/"),
    ("004", "电子信息工程学院", "https://eie.bjtu.edu.cn/"),
    ("004", "经济管理学院", "https://sem.bjtu.edu.cn/"),
    ("004", "交通运输学院", "https://trans.bjtu.edu.cn/"),
    ("004", "电气工程学院", "https://ee.bjtu.edu.cn/"),
    ("004", "软件学院", "http://sse.bjtu.edu.cn/"),
    # 010 北京邮电大学
    ("010", "计算机学院（国家示范性软件学院）", "https://scs.bupt.edu.cn/"),
    ("010", "信息与通信工程学院", "https://sice.bupt.edu.cn/"),
    ("010", "电子工程学院", "https://see.bupt.edu.cn/"),
    ("010", "网络空间安全学院", "https://scss.bupt.edu.cn/"),
    ("010", "人工智能学院", "https://ai.bupt.edu.cn/"),
    # 022 中国政法大学
    ("022", "法学院", "https://law.cupl.edu.cn/"),
    ("022", "民商经济法学院", "https://ccel.cupl.edu.cn/"),
    ("022", "刑事司法学院", "https://xsfxy.cupl.edu.cn/"),
    ("022", "国际法学院", "https://gjfxy.cupl.edu.cn/"),
    ("022", "商学院", "https://bs.cupl.edu.cn/"),
    ("022", "比较法学研究院", "https://bjfxyjy.cupl.edu.cn/"),
    # 061 南京师范大学
    ("061", "教育科学学院", "https://jky.njnu.edu.cn/"),
    ("061", "心理学院", "http://xlxy.njnu.edu.cn/"),
    ("061", "文学院", "https://wxy.njnu.edu.cn/"),
    ("061", "数学科学学院", "http://math.njnu.edu.cn/"),
    ("061", "计算机与电子信息学院/人工智能学院", "http://ceai.njnu.edu.cn/"),
    ("061", "法学院", "http://law.njnu.edu.cn/"),
    # 079 中南财经政法大学
    ("079", "金融学院", "https://finance.zuel.edu.cn/"),
    ("079", "会计学院", "https://kjxy.zuel.edu.cn/"),
    ("079", "经济学院", "https://jjxy.zuel.edu.cn/"),
    ("079", "财政税务学院", "https://csxy.zuel.edu.cn/"),
    ("079", "法学院", "https://law.zuel.edu.cn/"),
    ("079", "工商管理学院", "https://gsxy.zuel.edu.cn/"),
    ("079", "信息工程学院", "https://xagx.zuel.edu.cn/"),
]


def _stable_id(*parts: str) -> str:
    return hashlib.sha1("|".join(parts).encode("utf-8")).hexdigest()[:32]


def _host_matches(url: str, root_domain: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    rd = root_domain.lower().lstrip(".")
    return host == rd or host.endswith("." + rd)


def _norm_name(s: str) -> str:
    for ch in ("（", "）", "(", ")", "/", "、", " "):
        s = s.replace(ch, "")
    return s.lower()


def _verify_url(url: str, root_domain: str) -> tuple[str | None, str]:
    if not _host_matches(url, root_domain):
        return None, "domain_mismatch"
    parsed = urlparse(url)
    host = parsed.hostname or ""
    try:
        socket.getaddrinfo(host, None)
    except OSError:
        return None, "nxdomain"

    candidates = [url]
    if url.startswith("http://"):
        candidates.insert(0, "https://" + url[len("http://"):])

    for cand in candidates:
        try:
            with httpx.Client(
                timeout=TIMEOUT,
                follow_redirects=True,
                verify=SSL_CTX,
                headers={"User-Agent": "BaoyanInfoEnrich/0.1"},
            ) as client:
                r = client.head(cand)
                if r.status_code == 405:
                    with client.stream("GET", cand) as rg:
                        code = rg.status_code
                        final_scheme = rg.url.scheme
                else:
                    code = r.status_code
                    final_scheme = r.url.scheme
            if code < 400:
                if cand.startswith("https://") and final_scheme != "https":
                    continue
                return cand, f"ok_{code}"
            if code in (403, 412):
                # 严格不绕过 WAF；仅保留 DNS 可解析且来自公开引用的真实官方地址
                return cand, f"waf_{code}"
            if code in (404, 410):
                return None, f"http_{code}"
            return cand, f"http_{code}_kept"
        except Exception as exc:
            if cand.startswith("https://") and url.startswith("http://"):
                continue
            return url, f"err_{type(exc).__name__}_dns_ok"
    return None, "unreachable"


def main() -> None:
    cov_path = DATA_DIR / "coverage-index.json"
    flat_path = DATA_DIR / "directory-flat.json"
    schools_dir = DATA_DIR / "schools"

    cov = json.loads(cov_path.read_text(encoding="utf-8"))
    flat = json.loads(flat_path.read_text(encoding="utf-8"))
    inst_by_id = {i["id"]: i for i in cov["data"]}

    # 并行核验全部候选 URL
    tasks: list[tuple[str, str, str, str]] = []
    for iid, label, url in TUIMIAN_ENTRIES:
        rd = inst_by_id[iid].get("rootDomain") or ""
        tasks.append(("tm", iid, label, url))
        _ = rd
    for iid, uname, url in COLLEGE_DIRECT_URLS:
        tasks.append(("col", iid, uname, url))

    def worker(item: tuple[str, str, str, str]) -> tuple[str, str, str, str | None, str]:
        kind, iid, name, url = item
        rd = inst_by_id[iid].get("rootDomain") or ""
        kept, reason = _verify_url(url, rd)
        return kind, iid, name, kept, reason

    with ThreadPoolExecutor(max_workers=20) as pool:
        results = list(pool.map(worker, tasks))

    tm_added = 0
    col_updated = 0
    col_added = 0
    skipped = []
    affected_schools: set[str] = set()

    # 按学校缓存并更新
    school_cache: dict[str, dict] = {}
    for kind, iid, name, kept_url, reason in results:
        if not kept_url:
            skipped.append((iid, name, reason))
            continue
        if iid not in school_cache:
            school_cache[iid] = json.loads(
                (schools_dir / f"{iid}.json").read_text(encoding="utf-8")
            )
        blk = school_cache[iid]["data"]
        if kind == "tm":
            tm_list = blk.setdefault("tuimianColumns", [])
            existing_urls = {x["url"].rstrip("/") for x in tm_list}
            if kept_url.rstrip("/") not in existing_urls:
                tm_list.append(
                    {
                        "id": _stable_id(iid, "tm", kept_url),
                        "url": kept_url,
                        "sourceKind": "tuimian_column",
                        "scopeNote": f"推免/夏令营官方入口：{name}（公开搜索核验：{reason}）",
                        "checkPolicy": "manual",
                        "enabled": False,
                    }
                )
                tm_added += 1
                affected_schools.add(iid)
        else:
            col_list = blk.setdefault("colleges", [])
            target = None
            nn = _norm_name(name)
            for u in col_list:
                un = _norm_name(u["name"])
                if un == nn or (len(nn) >= 3 and (nn in un or un in nn)):
                    target = u
                    break
            if target is not None:
                srcs = target.setdefault("sources", [])
                prev_url = srcs[0]["url"] if srcs else ""
                if prev_url.rstrip("/") != kept_url.rstrip("/"):
                    target["sources"] = [
                        {
                            "id": srcs[0]["id"] if srcs else _stable_id(iid, "src", name),
                            "url": kept_url,
                            "sourceKind": "public_search_direct",
                            "scopeNote": f"官方学院主页（公开搜索引用并校验：{reason}）",
                            "checkPolicy": "manual",
                            "enabled": False,
                        }
                    ]
                    target["evidenceNote"] = (
                        f"官方院系主页直链（公开搜索核验：{reason}；"
                        f"核对于 2026-12-29） | {kept_url}"
                    )
                    col_updated += 1
                    affected_schools.add(iid)
            else:
                col_list.append(
                    {
                        "id": _stable_id(iid, "col", name),
                        "name": name,
                        "code": None,
                        "unitType": "medical_school"
                        if "医学院" in name
                        else "institute"
                        if "研究院" in name
                        else "college",
                        "campusName": "校本部",
                        "coverageStatus": "待核实",
                        "assertionType": "pending",
                        "admissionYear": "2028",
                        "evidenceNote": (
                            f"官方院系主页直链（公开搜索核验：{reason}；核对于 2026-12-29） | "
                            f"{kept_url}"
                        ),
                        "sources": [
                            {
                                "id": _stable_id(iid, "src", name, kept_url),
                                "url": kept_url,
                                "sourceKind": "public_search_direct",
                                "scopeNote": f"官方学院主页（公开搜索引用并校验：{reason}）",
                                "checkPolicy": "manual",
                                "enabled": False,
                            }
                        ],
                    }
                )
                col_added += 1
                affected_schools.add(iid)

    # 回写受影响学校的 json 与 coverage-index.json 统计
    for iid in sorted(affected_schools):
        doc = school_cache[iid]
        blk = doc["data"]
        inst_blk = blk["institution"]
        inst_cov = inst_by_id[iid]
        tm_cnt = len(blk.get("tuimianColumns") or [])
        col_cnt = len(blk.get("colleges") or [])
        portal_cnt = len(blk.get("schoolPortals") or [])
        src_cnt = (
            tm_cnt
            + sum(len(u.get("sources") or []) for u in blk.get("schoolPortals") or [])
            + sum(len(u.get("sources") or []) for u in blk.get("colleges") or [])
        )
        for obj in (inst_blk, inst_cov):
            obj["tuimianCount"] = tm_cnt
            obj["candidateCollegeCount"] = col_cnt
            obj["unitCount"] = col_cnt + portal_cnt
            obj["sourceCount"] = src_cnt
        (schools_dir / f"{iid}.json").write_text(
            json.dumps(doc, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    # 从全部 schools/*.json 重建 directory-flat.json 以保持绝对一致
    new_rows: list[dict] = []
    for inst in cov["data"]:
        iid = inst["id"]
        doc = school_cache.get(iid)
        if doc is None:
            doc = json.loads((schools_dir / f"{iid}.json").read_text(encoding="utf-8"))
        blk = doc["data"]
        school_name = inst.get("currentDisplayName") or inst["canonicalName"]
        for tm in blk.get("tuimianColumns") or []:
            clean_label = (
                (tm.get("scopeNote") or "推免/夏令营专栏")
                .replace("推免/夏令营候选栏目：", "")
                .replace("推免/夏令营官方入口：", "")
                .split("（来源页：")[0]
                .split("（公开搜索核验：")[0]
            )
            new_rows.append(
                {
                    "unitId": tm["id"],
                    "institutionId": iid,
                    "schoolName": school_name,
                    "aliases": inst.get("aliases") or [],
                    "moe211": bool(inst.get("moe211")),
                    "moe985": bool(inst.get("moe985")),
                    "doubleFirstClass": bool(inst.get("doubleFirstClass")),
                    "added2025": bool(inst.get("added2025")),
                    "province": inst.get("province") or "",
                    "city": inst.get("city") or "",
                    "campusName": "校本部",
                    "unitName": clean_label,
                    "unitType": "tuimian_column",
                    "isTuimianColumn": True,
                    "url": tm.get("url"),
                }
            )
        for u in blk.get("colleges") or []:
            primary_url = (u.get("sources") or [{}])[0].get("url")
            new_rows.append(
                {
                    "unitId": u["id"],
                    "institutionId": iid,
                    "schoolName": school_name,
                    "aliases": inst.get("aliases") or [],
                    "moe211": bool(inst.get("moe211")),
                    "moe985": bool(inst.get("moe985")),
                    "doubleFirstClass": bool(inst.get("doubleFirstClass")),
                    "added2025": bool(inst.get("added2025")),
                    "province": inst.get("province") or "",
                    "city": inst.get("city") or "",
                    "campusName": u.get("campusName") or "校本部",
                    "unitName": u["name"],
                    "unitType": u.get("unitType") or "college",
                    "isTuimianColumn": False,
                    "url": primary_url,
                }
            )

    flat["data"] = new_rows
    flat_path.write_text(
        json.dumps(flat, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    stats = cov.setdefault("stats", {})
    stats["totalCandidateColleges"] = sum(
        i.get("candidateCollegeCount") or 0 for i in cov["data"]
    )
    stats["totalUnits"] = sum(i.get("unitCount") or 0 for i in cov["data"])
    stats["totalSources"] = sum(i.get("sourceCount") or 0 for i in cov["data"])
    stats["totalTuimianColumns"] = sum(i.get("tuimianCount") or 0 for i in cov["data"])
    cov_path.write_text(
        json.dumps(cov, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    print(
        f"DONE: tm_added={tm_added}, col_updated={col_updated}, col_added={col_added}, "
        f"affected_schools={len(affected_schools)}, flat_rows={len(new_rows)}, "
        f"total_tm={stats['totalTuimianColumns']}"
    )
    if skipped:
        print("SKIPPED (failed DNS/404/domain check):")
        for s in skipped:
            print(" ", s)


if __name__ == "__main__":
    main()
