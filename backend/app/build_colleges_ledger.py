"""清洗 discovered_colleges_112.json 并生成 coverage_import.py 兼容的 Batch 7 候选台账。

原则：
- 严格保留来源页 found_on、抓取时间与“pending / enabled=false”状态；
- 清除装饰符号、新闻标题、行政/教辅/培训/中小学/孔子学院等非推免招生单元；
- 跳过 CAS/SSO 登录页与 Batches 1-6 已登记的重复 URL；
- 不虚构任何 URL 或院系名称；缺失/受阻学校交由审计文档如实列明。
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

SEEDS_DIR = Path(__file__).resolve().parent.parent / "seeds"

DATE_PREFIX_RE = re.compile(
    r"^(?:\[\d{4}-\d{2}-\d{2}\]\s*|\d{1,2}\s*/\s*\d{4}-\d{2}\s*|\d{6}-\d{2}\s*|\d{4}-\d{2}-\d{2}\s*)"
)
CODE_PREFIX_RE = re.compile(r"^(\d{3})\s*(?=[\u4e00-\u9fff])")
EDGE_TRIM_RE = re.compile(r"^[\s>•·▪■◆●*、/\\|()（）:：\-—>»«]+|[\s>•·▪■◆●*、/\\|:：\-—>»«]+$")

EXACT_NOISE_NAMES = {
    "学院设置",
    "教学院部",
    "教学单位",
    "教学科研单位",
    "教学科研机构",
    "院系设置",
    "院部设置",
    "机构设置",
    "组织机构",
    "二级学院",
    "院系",
    "学部",
    "学院纵览",
    "学院部门",
    "附属医院",
    "直属单位",
    "研究所/实验室",
    "独立学院",
    "专业学院",
    "研究生院",
    "研究生部",
    "院士",
    "中国科学院院士",
    "中国工程院院士",
    "两院院士",
    "书院党委",
    "图书中心",
    "校医院",
    "学校医院",
    "临床医学院",
    "基础与实验教学部",
    "校地合作研究院",
    "基础工业训练中心",
    "留学生中心",
    "研究所",
    "研究中心",
    "实验中心",
    "中心",
    "学院",
    "研究院",
    "系",
}

NOISE_SUBSTR_RE = re.compile(
    r"(战略合作|调研|党课|亮相|召开|举行|举办|获奖|荣获|新进展|喜报|会议|论坛|讲座|报告|"
    r"通知|公告|活动|签约|访问|考察|开幕|闭幕|成立大会|启动|学习|贯彻|座谈|交流|揭牌|"
    r"一行|来校|赴|开展|印发|公示|聘任|招聘|招标|采购|新闻|动态|合唱团|"
    r"202[0-9]|《|》|“|”|\"|！|，|；|。|："
    r"|分析测试|教师发展|教师教学发展|教育发展中心|思想政治教育中心|人才培训|培训学院|"
    r"干部培训|园长培训|继续教育|网络教育|成人教育|职业技术|高职|孔子学院|"
    r"基础教育管理|体育场馆|社会保险|书院建设|教学运行保障|大数据和网络|网络管理中心|"
    r"信息中心|网络中心|计算中心|实验教学示范|技术转移|国内合作|资产|后勤|保卫|财务|"
    r"审计|纪检|巡察|工会|团委|党校|机关|校友|基金|学报|期刊|杂志|出版社|博物馆|"
    r"档案馆|图书馆|门诊|幼儿园|附中|附小|附属中学|附属小学|实验小学|附属实验学校|"
    r"附属学校|国际中文|来华留学|海外教育|留学生|非学历|老年大学|社区学院|创新创业中心|"
    r"学生工作|就业指导|心理健康|武装部|离退休|统战|宣传部|组织部|院士|教学质量|"
    r"本科生院|招生办公室|学位办|培养办|管理处|服务中心|保障中心|监控中心|测试中心|"
    r"评价中心|监督中心|监测中心|认证中心|现代教育技术|电教中心|超算中心|微纳加工中心|"
    r"公共实验|设备与实验室|国有资产|产业发展|科技园|大学科技园|附属医院管理)"
)

NEWS_URL_RE = re.compile(
    r"(?:/news/|/xw/|/ttxw/|/tzgg/|/mtjj/|/xshd/|/suda_news/|/xwgl/|/bzyr/|/yw/|/xxyw/|"
    r"/xyxw/|/kydt/|/jxky/\d)",
    re.IGNORECASE,
)
AUTH_URL_RE = re.compile(r"(cas_login|sso\.|/login|authserver)", re.IGNORECASE)
AFFILIATED_HOSPITAL_RE = re.compile(r"医院")


def clean_unit_name(raw_name: str) -> tuple[str | None, str]:
    """返回 (unit_code_or_none, cleaned_name)。"""
    text = re.sub(r"\s+", " ", raw_name).strip()
    text = DATE_PREFIX_RE.sub("", text).strip()
    text = EDGE_TRIM_RE.sub("", text).strip()

    code: str | None = None
    m = CODE_PREFIX_RE.match(text)
    if m:
        code = m.group(1)
        text = text[m.end() :].strip()

    # 仅保留末尾“党委”之前的学院名称（如哈尔滨工业大学“航天学院党委”）
    if text.endswith("党委") and len(text) > 4:
        text = text[:-2].strip()

    # 去除括号内无用尾部或未闭合括号
    text = EDGE_TRIM_RE.sub("", text).strip()
    if text.count("（") != text.count("）"):
        text = text.replace("（", "").replace("）", "").strip()
    if text.count("(") != text.count(")"):
        text = text.replace("(", "").replace(")", "").strip()

    return code, text


def is_clean_unit(name: str, url: str) -> bool:
    if len(name) < 2 or len(name) > 26:
        return False
    if name in EXACT_NOISE_NAMES:
        return False
    if re.fullmatch(r"[A-Za-z0-9\s\-_./]+", name):
        return False
    if NOISE_SUBSTR_RE.search(name):
        return False
    if NEWS_URL_RE.search(url) or AUTH_URL_RE.search(url):
        return False
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return False
    if re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", parsed.path):
        return False
    if "党委" in name:
        return False
    # 防止只剩下“某处”“某办”
    if name.endswith(("处", "办", "科", "馆", "社", "室", "网", "页")):
        return False
    # 防止仅含“某中心”但不像学术研究中心
    if name.endswith("中心") and not re.search(
        r"(研究|科学|交叉|量子|数学|物理|材料|生命|工程|芯片|智能|前沿|国家)中心$", name
    ):
        return False
    # 确保末尾或关键位置符合招生单元语义
    if not re.search(
        r"(学院|系|研究院|研究所|学部|医学部|医学院|口腔|药学|护理|书院|医院|重点实验室|研究中心|分院|部)$",
        name,
    ):
        return False
    if name.endswith("部") and not re.search(
        r"(医学部|学部|体育部|体育教学部|外语教学部|公共教学部|基础部|系部)$", name
    ):
        return False
    return True


def is_clean_tuimian_url(url: str) -> bool:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return False
    if AUTH_URL_RE.search(url):
        return False
    return True


def _load_existing_source_urls() -> set[str]:
    existing: set[str] = set()
    for fname in [
        "coverage_batch1_highrisk.json",
        "coverage_batch2_985.json",
        "coverage_batch3_north_ne.json",
        "coverage_batch4_east_central.json",
        "coverage_batch5_south_west.json",
        "coverage_batch6_subportals.json",
    ]:
        p = SEEDS_DIR / fname
        if not p.exists():
            continue
        data = json.loads(p.read_text(encoding="utf-8"))
        for src in data.get("sources", []):
            existing.add(str(src["url"]).strip().rstrip("/"))
    return existing


def _infer_unit_type(name: str) -> str:
    if AFFILIATED_HOSPITAL_RE.search(name):
        return "affiliated_hospital"
    if any(k in name for k in ("研究院", "研究所", "重点实验室", "研究中心")):
        return "institute"
    if any(k in name for k in ("医学部", "医学院")):
        return "medical_school"
    if "系" in name and "学院" not in name:
        return "department"
    return "college"


def build_ledger() -> dict[str, Any]:
    raw_data = json.loads((SEEDS_DIR / "discovered_colleges_112.json").read_text(encoding="utf-8"))
    existing_urls = _load_existing_source_urls()
    seen_batch7_urls: set[str] = set(existing_urls)

    clean_schools: list[dict[str, Any]] = []
    ledger_units: list[dict[str, Any]] = []
    ledger_sources: list[dict[str, Any]] = []

    removed_units = 0
    removed_tuimian = 0

    for school in raw_data["schools"]:
        inst_id = school["institution_id"]
        city = school["city"]
        fetched_at = school["fetched_at"]

        seen_names: dict[str, dict[str, Any]] = {}
        for u in school.get("units", []):
            raw_name = str(u.get("name") or "")
            raw_url = str(u.get("url") or "").strip().rstrip("/")
            found_on = str(u.get("found_on") or "").strip()
            code, cleaned = clean_unit_name(raw_name)
            if not is_clean_unit(cleaned, raw_url):
                removed_units += 1
                continue

            # 同校同名去重，优先保留 https 链接
            prev = seen_names.get(cleaned)
            if prev is not None:
                if prev["url"].startswith("http://") and raw_url.startswith("https://"):
                    prev["url"] = raw_url
                if code and not prev.get("code"):
                    prev["code"] = code
                continue

            item = {
                "name": cleaned,
                "unit_type": _infer_unit_type(cleaned),
                "code": code,
                "url": raw_url,
                "found_on": found_on,
            }
            seen_names[cleaned] = item

        clean_tm: list[dict[str, str]] = []
        seen_tm_urls: set[str] = set()
        for c in school.get("tuimian_columns", []):
            label = re.sub(r"\s+", " ", str(c.get("label") or "")).strip()
            url = str(c.get("url") or "").strip().rstrip("/")
            found_on = str(c.get("found_on") or "").strip()
            if not is_clean_tuimian_url(url) or url in seen_tm_urls:
                removed_tuimian += 1
                continue
            seen_tm_urls.add(url)
            clean_tm.append({"label": label, "url": url, "found_on": found_on})

        units_sorted = list(seen_names.values())
        clean_schools.append(
            {
                "institution_id": inst_id,
                "school_name": school["school_name"],
                "city": city,
                "root_domain": school.get("root_domain"),
                "fetched_at": fetched_at,
                "unit_count": len(units_sorted),
                "tuimian_count": len(clean_tm),
                "errors": school.get("errors", []),
                "units": units_sorted,
                "tuimian_columns": clean_tm,
            }
        )

        # 生成 Batch 7 台账条目（全部 pending / enabled=False）
        for u in units_sorted:
            ledger_units.append(
                {
                    "institution_id": inst_id,
                    "campus_name": "校本部",
                    "city": city,
                    "unit_name": u["name"],
                    "unit_type": u["unit_type"],
                    "unit_code": u["code"],
                    "assertion_type": "pending",
                    "evidence_note": (
                        "官网公开院系目录自动发现候选单元（待人工核对 2028 推免资格、"
                        f"校区归属及公告栏目；抓取于 {fetched_at[:10]}）"
                    ),
                    "evidence_url": u["found_on"] or u["url"],
                }
            )
            if u["url"] not in seen_batch7_urls:
                seen_batch7_urls.add(u["url"])
                ledger_sources.append(
                    {
                        "institution_id": inst_id,
                        "campus_name": "校本部",
                        "city": city,
                        "unit_name": u["name"],
                        "url": u["url"],
                        "source_kind": "html_list",
                        "scope_note": (
                            f"自动发现候选院系主页（来源页：{u['found_on']}），"
                            "尚未下钻推免公告子栏目。"
                        ),
                        "check_policy": "manual",
                    }
                )

        if clean_tm:
            tm_unit_name = "研究生院（推免专栏候选）"
            ledger_units.append(
                {
                    "institution_id": inst_id,
                    "campus_name": "校本部",
                    "city": city,
                    "unit_name": tm_unit_name,
                    "unit_type": "graduate_school",
                    "assertion_type": "pending",
                    "evidence_note": (
                        f"官网研招/主站自动发现 {len(clean_tm)} 个推荐免试/夏令营"
                        f"相关候选栏目（抓取于 {fetched_at[:10]}）。"
                    ),
                    "evidence_url": clean_tm[0]["found_on"] or clean_tm[0]["url"],
                }
            )
            for c in clean_tm:
                if c["url"] in seen_batch7_urls:
                    continue
                seen_batch7_urls.add(c["url"])
                ledger_sources.append(
                    {
                        "institution_id": inst_id,
                        "campus_name": "校本部",
                        "city": city,
                        "unit_name": tm_unit_name,
                        "url": c["url"],
                        "source_kind": "html_list",
                        "scope_note": (
                            f"推免/夏令营候选栏目：{c['label']}（来源页：{c['found_on']}）"
                        ),
                        "check_policy": "manual",
                    }
                )

    clean_out = SEEDS_DIR / "discovered_colleges_112_clean.json"
    clean_out.write_text(
        json.dumps(
            {
                "generated_at": datetime.now(UTC).isoformat(),
                "total_institutions": len(clean_schools),
                "institutions_with_units": sum(1 for s in clean_schools if s["unit_count"] > 0),
                "institutions_with_ge5_units": sum(
                    1 for s in clean_schools if s["unit_count"] >= 5
                ),
                "institutions_with_ge8_units": sum(
                    1 for s in clean_schools if s["unit_count"] >= 8
                ),
                "institutions_with_tuimian": sum(
                    1 for s in clean_schools if s["tuimian_count"] > 0
                ),
                "total_clean_units": sum(s["unit_count"] for s in clean_schools),
                "total_clean_tuimian": sum(s["tuimian_count"] for s in clean_schools),
                "removed_noise_units": removed_units,
                "removed_invalid_tuimian": removed_tuimian,
                "schools": clean_schools,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    batch7_out = SEEDS_DIR / "coverage_batch7_colleges.json"
    batch7_payload = {
        "admission_year": "2028",
        "_note": (
            "P6 第 7 批：全量 112 所基线高校官网公开院系目录及推免专栏候选清册"
            "（已去噪清洗；全部 assertion_type=pending，enabled=false，绝不计为已验收 100% 覆盖）。"
        ),
        "units": ledger_units,
        "sources": ledger_sources,
    }
    batch7_out.write_text(
        json.dumps(batch7_payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    summary = {
        "total_institutions": len(clean_schools),
        "ge1": sum(1 for s in clean_schools if s["unit_count"] >= 1),
        "ge5": sum(1 for s in clean_schools if s["unit_count"] >= 5),
        "ge8": sum(1 for s in clean_schools if s["unit_count"] >= 8),
        "with_tuimian": sum(1 for s in clean_schools if s["tuimian_count"] > 0),
        "total_clean_units": sum(s["unit_count"] for s in clean_schools),
        "total_clean_tuimian": sum(s["tuimian_count"] for s in clean_schools),
        "removed_noise_units": removed_units,
        "removed_invalid_tuimian": removed_tuimian,
        "batch7_units": len(ledger_units),
        "batch7_sources": len(ledger_sources),
    }
    return summary


if __name__ == "__main__":
    print(json.dumps(build_ledger(), ensure_ascii=False, indent=2))
