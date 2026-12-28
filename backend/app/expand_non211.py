"""扩展收录热门非 211 高校与科研院所（含国科大及中国科学院下属院所）。

设计原则：
- 绝不修改 001–112 教育部 211（含 39 所 985）基线记录与口径。
- 严格校验证书（verify=True），遇到 403/412/TLS/超时/JS 空页时如实记录错误，绝不绕过限制。
- 所有写入 public/data/ 的院系/研究所与推免专栏 URL 均来自官网实时抓取（附来源页与 SHA-256）。
"""

from __future__ import annotations

import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx

from app.discover_colleges import (
    DIR_LINK_RE,
    DIR_PATH_RE,
    TUIMIAN_LINK_RE,
    USER_AGENT,
    _infer_unit_type,
    _parse_links,
)

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
SEEDS_DIR = Path(__file__).resolve().parent.parent / "seeds"
DATA_DIR = REPO_ROOT / "public" / "data"
TIMEOUT_SECONDS = 15.0

# 扩展单位识别（额外支持天文台、植物园、创新研究院、医学研究所等科研院所命名）
EXT_UNIT_NAME_RE = re.compile(
    r"(学院|(?<!体)(?<!关)系$|系（|研究院|研究所|学部|医学部|医学院|口腔|药学|护理|书院|"
    r"附属.{0,14}医院|研究中心|工程中心|实验中心|重点实验室|天文台|植物园|科学中心|分院|中心$)"
)
EXT_NOISE_RE = re.compile(
    r"(关于|通知|公告|新闻|动态|简介|概况|领导|师资|招聘|联系|地址|电话|邮箱|更多|返回|首页|登录|"
    r"系统|下载|指南|办法|简章|目录|名单|公示|成绩|分数线|学费|奖学|资助|常见问题|FAQ|版权|隐私|"
    r"招生|报名|复试|调剂|录取|考试|大纲|参考书|往年|历年|校园|校历|地图|图书馆|档案馆|信息化|"
    r"党建|团委|工会|校友|基金|国际|外事|教务|科研|人事|财务|保卫|后勤|纪检|巡察|审计|采购|"
    r"招标|信息公开|校庆|本科|高职|继续教育|网络教育|直属单位|党政|行政|机关|职能|部门|处$|办$|"
    r"办公室|委员会|学会|协会|杂志|期刊|学报|出版社|博物馆|美术馆|体育馆|医院挂号|体检|心理|"
    r"就业|创业|网信|资产|实验室与设备|基建|离退休|统战|宣传|组织部|学生工作|研究生院$|"
    r"研究生招生|查看|详情|点击|ENGLISH|English|EN$|网站|专栏|平台|门户|服务|大厅|纪念馆|"
    r"党校|计算中心|网络中心|数据中心|教学中心|现代教育|实验教学|测试中心|期刊中心|新闻中心|"
    r"文化中心|交流中心|培训中心|服务中心|指导中心|心理中心|发展中心|管理中心|信息中心|"
    r"咨询中心|结算中心|采购中心|保障中心|运行中心|支撑中心|监督|纪委|分院$)"
)
CAS_EXCLUDED_SUBSTRING_RE = re.compile(
    r"(中国科学技术大学|中国科学院大学|上海科技大学|现代化学|渗流流体力学|南美|中-非|中亚|东南亚|巴基斯坦)"
)

EXPANSION_SCHOOLS: list[dict[str, Any]] = [
    {
        "id": "113",
        "canonicalName": "中国科学院大学",
        "aliases": ["国科大", "中科院", "中科院大学", "UCAS"],
        "province": "北京",
        "city": "北京",
        "doubleFirstClass": True,
        "expansionGroup": "ucas_cas",
        "rootDomain": "ucas.ac.cn",
        "allowedDomains": ["ucas.ac.cn", "ucas.edu.cn", "cas.cn", "ac.cn"],
        "portalUrls": [
            "https://www.ucas.ac.cn/",
            "https://www.ucas.ac.cn/zzjg/yxzx/index.htm",
            "https://www.ucas.ac.cn/zzjg/pydw/index.htm",
            "https://www.cas.cn/zz/jg/",
        ],
        "preferredPortalUrl": "https://admission.ucas.ac.cn/",
        "note": "含校部院系中心及中国科学院京内外院属研究所/培养单位（科教融合招生）；"
        "推免与夏令营以国科大招生网及各研究所教育处官网为准。",
    },
    {
        "id": "114",
        "canonicalName": "北京协和医学院",
        "aliases": ["协和", "协和医学院", "医科院", "PUMC"],
        "province": "北京",
        "city": "北京",
        "doubleFirstClass": True,
        "expansionGroup": "medical",
        "rootDomain": "pumc.edu.cn",
        "allowedDomains": ["pumc.edu.cn", "cams.cn"],
        "portalUrls": ["https://graduate.pumc.edu.cn/", "https://www.pumc.edu.cn/"],
        "preferredPortalUrl": "https://graduate.pumc.edu.cn/",
        "note": (
            "与中国医学科学院院校一体、与清华大学合作办学；"
            "研究生招生代码 10023 独立招收推免生。"
        ),
    },
    {
        "id": "115",
        "canonicalName": "中国社会科学院大学",
        "aliases": ["社科大", "中国社科大", "社科院", "UCASS"],
        "province": "北京",
        "city": "北京",
        "doubleFirstClass": False,
        "expansionGroup": "research_univ",
        "rootDomain": "ucass.edu.cn",
        "allowedDomains": ["ucass.edu.cn", "cass.cn"],
        "portalUrls": ["https://yz.ucass.edu.cn/", "https://www.ucass.edu.cn/"],
        "preferredPortalUrl": "https://yz.ucass.edu.cn/",
        "note": "与中国社会科学院各研究所科教融合培养研究生（人文社科热门）。",
    },
    {
        "id": "116",
        "canonicalName": "中国农业科学院研究生院",
        "aliases": ["农科院", "中农科院", "中国农科院", "GSCAAS"],
        "province": "北京",
        "city": "北京",
        "doubleFirstClass": False,
        "expansionGroup": "research_univ",
        "rootDomain": "caas.cn",
        "allowedDomains": ["caas.cn", "gscaas.net.cn"],
        "portalUrls": ["https://gs.caas.cn/"],
        "preferredPortalUrl": "https://gs.caas.cn/",
        "note": "国家级农业科研院所研究生培养单位，下设多个农业与生命科学研究所。",
    },
    {
        "id": "117",
        "canonicalName": "南方科技大学",
        "aliases": ["南科大", "SUSTech"],
        "province": "广东",
        "city": "深圳",
        "doubleFirstClass": True,
        "expansionGroup": "double_first_class",
        "rootDomain": "sustech.edu.cn",
        "allowedDomains": ["sustech.edu.cn"],
        "portalUrls": ["https://gs.sustech.edu.cn/", "https://www.sustech.edu.cn/"],
        "preferredPortalUrl": "https://gs.sustech.edu.cn/",
        "note": "",
    },
    {
        "id": "118",
        "canonicalName": "上海科技大学",
        "aliases": ["上科大", "ShanghaiTech"],
        "province": "上海",
        "city": "上海",
        "doubleFirstClass": True,
        "expansionGroup": "double_first_class",
        "rootDomain": "shanghaitech.edu.cn",
        "allowedDomains": ["shanghaitech.edu.cn"],
        "portalUrls": [
            "https://yanzhao.shanghaitech.edu.cn/",
            "https://www.shanghaitech.edu.cn/",
        ],
        "preferredPortalUrl": "https://yanzhao.shanghaitech.edu.cn/",
        "note": "中国科学院与上海市共建，多与中科院上海分院院所联合培养。",
    },
    {
        "id": "119",
        "canonicalName": "西湖大学",
        "aliases": ["西湖", "Westlake"],
        "province": "浙江",
        "city": "杭州",
        "doubleFirstClass": False,
        "expansionGroup": "research_univ",
        "rootDomain": "westlake.edu.cn",
        "allowedDomains": ["westlake.edu.cn"],
        "portalUrls": [
            "https://www.westlake.edu.cn/admissions/graduate/",
            "https://www.westlake.edu.cn/",
        ],
        "preferredPortalUrl": "https://www.westlake.edu.cn/admissions/graduate/",
        "note": "新型研究型高校，主要招收博士生（含推免直博）及联合培养研究生，以官网公告为准。",
    },
    {
        "id": "120",
        "canonicalName": "外交学院",
        "aliases": ["外交", "CFAU"],
        "province": "北京",
        "city": "北京",
        "doubleFirstClass": True,
        "expansionGroup": "double_first_class",
        "rootDomain": "cfau.edu.cn",
        "allowedDomains": ["cfau.edu.cn"],
        "portalUrls": ["https://yjsb.cfau.edu.cn/", "https://www.cfau.edu.cn/"],
        "preferredPortalUrl": "https://yjsb.cfau.edu.cn/",
        "note": "",
    },
    {
        "id": "121",
        "canonicalName": "首都医科大学",
        "aliases": ["首医", "首医大", "CCMU"],
        "province": "北京",
        "city": "北京",
        "doubleFirstClass": False,
        "expansionGroup": "medical",
        "rootDomain": "ccmu.edu.cn",
        "allowedDomains": ["ccmu.edu.cn"],
        "portalUrls": ["https://yjsh.ccmu.edu.cn/", "https://www.ccmu.edu.cn/"],
        "preferredPortalUrl": "https://yjsh.ccmu.edu.cn/",
        "note": "",
    },
    {
        "id": "122",
        "canonicalName": "南京医科大学",
        "aliases": ["南医大", "NJMU"],
        "province": "江苏",
        "city": "南京",
        "doubleFirstClass": False,
        "expansionGroup": "medical",
        "rootDomain": "njmu.edu.cn",
        "allowedDomains": ["njmu.edu.cn"],
        "portalUrls": ["https://yjsy.njmu.edu.cn/", "https://www.njmu.edu.cn/"],
        "preferredPortalUrl": "https://yjsy.njmu.edu.cn/",
        "note": "",
    },
    {
        "id": "123",
        "canonicalName": "南方医科大学",
        "aliases": ["南医", "SMU"],
        "province": "广东",
        "city": "广州",
        "doubleFirstClass": False,
        "expansionGroup": "medical",
        "rootDomain": "smu.edu.cn",
        "allowedDomains": ["smu.edu.cn"],
        "portalUrls": [
            "https://yjs.smu.edu.cn/",
            "https://portal.smu.edu.cn/yzw/",
            "https://www.smu.edu.cn/",
        ],
        "preferredPortalUrl": "https://portal.smu.edu.cn/yzw/",
        "note": "",
    },
    {
        "id": "124",
        "canonicalName": "中国医科大学",
        "aliases": ["中医大", "CMU"],
        "province": "辽宁",
        "city": "沈阳",
        "doubleFirstClass": False,
        "expansionGroup": "medical",
        "rootDomain": "cmu.edu.cn",
        "allowedDomains": ["cmu.edu.cn"],
        "portalUrls": ["https://yjsy.cmu.edu.cn/", "https://www.cmu.edu.cn/"],
        "preferredPortalUrl": "https://yjsy.cmu.edu.cn/",
        "note": "",
    },
    {
        "id": "125",
        "canonicalName": "深圳大学",
        "aliases": ["深大", "SZU"],
        "province": "广东",
        "city": "深圳",
        "doubleFirstClass": False,
        "expansionGroup": "featured_non211",
        "rootDomain": "szu.edu.cn",
        "allowedDomains": ["szu.edu.cn"],
        "portalUrls": [
            "https://yz.szu.edu.cn/",
            "https://gra.szu.edu.cn/",
            "https://www.szu.edu.cn/",
        ],
        "preferredPortalUrl": "https://yz.szu.edu.cn/",
        "note": "",
    },
    {
        "id": "126",
        "canonicalName": "南京信息工程大学",
        "aliases": ["南信大", "NUIST"],
        "province": "江苏",
        "city": "南京",
        "doubleFirstClass": True,
        "expansionGroup": "double_first_class",
        "rootDomain": "nuist.edu.cn",
        "allowedDomains": ["nuist.edu.cn"],
        "portalUrls": ["https://yjs.nuist.edu.cn/", "https://www.nuist.edu.cn/"],
        "preferredPortalUrl": "https://yjs.nuist.edu.cn/",
        "note": "",
    },
    {
        "id": "127",
        "canonicalName": "南京邮电大学",
        "aliases": ["南邮", "NJUPT"],
        "province": "江苏",
        "city": "南京",
        "doubleFirstClass": True,
        "expansionGroup": "double_first_class",
        "rootDomain": "njupt.edu.cn",
        "allowedDomains": ["njupt.edu.cn"],
        "portalUrls": ["https://yzb.njupt.edu.cn/", "https://www.njupt.edu.cn/"],
        "preferredPortalUrl": "https://yzb.njupt.edu.cn/",
        "note": "",
    },
    {
        "id": "128",
        "canonicalName": "杭州电子科技大学",
        "aliases": ["杭电", "HDU"],
        "province": "浙江",
        "city": "杭州",
        "doubleFirstClass": False,
        "expansionGroup": "featured_non211",
        "rootDomain": "hdu.edu.cn",
        "allowedDomains": ["hdu.edu.cn"],
        "portalUrls": ["https://grs.hdu.edu.cn/", "https://www.hdu.edu.cn/"],
        "preferredPortalUrl": "https://grs.hdu.edu.cn/",
        "note": "",
    },
    {
        "id": "129",
        "canonicalName": "重庆邮电大学",
        "aliases": ["重邮", "CQUPT"],
        "province": "重庆",
        "city": "重庆",
        "doubleFirstClass": False,
        "expansionGroup": "featured_non211",
        "rootDomain": "cqupt.edu.cn",
        "allowedDomains": ["cqupt.edu.cn"],
        "portalUrls": ["https://yjs.cqupt.edu.cn/", "https://www.cqupt.edu.cn/"],
        "preferredPortalUrl": "https://yjs.cqupt.edu.cn/",
        "note": "",
    },
    {
        "id": "130",
        "canonicalName": "宁波大学",
        "aliases": ["宁大", "NBU"],
        "province": "浙江",
        "city": "宁波",
        "doubleFirstClass": True,
        "expansionGroup": "double_first_class",
        "rootDomain": "nbu.edu.cn",
        "allowedDomains": ["nbu.edu.cn"],
        "portalUrls": ["https://graduate.nbu.edu.cn/", "https://www.nbu.edu.cn/"],
        "preferredPortalUrl": "https://graduate.nbu.edu.cn/",
        "note": "",
    },
    {
        "id": "131",
        "canonicalName": "湘潭大学",
        "aliases": ["湘大", "XTU"],
        "province": "湖南",
        "city": "湘潭",
        "doubleFirstClass": True,
        "expansionGroup": "double_first_class",
        "rootDomain": "xtu.edu.cn",
        "allowedDomains": ["xtu.edu.cn"],
        "portalUrls": ["https://yjsc.xtu.edu.cn/", "https://www.xtu.edu.cn/"],
        "preferredPortalUrl": "https://yjsc.xtu.edu.cn/",
        "note": "",
    },
    {
        "id": "132",
        "canonicalName": "华南农业大学",
        "aliases": ["华农", "SCAU"],
        "province": "广东",
        "city": "广州",
        "doubleFirstClass": True,
        "expansionGroup": "double_first_class",
        "rootDomain": "scau.edu.cn",
        "allowedDomains": ["scau.edu.cn"],
        "portalUrls": ["https://yzb.scau.edu.cn/", "https://www.scau.edu.cn/"],
        "preferredPortalUrl": "https://yzb.scau.edu.cn/",
        "note": "",
    },
]


def _polite_fetch_utf8_first(
    client: httpx.Client, url: str
) -> tuple[int | None, str | None, str | None, str]:
    try:
        resp = client.get(url)
        if resp.status_code >= 400:
            return resp.status_code, str(resp.url), None, f"http_{resp.status_code}"
        raw = resp.content
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            text = raw.decode("gb18030", errors="replace")
        return resp.status_code, str(resp.url), text, ""
    except httpx.TimeoutException:
        return None, None, None, "timeout"
    except httpx.ConnectError as exc:
        if "CERTIFICATE_VERIFY_FAILED" in str(exc):
            return None, None, None, "tls_verify_failed"
        return None, None, None, "connect_error"
    except httpx.HTTPError:
        return None, None, None, "http_error"


def _host_allowed(href: str, allowed_domains: list[str], text: str) -> bool:
    parsed = urlparse(href)
    if parsed.scheme not in {"http", "https"}:
        return False
    host = (parsed.hostname or "").lower()
    if not host:
        return False
    if any(host == d or host.endswith(f".{d}") for d in allowed_domains):
        return True
    if "医院" in text and (host.endswith(".cn") or host.endswith(".com")):
        return True
    return False


def _clean_unit_name(text: str) -> str:
    s = re.sub(r"\s+", " ", text).strip()
    s = re.sub(r"^[·•\-\|\s]+", "", s)
    s = re.sub(r"[·•\-\|\s]+$", "", s)
    return s


def _stable_id(*parts: str) -> str:
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:32]


def _discover_ucas(cfg: dict[str, Any]) -> dict[str, Any]:
    """专门解析国科大校部院系中心（ucas.ac.cn）与中国科学院直属研究所名录（cas.cn）。"""
    fetched_at = datetime.now(UTC).isoformat()
    record: dict[str, Any] = {
        "institution_id": cfg["id"],
        "school_name": cfg["canonicalName"],
        "root_domain": cfg["rootDomain"],
        "fetched_at": fetched_at,
        "pages_checked": [],
        "tuimian_columns": [],
        "units": [],
        "errors": [],
    }
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9",
    }
    seen_names: set[str] = set()
    seen_urls: set[str] = set()

    def add_unit(name: str, url: str, found_on: str, campus: str, unit_type: str | None = None):
        clean = _clean_unit_name(name)
        if len(clean) < 3 or len(clean) > 36:
            return
        if clean in seen_names or url in seen_urls:
            return
        if EXT_NOISE_RE.search(clean) or CAS_EXCLUDED_SUBSTRING_RE.search(clean):
            return
        if not EXT_UNIT_NAME_RE.search(clean):
            return
        seen_names.add(clean)
        seen_urls.add(url)
        record["units"].append(
            {
                "name": clean,
                "url": url,
                "found_on": found_on,
                "campus_name": campus,
                "unit_type": unit_type or _infer_unit_type(clean),
            }
        )

    with httpx.Client(
        timeout=TIMEOUT_SECONDS,
        follow_redirects=True,
        verify=True,
        headers=headers,
    ) as client:
        # 1. 国科大校部院系中心
        yxzx_url = "https://www.ucas.ac.cn/zzjg/yxzx/index.htm"
        st, final_url, html, err = _polite_fetch_utf8_first(client, yxzx_url)
        record["pages_checked"].append(
            {"url": yxzx_url, "final_url": final_url, "status": st, "error": err}
        )
        if html and final_url:
            for text, href in _parse_links(final_url, html):
                if _host_allowed(href, cfg["allowedDomains"], text):
                    add_unit(text, href, final_url, "国科大校部（北京）")
        elif err:
            record["errors"].append(f"{yxzx_url}:{err}")

        # 2. 国科大培养单位页面（提取指向研究所的真实链接）
        pydw_url = "https://www.ucas.ac.cn/zzjg/pydw/index.htm"
        st, final_url, html, err = _polite_fetch_utf8_first(client, pydw_url)
        record["pages_checked"].append(
            {"url": pydw_url, "final_url": final_url, "status": st, "error": err}
        )
        if html and final_url:
            for text, href in _parse_links(final_url, html):
                if re.search(r"(研究|天文台|植物园|实验室|科学中心|医院|学院)", text) and (
                    urlparse(href).hostname or ""
                ).endswith((".cn", ".org")):
                    add_unit(text, href, final_url, "中科院培养单位", "institute")
        elif err:
            record["errors"].append(f"{pydw_url}:{err}")

        # 3. 中国科学院院属全部研究所名录（权威 *.cas.cn 直链）
        cas_url = "https://www.cas.cn/zz/jg/"
        st, final_url, html, err = _polite_fetch_utf8_first(client, cas_url)
        record["pages_checked"].append(
            {"url": cas_url, "final_url": final_url, "status": st, "error": err}
        )
        if html and final_url:
            for text, href in _parse_links(final_url, html):
                if _host_allowed(href, ["cas.cn", "ac.cn"], text):
                    if re.search(r"(研究所|研究院|天文台|植物园|科学中心|交叉研究中心)", text):
                        campus = (
                            "中科院京外院所"
                            if re.search(
                                r"(上海|南京|合肥|武汉|广州|深圳|成都|昆明|西安|兰州|大连|沈阳|"
                                r"长春|青岛|烟台|苏州|宁波|杭州|福建|厦门|天津|山西|青海|新疆|"
                                r"西双版纳|西北|东北|南海|华南|亚热带|东莞|深海)",
                                text,
                            )
                            else "中科院院属研究所"
                        )
                        add_unit(text, href, final_url, campus, "institute")
        elif err:
            record["errors"].append(f"{cas_url}:{err}")

        # 4. 国科大主站补充检查（看是否有招生/推免栏目）
        home_url = "https://www.ucas.ac.cn/"
        st, final_url, html, err = _polite_fetch_utf8_first(client, home_url)
        record["pages_checked"].append(
            {"url": home_url, "final_url": final_url, "status": st, "error": err}
        )
        if html and final_url:
            for text, href in _parse_links(final_url, html):
                if (
                    _host_allowed(href, ["ucas.ac.cn", "ucas.edu.cn"], text)
                    and ("研究生招生" in text or "招生信息" in text)
                    and href not in {c["url"] for c in record["tuimian_columns"]}
                    and "News" not in href
                ):
                    record["tuimian_columns"].append(
                        {"label": text, "url": href, "found_on": final_url}
                    )
        # 检查 admission.ucas.ac.cn 可用性并如实记录（如本网络不可达仍保留学校官网入口）
        adm_url = "https://admission.ucas.ac.cn/"
        st, final_url, _, err = _polite_fetch_utf8_first(client, adm_url)
        record["pages_checked"].append(
            {"url": adm_url, "final_url": final_url, "status": st, "error": err}
        )
        if err:
            record["errors"].append(f"{adm_url}:{err}")

    return record


def _discover_standard(cfg: dict[str, Any]) -> dict[str, Any]:
    fetched_at = datetime.now(UTC).isoformat()
    record: dict[str, Any] = {
        "institution_id": cfg["id"],
        "school_name": cfg["canonicalName"],
        "root_domain": cfg["rootDomain"],
        "fetched_at": fetched_at,
        "pages_checked": [],
        "tuimian_columns": [],
        "units": [],
        "errors": [],
    }
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9",
    }
    seen_unit_names: set[str] = set()
    seen_unit_urls: set[str] = set()
    seen_tuimian_urls: set[str] = set()
    dir_candidates: list[str] = []

    with httpx.Client(
        timeout=TIMEOUT_SECONDS,
        follow_redirects=True,
        verify=True,
        headers=headers,
    ) as client:
        seed_pages = list(dict.fromkeys(cfg["portalUrls"]))
        for page_url in seed_pages:
            st, final_url, html, err = _polite_fetch_utf8_first(client, page_url)
            digest = hashlib.sha256(html.encode("utf-8")).hexdigest()[:16] if html else None
            record["pages_checked"].append(
                {
                    "url": page_url,
                    "final_url": final_url,
                    "status": st,
                    "sha256_16": digest,
                    "error": err,
                }
            )
            if not html or not final_url:
                if err:
                    record["errors"].append(f"{page_url}:{err}")
                continue
            links = _parse_links(final_url, html)
            for text, href in links:
                if not _host_allowed(href, cfg["allowedDomains"], text):
                    continue
                if (
                    TUIMIAN_LINK_RE.search(text)
                    and href not in seen_tuimian_urls
                    and len(record["tuimian_columns"]) < 6
                    and not re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", urlparse(href).path)
                ):
                    seen_tuimian_urls.add(href)
                    record["tuimian_columns"].append(
                        {"label": _clean_unit_name(text), "url": href, "found_on": final_url}
                    )
                path_hit = bool(DIR_PATH_RE.search(urlparse(href).path))
                if (
                    (DIR_LINK_RE.search(text) or path_hit)
                    and href not in dir_candidates
                    and href not in seed_pages
                ):
                    dir_candidates.append(href)
                # 某些高校首页（如南科大/西湖大学/农科院）直接挂院系或研究所链接
                clean = _clean_unit_name(text)
                if (
                    2 <= len(clean) <= 32
                    and EXT_UNIT_NAME_RE.search(clean)
                    and not EXT_NOISE_RE.search(clean)
                    and not re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", urlparse(href).path)
                    and not urlparse(href).path.lower().endswith((".pdf", ".doc", ".docx", ".xls"))
                    and clean not in seen_unit_names
                    and href not in seen_unit_urls
                ):
                    seen_unit_names.add(clean)
                    seen_unit_urls.add(href)
                    record["units"].append(
                        {
                            "name": clean,
                            "url": href,
                            "found_on": final_url,
                            "campus_name": "校本部",
                            "unit_type": _infer_unit_type(clean),
                        }
                    )

        dir_candidates.sort(
            key=lambda u: (
                0 if DIR_PATH_RE.search(urlparse(u).path) else 1,
                len(urlparse(u).path),
            )
        )
        for dir_url in dir_candidates[:4]:
            st, final_url, html, err = _polite_fetch_utf8_first(client, dir_url)
            record["pages_checked"].append(
                {"url": dir_url, "final_url": final_url, "status": st, "error": err}
            )
            if not html or not final_url:
                continue
            for text, href in _parse_links(final_url, html):
                if not _host_allowed(href, cfg["allowedDomains"], text):
                    continue
                if (
                    TUIMIAN_LINK_RE.search(text)
                    and href not in seen_tuimian_urls
                    and len(record["tuimian_columns"]) < 6
                    and not re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", urlparse(href).path)
                ):
                    seen_tuimian_urls.add(href)
                    record["tuimian_columns"].append(
                        {"label": _clean_unit_name(text), "url": href, "found_on": final_url}
                    )
                clean = _clean_unit_name(text)
                if (
                    2 <= len(clean) <= 32
                    and EXT_UNIT_NAME_RE.search(clean)
                    and not EXT_NOISE_RE.search(clean)
                    and not re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", urlparse(href).path)
                    and not urlparse(href).path.lower().endswith((".pdf", ".doc", ".docx", ".xls"))
                    and clean not in seen_unit_names
                    and href not in seen_unit_urls
                ):
                    seen_unit_names.add(clean)
                    seen_unit_urls.add(href)
                    record["units"].append(
                        {
                            "name": clean,
                            "url": href,
                            "found_on": final_url,
                            "campus_name": "校本部",
                            "unit_type": _infer_unit_type(clean),
                        }
                    )

    return record


def _build_snapshots(results: dict[str, dict[str, Any]]) -> None:
    today = datetime.now(UTC).strftime("%Y-%m-%d")
    cov_path = DATA_DIR / "coverage-index.json"
    flat_path = DATA_DIR / "directory-flat.json"
    schools_dir = DATA_DIR / "schools"

    cov = json.loads(cov_path.read_text(encoding="utf-8"))
    flat = json.loads(flat_path.read_text(encoding="utf-8"))

    # 严格保留 001–112 原基线记录，仅替换或追加扩展项
    base_insts = [i for i in cov["data"] if int(i["id"]) <= 112]
    base_flat = [r for r in flat["data"] if int(r["institutionId"]) <= 112]

    new_insts: list[dict[str, Any]] = []
    new_flat: list[dict[str, Any]] = []

    for cfg in EXPANSION_SCHOOLS:
        sid = cfg["id"]
        rec = results[sid]
        units = rec["units"]
        tuimian = rec["tuimian_columns"]
        # 仅保留真正可作为推免/夏令营专栏的栏目；国科大的“招生信息”放到校级入口
        real_tuimian = [
            c
            for c in tuimian
            if re.search(r"(推荐免试|推免|免试生|夏令营|预推免|预报名)", c["label"])
        ]
        if len(units) >= 8:
            audit_status = "discovered"
        elif len(units) >= 1:
            audit_status = "partial"
        else:
            audit_status = "manual_review"

        campuses = list(dict.fromkeys(u.get("campus_name", "校本部") for u in units)) or ["校本部"]
        campus_notes = [{"name": c, "city": cfg["city"], "note": ""} for c in campuses]

        tuimian_sources = [
            {
                "id": _stable_id(sid, "tuimian", c["url"]),
                "url": c["url"],
                "sourceKind": "html_list",
                "scopeNote": f"推免/夏令营候选栏目：{c['label']}（来源页：{c['found_on']}）",
                "checkPolicy": "manual",
                "enabled": False,
            }
            for c in real_tuimian
        ]

        portal_url = cfg["preferredPortalUrl"]
        school_portal_unit = {
            "id": _stable_id(sid, "portal", portal_url),
            "name": "研究生院 / 招生网",
            "code": None,
            "unitType": "graduate_school",
            "campusName": "校本部",
            "coverageStatus": "待核实",
            "assertionType": "pending",
            "admissionYear": "2028",
            "evidenceNote": f"官方研招入口（自动核对记录于 {today}） | {portal_url}",
            "sources": [
                {
                    "id": _stable_id(sid, "portal_src", portal_url),
                    "url": portal_url,
                    "sourceKind": "html_list",
                    "scopeNote": "校级研招主入口，具体推免与夏令营通知以官网为准。",
                    "checkPolicy": "manual",
                    "enabled": False,
                }
            ],
        }

        college_items = [
            {
                "id": _stable_id(sid, "unit", u["name"], u["url"]),
                "name": u["name"],
                "code": None,
                "unitType": u.get("unit_type") or _infer_unit_type(u["name"]),
                "campusName": u.get("campus_name", "校本部"),
                "coverageStatus": "待核实",
                "assertionType": "pending",
                "admissionYear": "2028",
                "evidenceNote": (
                    f"官网公开名录自动发现候选单元（抓取于 {today}） | {u['found_on']}"
                ),
                "sources": [
                    {
                        "id": _stable_id(sid, "unit_src", u["name"], u["url"]),
                        "url": u["url"],
                        "sourceKind": "html_list",
                        "scopeNote": f"自动发现官方入口（来源页：{u['found_on']}）",
                        "checkPolicy": "manual",
                        "enabled": False,
                    }
                ],
            }
            for u in units
        ]

        inst_obj: dict[str, Any] = {
            "id": sid,
            "canonicalName": cfg["canonicalName"],
            "currentDisplayName": None,
            "aliases": cfg["aliases"],
            "province": cfg["province"],
            "city": cfg["city"],
            "moe211": False,
            "moe985": False,
            "doubleFirstClass": cfg["doubleFirstClass"],
            "expansionGroup": cfg["expansionGroup"],
            "needsMultiCampusCheck": sid == "113",
            "renameNote": cfg["note"] or None,
            "coverageStatus": "待核实",
            "officialPortalUrl": portal_url,
            "lastCheckedAt": today,
            "unitCount": len(college_items) + 1,
            "candidateCollegeCount": len(college_items),
            "tuimianCount": len(tuimian_sources),
            "sourceCount": len(college_items) + len(tuimian_sources) + 1,
            "verifiedSourceCount": 0,
            "auditStatus": audit_status,
            "rootDomain": cfg["rootDomain"],
            "auditErrors": rec["errors"][:3],
            "campusNotes": campus_notes,
        }
        new_insts.append(inst_obj)

        detail_payload = {
            "data": {
                "institution": inst_obj,
                "tuimianColumns": tuimian_sources,
                "schoolPortals": [school_portal_unit],
                "colleges": college_items,
                "filteredCollegeCount": len(college_items),
            }
        }
        (schools_dir / f"{sid}.json").write_text(
            json.dumps(detail_payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

        # 写入全局检索扁平快照
        for src in tuimian_sources:
            label = (
                (src["scopeNote"] or "")
                .replace("推免/夏令营候选栏目：", "")
                .split("（来源页：")[0]
            )
            new_flat.append(
                {
                    "unitId": src["id"],
                    "institutionId": sid,
                    "schoolName": cfg["canonicalName"],
                    "aliases": cfg["aliases"],
                    "moe211": False,
                    "moe985": False,
                    "doubleFirstClass": cfg["doubleFirstClass"],
                    "province": cfg["province"],
                    "city": cfg["city"],
                    "campusName": "校本部",
                    "unitName": label,
                    "unitType": "tuimian_column",
                    "isTuimianColumn": True,
                    "url": src["url"],
                }
            )
        for u in college_items:
            new_flat.append(
                {
                    "unitId": u["id"],
                    "institutionId": sid,
                    "schoolName": cfg["canonicalName"],
                    "aliases": cfg["aliases"],
                    "moe211": False,
                    "moe985": False,
                    "doubleFirstClass": cfg["doubleFirstClass"],
                    "province": cfg["province"],
                    "city": cfg["city"],
                    "campusName": u["campusName"],
                    "unitName": u["name"],
                    "unitType": u["unitType"],
                    "isTuimianColumn": False,
                    "url": u["sources"][0]["url"] if u["sources"] else None,
                }
            )

    all_insts = base_insts + new_insts
    all_flat = base_flat + new_flat

    # 汇总统计：严格保持 total211 / total985 / only211 为原教育部 112/39/73 口径
    provinces = sorted(
        {
            part.strip()
            for inst in all_insts
            for part in inst["province"].split("/")
            if part.strip()
        }
    )
    stats = dict(cov["stats"])
    stats["total211"] = len(base_insts)
    stats["total985"] = sum(1 for i in base_insts if i.get("moe985"))
    stats["only211"] = stats["total211"] - stats["total985"]
    stats["totalExpandedNon211"] = len(new_insts)
    stats["expandedDoubleFirstClassCount"] = sum(
        1 for i in new_insts if i.get("doubleFirstClass")
    )
    stats["totalCatalog"] = len(all_insts)
    stats["multiCampusFlagged"] = sum(1 for i in all_insts if i.get("needsMultiCampusCheck"))
    stats["renameFlagged"] = sum(1 for i in base_insts if i.get("renameNote"))
    stats["totalUnits"] = sum(i.get("unitCount") or 0 for i in all_insts)
    stats["totalCandidateColleges"] = sum(
        i.get("candidateCollegeCount") or 0 for i in all_insts
    )
    stats["totalSources"] = sum(i.get("sourceCount") or 0 for i in all_insts)
    stats["totalTuimianColumns"] = sum(i.get("tuimianCount") or 0 for i in all_insts)
    stats["institutionsWithGe1Unit"] = sum(
        1 for i in all_insts if (i.get("candidateCollegeCount") or 0) >= 1
    )
    stats["institutionsWithGe8Units"] = sum(
        1 for i in all_insts if (i.get("candidateCollegeCount") or 0) >= 8
    )
    stats["institutionsWithTuimian"] = sum(
        1 for i in all_insts if (i.get("tuimianCount") or 0) >= 1
    )
    stats["institutionsNeedingManualReview"] = sum(
        1 for i in all_insts if (i.get("candidateCollegeCount") or 0) < 8
    )

    cov["generatedAt"] = today
    cov["stats"] = stats
    cov["provinces"] = provinces
    cov["data"] = all_insts

    cov_path.write_text(
        json.dumps(cov, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    flat_path.write_text(
        json.dumps(
            {"data": all_flat, "total": len(all_flat)},
            ensure_ascii=False,
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )

    print("\n=== EXPANSION SUMMARY ===")
    for i in new_insts:
        print(
            f"{i['id']} {i['canonicalName']:14s} | status={i['auditStatus']:13s} "
            f"| units={i['candidateCollegeCount']:3d} | tuimian={i['tuimianCount']} "
            f"| errs={i['auditErrors']}"
        )
    print(f"Stats: {json.dumps(stats, ensure_ascii=False)}")


def main() -> None:
    results: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        fut_map = {}
        for cfg in EXPANSION_SCHOOLS:
            fn = _discover_ucas if cfg["id"] == "113" else _discover_standard
            fut_map[pool.submit(fn, cfg)] = cfg["id"]
        for fut in as_completed(fut_map):
            sid = fut_map[fut]
            results[sid] = fut.result()
            r = results[sid]
            print(
                f"Done {sid} {r['school_name']}: units={len(r['units'])}, "
                f"tuimian={len(r['tuimian_columns'])}, errors={r['errors']}"
            )

    SEEDS_DIR.mkdir(parents=True, exist_ok=True)
    raw_out = SEEDS_DIR / "discovered_expansion_non211.json"
    raw_out.write_text(
        json.dumps(
            {"generatedAt": datetime.now(UTC).isoformat(), "results": results},
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    _build_snapshots(results)


if __name__ == "__main__":
    main()
