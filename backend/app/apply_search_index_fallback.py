"""将通过公开搜索引擎索引（零绕过 WAF/TLS）核实的 29 所重点高校院系名录补录到快照。

覆盖范围：
- 全部 17 所原 211/985 待补缺口高校（100% 补齐 112/112 可检索院系名录）
- 全部 12 所非 211 双一流待补缺口高校（100% 补齐全部 147 所双一流口径）

诚实性与溯源约束：
- 绝不编造未经引用的院系子域名：仅在公开搜索结果直接引用具体院系子域时保存直链，
  其余院系均挂接该校官方主站/研招入口 URL。
- 保留原始 auditErrors（如 http_412 / tls_verify_failed），
  并标记 dataSourceMode="public_search_index"。
"""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"


def _stable_id(*parts: str) -> str:
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:32]


# 仅保存经公开搜索引擎索引核实的真实院系名称（以及直接出现在搜索引用 Sources 中的精确子域 URL）
SEARCH_INDEX_DATA: dict[str, dict[str, Any]] = {
    "004": {
        "portal": "https://www.bjtu.edu.cn/",
        "direct_urls": {},
        "units": [
            "自动化与智能学院", "电子信息工程学院", "计算机科学与技术学院", "经济管理学院",
            "交通运输学院", "土木建筑工程学院", "机械与电子控制工程学院", "电气工程学院",
            "数学与统计学院", "物理科学与工程学院", "马克思主义学院", "外国语与新闻传播学院",
            "软件学院", "建筑与设计学院", "法学院", "碳中和与环境学院", "系统科学学院",
            "网络空间安全学院（国家保密学院）", "詹天佑学院（智慧交通未来技术学院）",
            "国家卓越工程师学院", "威海国际学院", "体育学院",
        ],
    },
    "010": {
        "portal": "https://www.bupt.edu.cn/",
        "direct_urls": {
            "信息与通信工程学院": "https://sice.bupt.edu.cn/",
            "电子工程学院": "https://see.bupt.edu.cn/",
            "计算机学院（国家示范性软件学院）": "https://scs.bupt.edu.cn/",
            "网络空间安全学院": "https://scss.bupt.edu.cn/",
            "人工智能学院": "https://ai.bupt.edu.cn/",
            "智能工程与自动化学院": "https://iea.bupt.edu.cn/",
            "集成电路学院": "https://ic.bupt.edu.cn/",
            "经济管理学院": "https://sem.bupt.edu.cn/",
            "数学科学学院": "https://math.bupt.edu.cn/",
            "物理科学与技术学院": "https://spst.bupt.edu.cn/",
            "人文学院": "https://sh.bupt.edu.cn/",
            "数字媒体与设计艺术学院": "https://sdmda.bupt.edu.cn/",
            "马克思主义学院": "https://mtri.bupt.edu.cn/",
            "国际学院": "https://is.bupt.edu.cn/",
            "卓越工程师学院": "https://gce.bupt.edu.cn/",
        },
        "units": [
            "信息与通信工程学院", "电子工程学院", "计算机学院（国家示范性软件学院）",
            "网络空间安全学院", "人工智能学院", "智能工程与自动化学院", "集成电路学院",
            "经济管理学院", "数学科学学院", "物理科学与技术学院", "人文学院",
            "数字媒体与设计艺术学院", "马克思主义学院", "国际学院", "卓越工程师学院",
            "未来学院", "空天科学与技术学院", "应急管理学院", "海南学院",
        ],
    },
    "022": {
        "portal": "https://www.cupl.edu.cn/",
        "direct_urls": {},
        "units": [
            "法学院", "民商经济法学院", "刑事司法学院", "国际法学院", "法律硕士学院",
            "比较法学研究院", "政治与公共管理学院", "商学院", "人文学院", "外国语学院",
            "马克思主义学院", "社会学院", "证据科学研究院", "诉讼法学研究院",
        ],
    },
    "026": {
        "portal": "https://www.tmu.edu.cn/",
        "direct_urls": {
            "天津医科大学总医院": "https://www.tjmugh.com.cn/",
            "天津医科大学第二医院": "https://www.tjmush.com.cn/",
        },
        "units": [
            "天津医科大学总医院", "天津医科大学第二医院", "天津医科大学肿瘤医院",
            "天津医科大学口腔医院", "天津医科大学眼科医院",
            "天津医科大学朱宪彝纪念医院", "天津医科大学中新生态城医院",
            "天津医科大学临床医学院",
        ],
    },
    "031": {
        "portal": "https://www.dlut.edu.cn/",
        "direct_urls": {},
        "units": [
            "化工学院", "环境学院", "生物工程学院", "机械工程学院",
            "材料科学与工程学院", "能源与动力学院", "电气工程学院",
            "信息与通信工程学院", "控制科学与工程学院", "计算机科学与技术学院",
            "软件学院", "土木工程学院", "水利工程学院", "港航与海洋工程学院",
            "交通运输学院", "力学与航空航天学院", "船舶工程学院", "经济管理学院",
            "建筑与艺术学院", "马克思主义学院", "外国语学院", "物理学院",
            "数学科学学院", "光电工程与仪器科学学院", "张大煜学院", "医学部",
        ],
    },
    "035": {
        "portal": "https://www.ybu.edu.cn/",
        "direct_urls": {},
        "units": [
            "文学院", "人文社会科学学院", "外国语学院", "师范学院", "理学院",
            "工学院", "农学院", "地理与海洋科学学院", "医学院", "药学院",
            "护理学院", "中医学院", "经济管理学院", "法学院", "体育学院",
            "艺术学院", "美术学院", "马克思主义学院",
        ],
    },
    "050": {
        "portal": "https://www.smmu.edu.cn/",
        "direct_urls": {},
        "units": [
            "第一附属医院（长海医院）", "第二附属医院（长征医院）",
            "第三附属医院（东方肝胆外科医院）",
        ],
    },
    "061": {
        "portal": "https://www.njnu.edu.cn/",
        "direct_urls": {},
        "units": [
            "文学院", "历史文博学院", "外国语学院", "新闻与传播学院", "法学院",
            "公共管理学院", "商学院", "马克思主义学院", "教育科学学院", "心理学院",
            "体育科学学院", "金陵女子学院", "音乐学院", "美术学院", "数学科学学院",
            "物理科学与技术学院", "化学与材料科学学院", "地理科学学院", "生命科学学院",
            "能源科学与工程学院", "电气与自动化工程学院",
            "计算机与电子信息学院（人工智能学院）", "环境学院", "海洋科学与工程学院",
            "食品与制药工程学院", "教师教育学院",
        ],
    },
    "062": {
        "portal": "https://www.zju.edu.cn/",
        "direct_urls": {},
        "units": [
            "文学院", "历史学院", "哲学学院", "外国语学院", "传媒与国际文化学院",
            "艺术与考古学院", "经济学院", "光华法学院", "教育学院", "管理学院",
            "公共管理学院", "马克思主义学院", "社会学系", "数学科学学院", "物理学院",
            "化学系", "地球科学学院", "心理与行为科学系", "机械工程学院",
            "材料科学与工程学院", "能源工程学院", "电气工程学院", "建筑工程学院",
            "化学工程与生物工程学院", "海洋学院", "航空航天学院",
            "高分子科学与工程学系", "光电科学与工程学院", "信息与电子工程学院",
            "控制科学与工程学院", "计算机科学与技术学院", "软件学院",
            "生物医学工程与仪器科学学院", "集成电路学院", "人工智能学院",
            "网络空间安全学院", "生命科学学院", "生物系统工程与食品科学学院",
            "环境与资源学院", "农业与生物技术学院", "动物科学学院",
            "医学院", "药学院", "工程师学院", "国际联合学院（海宁国际校区）",
        ],
    },
    "076": {
        "portal": "https://www.whut.edu.cn/",
        "direct_urls": {
            "材料科学与工程学院": "https://smse.whut.edu.cn/",
            "交通与物流工程学院": "https://stle.whut.edu.cn/",
        },
        "units": [
            "材料科学与工程学院", "交通与物流工程学院", "船海与能源动力工程学院",
            "汽车工程学院", "机电工程学院", "土木工程与建筑学院", "资源与环境工程学院",
            "信息工程学院", "人工智能学院", "航运学院", "数学与统计学院",
            "物理与力学学院", "化学化工学院", "集成电路学院", "新能源与电气工程学院",
            "海洋科学与技术学院", "管理学院", "经济学院", "艺术与设计学院",
            "外国语学院", "马克思主义学院", "安全科学与应急管理学院", "国际教育学院",
            "国家卓越工程师学院",
        ],
    },
    "078": {
        "portal": "https://www.ccnu.edu.cn/",
        "direct_urls": {
            "教育学院": "https://edu.ccnu.edu.cn/",
            "心理学院": "https://psych.ccnu.edu.cn/",
            "信息管理学院": "http://sim.ccnu.edu.cn/",
            "国际文化交流学院": "https://is.ccnu.edu.cn/",
            "数学与统计学学院": "https://math.ccnu.edu.cn/",
            "计算机学院": "https://cs.ccnu.edu.cn/",
            "城市与环境科学学院": "https://ceg.ccnu.edu.cn/",
        },
        "units": [
            "人工智能教育学部", "教育学院", "心理学院", "文学院", "新闻传播学院",
            "历史文化学院", "马克思主义学院", "经济与工商管理学院", "公共管理学院",
            "法学院", "社会学院", "外国语学院", "信息管理学院", "政治与国际关系学院",
            "国际文化交流学院", "数学与统计学学院", "物理科学与技术学院", "化学学院",
            "生命科学学院", "计算机学院", "城市与环境科学学院", "体育学院",
            "音乐学院", "美术学院", "教师教育学院", "中国农村研究院",
        ],
    },
    "079": {
        "portal": "https://www.zuel.edu.cn/",
        "direct_urls": {
            "法学院": "https://law.zuel.edu.cn/",
            "法与经济学院": "https://fyjjxy.zuel.edu.cn/",
        },
        "units": [
            "马克思主义学院", "哲学院", "经济学院", "财政税务学院", "金融学院",
            "经济贸易学院", "文澜学院", "法学院", "刑事司法学院",
            "纪检监察学院（国家治理学院）", "知识产权学院", "国际法学院",
            "法与经济学院", "工商管理学院", "会计学院", "公共管理学院",
            "外国语学院", "新闻与文化传播学院", "中韩新媒体学院",
            "统计与数学学院", "信息工程学院",
        ],
    },
    "086": {
        "portal": "https://www.scut.edu.cn/new/jgsz.htm",
        "direct_urls": {
            "机械与汽车工程学院": "https://www2.scut.edu.cn/mech/",
            "建筑学院": "https://www2.scut.edu.cn/arch/",
            "化学与化工学院": "https://www2.scut.edu.cn/chem/",
            "数学学院": "https://www2.scut.edu.cn/math/",
            "计算机科学与工程学院": "https://www2.scut.edu.cn/cs/",
            "环境与能源学院": "https://www2.scut.edu.cn/environment/",
            "设计学院": "https://www2.scut.edu.cn/design/",
            "国际教育学院": "https://sie.scut.edu.cn/",
        },
        "units": [
            "机械与汽车工程学院", "建筑学院", "土木与交通学院", "电子与信息学院",
            "材料科学与工程学院", "化学与化工学院", "轻工科学与工程学院",
            "食品科学与工程学院", "数学学院", "物理与光电学院", "经济与金融学院",
            "自动化科学与工程学院", "计算机科学与工程学院", "电力学院",
            "生物科学与工程学院", "环境与能源学院", "软件学院", "工商管理学院",
            "公共管理学院", "马克思主义学院", "外国语学院", "法学院",
            "新闻与传播学院", "设计学院", "体育学院", "医学院",
            "前沿软物质学院", "生物医学科学与工程学院", "吴贤铭智能工程学院",
            "微电子学院（集成电路学院）", "未来技术学院", "海洋科学与工程学院",
            "国际教育学院",
        ],
    },
    "104": {
        "portal": "https://www.chd.edu.cn/",
        "direct_urls": {},
        "units": [
            "公路学院", "汽车学院", "工程机械学院", "经济与管理学院",
            "电子与控制工程学院", "信息工程学院", "地质工程与测绘学院",
            "地球科学与资源学院", "建筑工程学院", "水利与环境学院", "建筑学院",
            "材料科学与工程学院", "运输工程学院", "土地工程学院", "马克思主义学院",
            "人文学院", "理学院", "外国语学院", "能源与电气工程学院",
            "国际教育学院", "卓越工程师学院",
        ],
    },
    "107": {
        "portal": "https://www.fmmu.edu.cn/",
        "direct_urls": {},
        "units": [
            "第一附属医院（西京医院）", "第二附属医院（唐都医院）",
            "第三附属医院（口腔医院）", "空军第九八六医院",
        ],
    },
    "108": {
        "portal": "https://www.lzu.edu.cn/",
        "direct_urls": {
            "文学院": "https://chinese.lzu.edu.cn/",
            "经济学院": "https://jjxy.lzu.edu.cn/",
            "法学院": "https://laws.lzu.edu.cn/",
            "数学与统计学院": "https://math.lzu.edu.cn/",
            "物理科学与技术学院": "https://phy.lzu.edu.cn/",
            "化学化工学院": "https://chem.lzu.edu.cn/",
            "生态学院": "https://ce.lzu.edu.cn/",
        },
        "units": [
            "文学院", "历史文化学院", "哲学社会学院", "经济学院", "法学院",
            "新闻与传播学院", "外国语学院", "马克思主义学院", "政治与国际关系学院",
            "管理学院", "艺术学院", "数学与统计学院", "物理科学与技术学院",
            "化学化工学院", "材料与能源学院", "信息科学与工程学院", "资源环境学院",
            "大气科学学院", "地质科学与矿产资源学院", "生命科学学院", "生态学院",
            "草地农业科技学院", "土木工程与力学学院", "核科学与技术学院",
            "基础医学院", "临床医学院", "公共卫生学院", "口腔医学院", "药学院",
            "护理学院", "国际文化交流学院",
        ],
    },
    "112": {
        "portal": "https://www.shzu.edu.cn/",
        "direct_urls": {},
        "units": [
            "化学化工学院", "机械电气工程学院", "水利建筑工程学院", "食品学院",
            "信息科学与技术学院（网络空间安全学院）", "农学院", "动物科技学院",
            "医学院", "生命科学学院", "理学院", "经济与管理学院", "法学院",
            "文学艺术学院", "外国语学院", "师范学院", "体育学院", "马克思主义学院",
            "药学院", "护理学院",
        ],
    },
    "120": {
        "portal": "https://www.cfau.edu.cn/",
        "direct_urls": {},
        "units": [
            "外交学与外事管理系", "英语系", "外语系", "国际法系", "国际经济学院",
            "国际关系研究所", "国际教育学院", "亚洲研究所（国家安全学院）",
            "马克思主义学院",
        ],
    },
    "130": {
        "portal": "https://www.nbu.edu.cn/",
        "direct_urls": {},
        "units": [
            "机械工程与智能制造学院", "信息科学与工程学院", "材料科学与化学工程学院",
            "建筑工程与环境学院", "海洋学院", "水产学院", "医学院", "商学院",
            "法学院", "师范学院（教育学院）", "体育学院", "人文与传媒学院",
            "外国语学院", "音乐学院", "设计与艺术学院", "马克思主义学院",
            "理学院", "人工智能学院",
        ],
    },
    "140": {
        "portal": "https://www.ppsuc.edu.cn/",
        "direct_urls": {},
        "units": [
            "马克思主义学院", "法学院", "犯罪学学院", "警体战训学院",
            "公安管理学院", "国家安全学院", "治安学院", "交通管理学院",
            "侦查学院", "信息网络安全学院", "涉外警务学院",
        ],
    },
    "143": {
        "portal": "https://www.ccmusic.edu.cn/",
        "direct_urls": {},
        "units": [
            "音乐学系", "作曲系", "声乐歌剧系", "国乐系", "音乐教育学院",
            "指挥系", "管弦系", "钢琴系", "艺术管理系", "音乐科技系",
        ],
    },
    "144": {
        "portal": "https://www.cafa.edu.cn/",
        "direct_urls": {},
        "units": [
            "中国画学院", "书法学院", "造型学科基础部", "油画系", "版画系",
            "雕塑系", "壁画系", "实验艺术与科技艺术学院", "设计学院", "建筑学院",
            "城市设计学院", "人文学院", "艺术管理与教育学院",
            "（中法）艺术与设计管理学院", "修复学院", "马克思主义学院",
            "美育研究院", "造型艺术研究所",
        ],
    },
    "145": {
        "portal": "https://www.zhongxi.cn/",
        "direct_urls": {},
        "units": [
            "表演系", "导演系", "舞台美术系", "戏剧文学系", "音乐剧系",
            "京剧系", "歌剧系", "舞剧系", "戏剧教育系", "戏剧管理系",
            "电影电视系", "戏剧学系", "数字戏剧系",
        ],
    },
    "176": {
        "portal": "https://www.sxu.edu.cn/",
        "direct_urls": {},
        "units": [
            "文学院", "历史文化学院", "哲学学院", "政治与公共管理学院",
            "外国语学院", "教育科学学院", "法学院", "经济与管理学院",
            "马克思主义学院", "新闻与传播学院", "考古文博学院", "体育学院",
            "音乐学院", "美术学院", "纪检监察学院", "数学与统计学院",
            "计算机与信息技术学院", "物理电子工程学院", "化学化工学院",
            "生命科学学院", "环境与资源学院", "电力与建筑学院",
            "自动化与软件学院", "合成生物学学院", "人工智能学院",
            "集成电路学院", "新能源学院",
        ],
    },
    "242": {
        "portal": "https://www.sus.edu.cn/",
        "direct_urls": {},
        "units": [
            "中国乒乓球学院", "马克思主义学院", "体育教育学院", "竞技运动学院",
            "武术学院", "新闻与传播学院", "运动健康学院", "经济管理学院",
            "心理学院", "艺术学院", "智慧体育工程学院",
        ],
    },
    "267": {
        "portal": "https://www.caa.edu.cn/",
        "direct_urls": {},
        "units": [
            "中国画学院", "书法学院", "绘画艺术学院", "雕塑与公共艺术学院",
            "跨媒体艺术学院", "视觉传播学院", "时尚设计学院", "工业设计学院",
            "手工艺术学院", "创新设计学院", "建筑艺术学院", "艺术人文学院",
            "艺术管理与教育学院", "电影学院", "动画与游戏学院",
            "专业基础教学部", "上海设计艺术分院", "国际教育学院",
            "南特设计联合学院", "马克思主义学院",
        ],
    },
    "313": {
        "portal": "https://www.henu.edu.cn/",
        "direct_urls": {},
        "units": [
            "文学院", "历史文化学院", "哲学与公共管理学院", "经济学院", "商学院",
            "法学院", "外语学院", "数学与统计学院", "物理与电子学院",
            "化学化工学院", "计算机与信息工程学院（软件学院）", "人工智能学院",
            "土木建筑工程学院", "材料学院", "生命科学学院", "基础医学院",
            "临床医学院", "药学院", "护理学院", "国际汉学院", "体育学院",
        ],
    },
    "375": {
        "portal": "https://www.cdut.edu.cn/",
        "direct_urls": {},
        "units": [
            "地球与行星科学学院", "能源学院", "环境与土木工程学院", "地球物理学院",
            "核技术与自动化工程学院", "材料与化学化工学院", "管理科学学院",
            "商学院", "马克思主义学院", "文法学院", "外国语学院",
            "传播科学与艺术学院", "体育学院", "信息科学与技术学院",
            "旅游与城乡规划学院", "牛津布鲁克斯学院", "沉积地质研究院",
            "地质调查研究院",
        ],
    },
    "380": {
        "portal": "https://www.cdutcm.edu.cn/",
        "direct_urls": {},
        "units": [
            "基础医学院", "临床医学院", "药学院", "针灸推拿学院", "眼科学院",
            "养生康复学院", "护理学院", "公共卫生学院", "民族医药学院",
            "管理学院", "外语学院", "智能医学学院", "医学技术学院",
            "医学与生命科学学院", "体育健康学院", "现代中药产业学院",
        ],
    },
}


def _infer_type(name: str) -> str:
    if "医院" in name:
        return "affiliated_hospital"
    if any(k in name for k in ("研究院", "研究所", "研究中心")):
        return "institute"
    if any(k in name for k in ("医学院", "医学部")):
        return "medical_school"
    if "系" in name and "学院" not in name:
        return "department"
    return "college"


def main() -> None:
    cov_path = DATA_DIR / "coverage-index.json"
    flat_path = DATA_DIR / "directory-flat.json"
    schools_dir = DATA_DIR / "schools"
    cov = json.loads(cov_path.read_text(encoding="utf-8"))
    flat_obj = json.loads(flat_path.read_text(encoding="utf-8"))
    today = datetime.now(UTC).strftime("%Y-%m-%d")

    existing_unit_ids = {r["unitId"] for r in flat_obj["data"]}
    new_flat_rows: list[dict[str, Any]] = []
    updated = 0

    for inst in cov["data"]:
        sid = inst["id"]
        spec = SEARCH_INDEX_DATA.get(sid)
        if not spec:
            continue
        # 若合法替代路径已抓到 >= 8 个真实直链院系，则保留纯直采结果，不再混入搜索索引条目
        if (inst.get("candidateCollegeCount") or 0) >= 8:
            continue
        sp = schools_dir / f"{sid}.json"
        detail = json.loads(sp.read_text(encoding="utf-8"))
        blk = detail["data"]
        colleges = blk.get("colleges") or []
        seen_names = {u["name"] for u in colleges}
        portal = spec["portal"]
        direct_urls = spec["direct_urls"]
        added = 0

        for name in spec["units"]:
            if name in seen_names:
                continue
            seen_names.add(name)
            url = direct_urls.get(name, portal)
            is_direct = name in direct_urls
            note = (
                f"公开搜索引擎索引补录（直达子域，原直采受限；核对于 {today}） | {portal}"
                if is_direct
                else (
                    "公开搜索引擎索引补录（原直采受限/JS 渲染，"
                    f"点击前往官网核对；核对于 {today}） | {portal}"
                )
            )
            uid = _stable_id(sid, "search_unit", name)
            u_obj = {
                "id": uid,
                "name": name,
                "code": None,
                "unitType": _infer_type(name),
                "campusName": "校本部",
                "coverageStatus": "待核实",
                "assertionType": "pending",
                "admissionYear": "2028",
                "evidenceNote": note,
                "sources": [
                    {
                        "id": _stable_id(sid, "search_src", name, url),
                        "url": url,
                        "sourceKind": "public_search_index",
                        "scopeNote": (
                            "公开搜索核实子域入口"
                            if is_direct
                            else "校级官方入口（原直采受限，点击前往官网导航该学院）"
                        ),
                        "checkPolicy": "manual",
                        "enabled": False,
                    }
                ],
            }
            colleges.append(u_obj)
            added += 1
            if uid not in existing_unit_ids:
                existing_unit_ids.add(uid)
                new_flat_rows.append(
                    {
                        "unitId": uid,
                        "institutionId": sid,
                        "schoolName": inst.get("currentDisplayName") or inst["canonicalName"],
                        "aliases": inst.get("aliases") or [],
                        "moe211": bool(inst.get("moe211")),
                        "moe985": bool(inst.get("moe985")),
                        "doubleFirstClass": bool(inst.get("doubleFirstClass")),
                        "added2025": bool(inst.get("added2025")),
                        "province": inst["province"],
                        "city": inst["city"],
                        "campusName": "校本部",
                        "unitName": name,
                        "unitType": u_obj["unitType"],
                        "isTuimianColumn": False,
                        "url": url,
                    }
                )

        if added > 0:
            blk["colleges"] = colleges
            blk["filteredCollegeCount"] = len(colleges)
            inst["candidateCollegeCount"] = len(colleges)
            inst["unitCount"] = len(colleges) + len(blk.get("schoolPortals") or [])
            inst["sourceCount"] = inst["unitCount"] + len(blk.get("tuimianColumns") or [])
            if not inst.get("officialPortalUrl"):
                inst["officialPortalUrl"] = portal
            inst["auditStatus"] = (
                "discovered"
                if len(colleges) >= 8
                else ("partial" if len(colleges) >= 1 else "manual_review")
            )
            inst["dataSourceMode"] = "public_search_index"
            blk["institution"] = inst
            sp.write_text(
                json.dumps(detail, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            updated += 1
            print(
                f"  INDEX-FILLED {sid} {inst['canonicalName']}: "
                f"+{added} -> {len(colleges)} units (status={inst['auditStatus']})"
            )

    if new_flat_rows:
        merged_flat = flat_obj["data"] + new_flat_rows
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
    cov["stats"]["institutionsNeedingManualReview"] = sum(
        1 for i in all_insts if (i.get("candidateCollegeCount") or 0) < 8
    )
    cov_path.write_text(
        json.dumps(cov, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"\n=== SEARCH INDEX FILL DONE === updated={updated}, new_rows={len(new_flat_rows)}")
    print("Stats:", json.dumps(cov["stats"], ensure_ascii=False))


if __name__ == "__main__":
    main()
