"""全量推免资格高校（含 2025 新增 67 所）官方院系与推免入口发现脚本。

设计约束：
- 严格保留 001–112 教育部 211（含 39 所 985）历史基线口径，绝不改写原记录。
- 严格保留 113–132 首批拓展记录（含 113 中国科学院大学及其 173 个校部院系/中科院院属研究所）。
- 对其余全部具备推免资格的高校（133–430，合计去重 430 项 / 折合教育部 433 单位口径 + 1 科研院所）
  礼貌并发抓取官方主站与院系目录页（verify=True，绝不绕过 WAF/403/412/TLS/验证码）。
- 所有域名来自 SVGLOGO / Chinese_Universities(582) / 官方搜索核验，绝不编造链接。
"""

from __future__ import annotations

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
from app.expand_non211 import (
    EXT_NOISE_RE,
    EXT_UNIT_NAME_RE,
    _clean_unit_name,
    _polite_fetch_utf8_first,
    _stable_id,
)

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"
SEEDS_DIR = Path(__file__).resolve().parent.parent / "seeds"
SCRATCH_DIR = Path(
    r"C:\Users\赵航\.gemini\antigravity\brain\4949c206-5e84-4c01-bf72-4164e2543205\scratch"
)
TIMEOUT_SECONDS = 12.0
MAX_WORKERS = 14

# 教育部办公厅《教学厅函〔2025〕20号》（2025年8月）新增备案的 67 所推免资格高校
ADDED_2025_NAMES: set[str] = {
    "北京电子科技学院", "北京物资学院", "北京联合大学", "北京第二外国语学院",
    "天津职业技术师范大学", "天津美术学院",
    "河北地质大学", "河北科技大学", "河北北方学院",
    "内蒙古医科大学", "内蒙古民族大学",
    "辽宁石油化工大学", "沈阳体育学院", "沈阳音乐学院", "大连大学",
    "北华大学", "长春师范大学",
    "齐齐哈尔大学", "哈尔滨体育学院",
    "上海电力大学", "上海应用技术大学", "上海工程技术大学", "海军军医大学",
    "常州大学", "南京财经大学", "苏州科技大学",
    "浙江农林大学", "浙江财经大学", "西湖大学", "宁波诺丁汉大学",
    "皖南医科大学", "皖南医学院", "安徽建筑大学",
    "闽南师范大学",
    "东华理工大学", "景德镇陶瓷大学",
    "齐鲁工业大学", "青岛农业大学", "山东第一医科大学",
    "郑州轻工业大学", "河南医药大学",
    "武汉纺织大学", "武汉轻工大学", "江汉大学",
    "湖南工商大学",
    "广东药科大学", "广州美术学院", "广东财经大学", "佛山大学", "香港中文大学（深圳）",
    "桂林医科大学", "广西民族大学",
    "海南医科大学",
    "四川美术学院", "陆军军医大学",
    "成都信息工程大学", "四川音乐学院", "成都大学",
    "贵州民族大学",
    "云南中医药大学",
    "西藏农牧大学",
    "陕西中医药大学", "西安邮电大学", "空军军医大学",
    "兰州财经大学",
    "北方民族大学",
    "塔里木大学", "喀什大学",
}

# 经官方搜索核验的特色高校主域名表（补齐 582 综合榜未覆盖的医药/财经/政法/语言/艺术/体育/民族院校）
VERIFIED_DOMAINS: dict[str, str] = {
    "北京工商大学": "btbu.edu.cn",
    "北京服装学院": "bift.edu.cn",
    "北京语言大学": "blcu.edu.cn",
    "首都经济贸易大学": "cueb.edu.cn",
    "中国人民公安大学": "ppsuc.edu.cn",
    "中国音乐学院": "ccmusic.edu.cn",
    "北京电影学院": "bfa.edu.cn",
    "北京物资学院": "bwu.edu.cn",
    "北京第二外国语学院": "bisu.edu.cn",
    "天津中医药大学": "tjutcm.edu.cn",
    "天津外国语大学": "tjfsu.edu.cn",
    "天津商业大学": "tjcu.edu.cn",
    "天津财经大学": "tjufe.edu.cn",
    "天津体育学院": "tjus.edu.cn",
    "天津美术学院": "tjarts.edu.cn",
    "河北医科大学": "hebmu.edu.cn",
    "河北经贸大学": "hueb.edu.cn",
    "河北中医药大学": "hebcm.edu.cn",
    "河北地质大学": "hgu.edu.cn",
    "河北北方学院": "hebeinu.edu.cn",
    "山西医科大学": "sxmu.edu.cn",
    "山西中医药大学": "sxtcm.edu.cn",
    "内蒙古医科大学": "immu.edu.cn",
    "大连医科大学": "dmu.edu.cn",
    "辽宁中医药大学": "lnutcm.edu.cn",
    "沈阳药科大学": "syphu.edu.cn",
    "大连外国语大学": "dlufl.edu.cn",
    "东北财经大学": "dufe.edu.cn",
    "沈阳体育学院": "syty.edu.cn",
    "沈阳音乐学院": "sycm.edu.cn",
    "鲁迅美术学院": "lumei.edu.cn",
    "长春中医药大学": "ccucm.edu.cn",
    "吉林财经大学": "jlufe.edu.cn",
    "哈尔滨医科大学": "hrbmu.edu.cn",
    "黑龙江中医药大学": "hljucm.net",
    "哈尔滨体育学院": "hrbipe.edu.cn",
    "上海对外经贸大学": "suibe.edu.cn",
    "华东政法大学": "ecupl.edu.cn",
    "上海体育大学": "sus.edu.cn",
    "徐州医科大学": "xzhmu.edu.cn",
    "南京财经大学": "nufe.edu.cn",
    "南京体育学院": "nsi.edu.cn",
    "南京艺术学院": "nua.edu.cn",
    "温州医科大学": "wmu.edu.cn",
    "浙江中医药大学": "zcmu.edu.cn",
    "浙江工商大学": "zjgsu.edu.cn",
    "浙江财经大学": "zufe.edu.cn",
    "安徽医科大学": "ahmu.edu.cn",
    "蚌埠医科大学": "bbmu.edu.cn",
    "皖南医科大学": "wnmu.edu.cn",
    "安徽中医药大学": "ahtcm.edu.cn",
    "安徽财经大学": "aufe.edu.cn",
    "福建医科大学": "fjmu.edu.cn",
    "福建中医药大学": "fjtcm.edu.cn",
    "江西中医药大学": "jxutcm.edu.cn",
    "江西财经大学": "jxufe.edu.cn",
    "山东第一医科大学": "sdfmu.edu.cn",
    "山东中医药大学": "sdutcm.edu.cn",
    "山东财经大学": "sdufe.edu.cn",
    "山东艺术学院": "sdca.edu.cn",
    "河南中医药大学": "hactcm.edu.cn",
    "河南财经政法大学": "huel.edu.cn",
    "河南医药大学": "xxmu.edu.cn",
    "武汉体育学院": "whsu.edu.cn",
    "湖南中医药大学": "hnucm.edu.cn",
    "湖南工商大学": "hutb.edu.cn",
    "广州医科大学": "gzhmu.edu.cn",
    "广东药科大学": "gdpu.edu.cn",
    "广州美术学院": "gzarts.edu.cn",
    "广东财经大学": "gdufe.edu.cn",
    "广东外语外贸大学": "gdufs.edu.cn",
    "佛山大学": "fosu.edu.cn",
    "香港中文大学（深圳）": "cuhk.edu.cn",
    "广西医科大学": "gxmu.edu.cn",
    "广西中医药大学": "gxtcmu.edu.cn",
    "桂林医科大学": "glmu.edu.cn",
    "广西艺术学院": "gxau.edu.cn",
    "广西民族大学": "gxmzu.edu.cn",
    "海南医科大学": "muhn.edu.cn",
    "重庆医科大学": "cqmu.edu.cn",
    "四川外国语大学": "sisu.edu.cn",
    "西南政法大学": "swupl.edu.cn",
    "四川美术学院": "scfai.edu.cn",
    "陆军军医大学": "tmmu.edu.cn",
    "西南医科大学": "swmu.edu.cn",
    "成都中医药大学": "cdutcm.edu.cn",
    "成都体育学院": "cdsu.edu.cn",
    "四川音乐学院": "sccm.edu.cn",
    "贵州医科大学": "gmc.edu.cn",
    "遵义医科大学": "zmu.edu.cn",
    "贵州中医药大学": "gzy.edu.cn",
    "贵州民族大学": "gzmu.edu.cn",
    "昆明医科大学": "kmmu.edu.cn",
    "云南中医药大学": "ynucm.edu.cn",
    "云南财经大学": "ynufe.edu.cn",
    "云南民族大学": "ynmu.edu.cn",
    "西藏民族大学": "xzmu.edu.cn",
    "西藏农牧大学": "xza.edu.cn",
    "陕西中医药大学": "sntcm.edu.cn",
    "西安外国语大学": "xisu.edu.cn",
    "西北政法大学": "nwupl.edu.cn",
    "西安美术学院": "xafa.edu.cn",
    "西安邮电大学": "xupt.edu.cn",
    "甘肃中医药大学": "gszy.edu.cn",
    "兰州财经大学": "lzufe.edu.cn",
    "西北民族大学": "xbmu.edu.cn",
    "青海民族大学": "qhmu.edu.cn",
    "宁夏医科大学": "nxmu.edu.cn",
    "北方民族大学": "nmu.edu.cn",
    "新疆医科大学": "xjmu.edu.cn",
    "新疆财经大学": "xjufe.edu.cn",
}

RENAME_ALIASES: dict[str, tuple[list[str], str]] = {
    "河南医药大学": (["新乡医学院", "河医大", "XXMU"], "2025年6月由新乡医学院更名，沿用原域名。"),
    "皖南医科大学": (["皖南医学院", "皖医", "WNMU"], "由皖南医学院更名。"),
    "蚌埠医科大学": (["蚌埠医学院", "蚌医", "BBMU"], "由蚌埠医学院更名。"),
    "桂林医科大学": (["桂林医学院", "桂医", "GLMU"], "由桂林医学院更名。"),
    "佛山大学": (["佛山科学技术学院", "佛大", "FOSU"], "由佛山科学技术学院更名。"),
    "西藏农牧大学": (["西藏农牧学院"], "由西藏农牧学院更名。"),
    "上海体育大学": (["上海体育学院", "上体"], "由上海体育学院更名。"),
    "陆军军医大学": (
        ["第三军医大学", "陆医大", "TMMU"],
        "2025年新增备案；核对当年地方生/军人报考资格说明。",
    ),
    "香港中文大学（深圳）": (
        ["港中大深圳", "港中文深圳", "CUHK-SZ"],
        "2025年新增备案；研究生招生方式以官网公告为准。",
    ),
    "宁波诺丁汉大学": (["宁诺", "UNNC"], "2025年新增备案；中外合作办学高校，以官网公告为准。"),
    "贵州中医药大学": (["贵阳中医学院"], "由贵阳中医学院更名。"),
    "遵义医科大学": (["遵义医学院"], "由遵义医学院更名。"),
    "山东第一医科大学": (["泰山医学院", "山一大"], "2025年新增备案；与山东省医学科学院科教融合。"),
    "海南医科大学": (["海南医学院", "海医"], "2025年新增备案；由海南医学院更名。"),
    "河北中医药大学": (["河北中医学院"], "由河北中医学院更名。"),
    "湖南工商大学": (["湖南商学院"], "2025年新增备案；由湖南商学院更名。"),
}

# 全国其余 298 所推免资格高校（含 2025 新增备案，剔除 001–132 已有学校）
CHSI_REMAINING: list[tuple[str, str]] = [
    ("北京", "北方工业大学"), ("北京", "北京工商大学"), ("北京", "北京服装学院"),
    ("北京", "北京建筑大学"), ("北京", "首都师范大学"), ("北京", "北京语言大学"),
    ("北京", "首都经济贸易大学"), ("北京", "中国人民公安大学"), ("北京", "国际关系学院"),
    ("北京", "北京信息科技大学"), ("北京", "中国音乐学院"), ("北京", "中央美术学院"),
    ("北京", "中央戏剧学院"), ("北京", "北京电影学院"), ("北京", "北京电子科技学院"),
    ("北京", "北京物资学院"), ("北京", "北京联合大学"), ("北京", "北京第二外国语学院"),
    ("天津", "天津科技大学"), ("天津", "天津工业大学"), ("天津", "中国民航大学"),
    ("天津", "天津理工大学"), ("天津", "天津中医药大学"), ("天津", "天津师范大学"),
    ("天津", "天津外国语大学"), ("天津", "天津商业大学"), ("天津", "天津财经大学"),
    ("天津", "天津体育学院"), ("天津", "天津职业技术师范大学"), ("天津", "天津美术学院"),
    ("河北", "河北大学"), ("河北", "河北工程大学"), ("河北", "华北理工大学"),
    ("河北", "河北农业大学"), ("河北", "河北医科大学"), ("河北", "河北师范大学"),
    ("河北", "石家庄铁道大学"), ("河北", "燕山大学"), ("河北", "河北经贸大学"),
    ("河北", "河北中医药大学"), ("河北", "河北地质大学"), ("河北", "河北科技大学"),
    ("河北", "河北北方学院"),
    ("山西", "山西大学"), ("山西", "太原科技大学"), ("山西", "中北大学"),
    ("山西", "山西农业大学"), ("山西", "山西医科大学"), ("山西", "山西师范大学"),
    ("山西", "山西财经大学"), ("山西", "山西中医药大学"),
    ("内蒙古", "内蒙古科技大学"), ("内蒙古", "内蒙古工业大学"), ("内蒙古", "内蒙古农业大学"),
    ("内蒙古", "内蒙古医科大学"), ("内蒙古", "内蒙古师范大学"), ("内蒙古", "内蒙古民族大学"),
    ("辽宁", "沈阳工业大学"), ("辽宁", "沈阳航空航天大学"), ("辽宁", "辽宁科技大学"),
    ("辽宁", "辽宁工程技术大学"), ("辽宁", "辽宁石油化工大学"), ("辽宁", "沈阳化工大学"),
    ("辽宁", "大连交通大学"), ("辽宁", "大连工业大学"), ("辽宁", "沈阳建筑大学"),
    ("辽宁", "沈阳农业大学"), ("辽宁", "大连海洋大学"), ("辽宁", "大连医科大学"),
    ("辽宁", "辽宁中医药大学"), ("辽宁", "沈阳药科大学"), ("辽宁", "辽宁师范大学"),
    ("辽宁", "沈阳师范大学"), ("辽宁", "渤海大学"), ("辽宁", "大连外国语大学"),
    ("辽宁", "东北财经大学"), ("辽宁", "沈阳体育学院"), ("辽宁", "沈阳音乐学院"),
    ("辽宁", "鲁迅美术学院"), ("辽宁", "大连大学"),
    ("吉林", "长春理工大学"), ("吉林", "东北电力大学"), ("吉林", "长春工业大学"),
    ("吉林", "吉林农业大学"), ("吉林", "长春中医药大学"), ("吉林", "北华大学"),
    ("吉林", "吉林师范大学"), ("吉林", "长春师范大学"), ("吉林", "吉林财经大学"),
    ("黑龙江", "黑龙江大学"), ("黑龙江", "哈尔滨理工大学"), ("黑龙江", "黑龙江科技大学"),
    ("黑龙江", "东北石油大学"), ("黑龙江", "佳木斯大学"), ("黑龙江", "黑龙江八一农垦大学"),
    ("黑龙江", "哈尔滨医科大学"), ("黑龙江", "黑龙江中医药大学"), ("黑龙江", "哈尔滨师范大学"),
    ("黑龙江", "齐齐哈尔大学"), ("黑龙江", "哈尔滨体育学院"),
    ("上海", "上海理工大学"), ("上海", "上海海事大学"), ("上海", "上海电力大学"),
    ("上海", "上海应用技术大学"), ("上海", "上海海洋大学"), ("上海", "上海中医药大学"),
    ("上海", "上海师范大学"), ("上海", "上海对外经贸大学"), ("上海", "华东政法大学"),
    ("上海", "上海体育大学"), ("上海", "上海音乐学院"), ("上海", "上海工程技术大学"),
    ("江苏", "江苏科技大学"), ("江苏", "南京工业大学"), ("江苏", "常州大学"),
    ("江苏", "南京林业大学"), ("江苏", "江苏大学"), ("江苏", "南通大学"),
    ("江苏", "徐州医科大学"), ("江苏", "南京中医药大学"), ("江苏", "江苏师范大学"),
    ("江苏", "南京财经大学"), ("江苏", "南京体育学院"), ("江苏", "南京艺术学院"),
    ("江苏", "苏州科技大学"), ("江苏", "扬州大学"),
    ("浙江", "浙江工业大学"), ("浙江", "浙江理工大学"), ("浙江", "浙江农林大学"),
    ("浙江", "温州医科大学"), ("浙江", "浙江中医药大学"), ("浙江", "浙江师范大学"),
    ("浙江", "杭州师范大学"), ("浙江", "浙江工商大学"), ("浙江", "中国美术学院"),
    ("浙江", "浙江财经大学"), ("浙江", "宁波诺丁汉大学"),
    ("安徽", "安徽工业大学"), ("安徽", "安徽理工大学"), ("安徽", "安徽农业大学"),
    ("安徽", "安徽医科大学"), ("安徽", "蚌埠医科大学"), ("安徽", "皖南医科大学"),
    ("安徽", "安徽中医药大学"), ("安徽", "安徽师范大学"), ("安徽", "安徽财经大学"),
    ("安徽", "安徽建筑大学"),
    ("福建", "华侨大学"), ("福建", "福建农林大学"), ("福建", "集美大学"),
    ("福建", "福建医科大学"), ("福建", "福建中医药大学"), ("福建", "福建师范大学"),
    ("福建", "闽南师范大学"),
    ("江西", "华东交通大学"), ("江西", "东华理工大学"), ("江西", "南昌航空大学"),
    ("江西", "江西理工大学"), ("江西", "景德镇陶瓷大学"), ("江西", "江西农业大学"),
    ("江西", "江西中医药大学"), ("江西", "江西师范大学"), ("江西", "江西财经大学"),
    ("山东", "山东科技大学"), ("山东", "青岛科技大学"), ("山东", "济南大学"),
    ("山东", "青岛理工大学"), ("山东", "山东建筑大学"), ("山东", "齐鲁工业大学"),
    ("山东", "山东理工大学"), ("山东", "山东农业大学"), ("山东", "青岛农业大学"),
    ("山东", "山东第一医科大学"), ("山东", "山东中医药大学"), ("山东", "山东师范大学"),
    ("山东", "曲阜师范大学"), ("山东", "聊城大学"), ("山东", "山东财经大学"),
    ("山东", "山东艺术学院"), ("山东", "青岛大学"),
    ("河南", "河南大学"), ("河南", "河南理工大学"), ("河南", "河南工业大学"),
    ("河南", "河南科技大学"), ("河南", "河南农业大学"), ("河南", "河南中医药大学"),
    ("河南", "河南师范大学"), ("河南", "河南财经政法大学"), ("河南", "华北水利水电大学"),
    ("河南", "郑州轻工业大学"), ("河南", "河南医药大学"),
    ("湖北", "武汉科技大学"), ("湖北", "长江大学"), ("湖北", "武汉工程大学"),
    ("湖北", "武汉纺织大学"), ("湖北", "武汉轻工大学"), ("湖北", "湖北工业大学"),
    ("湖北", "湖北中医药大学"), ("湖北", "湖北大学"), ("湖北", "中南民族大学"),
    ("湖北", "武汉体育学院"), ("湖北", "江汉大学"), ("湖北", "三峡大学"),
    ("湖南", "吉首大学"), ("湖南", "湖南科技大学"), ("湖南", "长沙理工大学"),
    ("湖南", "湖南农业大学"), ("湖南", "中南林业科技大学"), ("湖南", "湖南中医药大学"),
    ("湖南", "南华大学"), ("湖南", "湖南工商大学"),
    ("广东", "汕头大学"), ("广东", "广东海洋大学"), ("广东", "广州医科大学"),
    ("广东", "广州中医药大学"), ("广东", "广东药科大学"), ("广东", "广州美术学院"),
    ("广东", "广东财经大学"), ("广东", "广州大学"), ("广东", "五邑大学"),
    ("广东", "广东工业大学"), ("广东", "广东外语外贸大学"), ("广东", "佛山大学"),
    ("广东", "香港中文大学（深圳）"),
    ("广西", "桂林电子科技大学"), ("广西", "桂林理工大学"), ("广西", "广西医科大学"),
    ("广西", "广西中医药大学"), ("广西", "桂林医科大学"), ("广西", "广西师范大学"),
    ("广西", "广西艺术学院"), ("广西", "广西民族大学"),
    ("海南", "海南师范大学"), ("海南", "海南医科大学"),
    ("重庆", "重庆交通大学"), ("重庆", "重庆医科大学"), ("重庆", "重庆师范大学"),
    ("重庆", "四川外国语大学"), ("重庆", "西南政法大学"), ("重庆", "四川美术学院"),
    ("重庆", "陆军军医大学"),
    ("四川", "西南石油大学"), ("四川", "成都理工大学"), ("四川", "西南科技大学"),
    ("四川", "成都信息工程大学"), ("四川", "西华大学"), ("四川", "西南医科大学"),
    ("四川", "成都中医药大学"), ("四川", "四川师范大学"), ("四川", "西华师范大学"),
    ("四川", "成都体育学院"), ("四川", "四川音乐学院"), ("四川", "西南民族大学"),
    ("四川", "成都大学"),
    ("贵州", "贵州医科大学"), ("贵州", "遵义医科大学"), ("贵州", "贵州中医药大学"),
    ("贵州", "贵州师范大学"), ("贵州", "贵州民族大学"),
    ("云南", "昆明理工大学"), ("云南", "云南农业大学"), ("云南", "西南林业大学"),
    ("云南", "昆明医科大学"), ("云南", "云南中医药大学"), ("云南", "云南师范大学"),
    ("云南", "云南财经大学"), ("云南", "云南民族大学"),
    ("西藏", "西藏民族大学"), ("西藏", "西藏农牧大学"),
    ("陕西", "西安理工大学"), ("陕西", "西安工业大学"), ("陕西", "西安建筑科技大学"),
    ("陕西", "西安科技大学"), ("陕西", "西安石油大学"), ("陕西", "陕西科技大学"),
    ("陕西", "西安工程大学"), ("陕西", "陕西中医药大学"), ("陕西", "延安大学"),
    ("陕西", "西安外国语大学"), ("陕西", "西北政法大学"), ("陕西", "西安美术学院"),
    ("陕西", "西安邮电大学"),
    ("甘肃", "兰州理工大学"), ("甘肃", "兰州交通大学"), ("甘肃", "甘肃农业大学"),
    ("甘肃", "甘肃中医药大学"), ("甘肃", "西北师范大学"), ("甘肃", "兰州财经大学"),
    ("甘肃", "西北民族大学"),
    ("青海", "青海师范大学"), ("青海", "青海民族大学"),
    ("宁夏", "宁夏医科大学"), ("宁夏", "北方民族大学"),
    ("新疆", "塔里木大学"), ("新疆", "新疆农业大学"), ("新疆", "新疆医科大学"),
    ("新疆", "新疆师范大学"), ("新疆", "喀什大学"), ("新疆", "新疆财经大学"),
]


def _extract_root_domain(url: str) -> str:
    host = (urlparse(url).hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    return host


def _load_reference_maps() -> tuple[dict[str, dict[str, Any]], dict[str, str], dict[str, str]]:
    uni_rows = [
        json.loads(line)
        for line in (SCRATCH_DIR / "universities.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    by_name = {u["name"]: u for u in uni_rows}

    u582: dict[str, str] = {}
    raw = (SCRATCH_DIR / "chinese_unis_582.json").read_text(encoding="utf-8")
    dec = json.JSONDecoder()
    pos = 0
    while pos < len(raw):
        while pos < len(raw) and raw[pos].isspace():
            pos += 1
        if pos >= len(raw):
            break
        obj, pos = dec.raw_decode(raw, pos)
        name = (obj.get("name") or "").strip()
        link = (obj.get("link") or "").strip()
        if name and link.startswith("http"):
            u582[name] = link

    svg_idx = json.loads((SCRATCH_DIR / "svglogo_index.json").read_text(encoding="utf-8"))
    svg_urls = {
        x["title"]: x["url"]
        for x in svg_idx
        if x.get("category") == "大学校徽" and (x.get("url") or "").startswith("http")
    }
    return by_name, u582, svg_urls


def _host_allowed(href: str, root_domain: str, text: str) -> bool:
    parsed = urlparse(href)
    if parsed.scheme not in {"http", "https"}:
        return False
    host = (parsed.hostname or "").lower()
    if not host:
        return False
    if host == root_domain or host.endswith(f".{root_domain}"):
        return True
    if "医院" in text and (host.endswith(".cn") or host.endswith(".com")):
        return True
    return False


def _discover_one(cfg: dict[str, Any]) -> dict[str, Any]:
    sid = cfg["id"]
    root_domain = cfg["rootDomain"]
    homepage = cfg["homepage"]
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9",
    }
    record: dict[str, Any] = {
        "institution_id": sid,
        "school_name": cfg["canonicalName"],
        "root_domain": root_domain,
        "homepage": homepage,
        "grad_portal": None,
        "tuimian_columns": [],
        "units": [],
        "errors": [],
    }
    seen_names: set[str] = set()
    seen_urls: set[str] = set()
    seen_tm: set[str] = set()
    dir_candidates: list[str] = []
    grad_candidates: list[str] = []

    with httpx.Client(
        timeout=TIMEOUT_SECONDS,
        follow_redirects=True,
        verify=True,
        headers=headers,
    ) as client:
        st, final_url, html, err = _polite_fetch_utf8_first(client, homepage)
        if not html or not final_url:
            alt = f"https://www.{root_domain}/" if "://www." not in homepage else f"https://{root_domain}/"
            if alt != homepage:
                st, final_url, html, err2 = _polite_fetch_utf8_first(client, alt)
                if not html:
                    record["errors"].append(f"{homepage}:{err or err2}")
            else:
                record["errors"].append(f"{homepage}:{err}")

        if html and final_url:
            record["homepage"] = final_url
            links = _parse_links(final_url, html)
            for text, href in links:
                if not _host_allowed(href, root_domain, text):
                    continue
                if (
                    re.search(r"(研究生院|研究生招生|研招|研究生处|研究生部)", text)
                    and len(grad_candidates) < 2
                ):
                    if href not in grad_candidates:
                        grad_candidates.append(href)
                if (
                    TUIMIAN_LINK_RE.search(text)
                    and href not in seen_tm
                    and len(record["tuimian_columns"]) < 6
                    and not re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", urlparse(href).path)
                ):
                    seen_tm.add(href)
                    record["tuimian_columns"].append(
                        {"label": _clean_unit_name(text), "url": href, "found_on": final_url}
                    )
                if (
                    (DIR_LINK_RE.search(text) or bool(DIR_PATH_RE.search(urlparse(href).path)))
                    and href not in dir_candidates
                    and href != final_url
                ):
                    dir_candidates.append(href)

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
                    record["units"].append(
                        {
                            "name": clean,
                            "url": href,
                            "found_on": final_url,
                            "unit_type": _infer_unit_type(clean),
                        }
                    )

            if grad_candidates:
                record["grad_portal"] = grad_candidates[0]

            # 最多跟进 1 个研究生院页 + 2 个院系目录页（礼貌轻量，全量快速完成）
            follow_urls: list[str] = []
            if grad_candidates:
                follow_urls.append(grad_candidates[0])
            dir_candidates.sort(
                key=lambda u: (
                    0 if DIR_PATH_RE.search(urlparse(u).path) else 1,
                    len(urlparse(u).path),
                )
            )
            for u in dir_candidates:
                if u not in follow_urls and len(follow_urls) < 3:
                    follow_urls.append(u)

            for furl in follow_urls:
                _, f_final, f_html, _ = _polite_fetch_utf8_first(client, furl)
                if not f_html or not f_final:
                    continue
                for text, href in _parse_links(f_final, f_html):
                    if not _host_allowed(href, root_domain, text):
                        continue
                    if (
                        TUIMIAN_LINK_RE.search(text)
                        and href not in seen_tm
                        and len(record["tuimian_columns"]) < 6
                        and not re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", urlparse(href).path)
                    ):
                        seen_tm.add(href)
                        record["tuimian_columns"].append(
                            {"label": _clean_unit_name(text), "url": href, "found_on": f_final}
                        )
                    clean = _clean_unit_name(text)
                    if (
                        2 <= len(clean) <= 32
                        and EXT_UNIT_NAME_RE.search(clean)
                        and not EXT_NOISE_RE.search(clean)
                        and not re.search(r"/\d{4}[/-]\d{2}[/-]\d{2}/", urlparse(href).path)
                        and not urlparse(href).path.lower().endswith(
                            (".pdf", ".doc", ".docx", ".xls")
                        )
                        and clean not in seen_names
                        and href not in seen_urls
                    ):
                        seen_names.add(clean)
                        seen_urls.add(href)
                        record["units"].append(
                            {
                                "name": clean,
                                "url": href,
                                "found_on": f_final,
                                "unit_type": _infer_unit_type(clean),
                            }
                        )
    return record


def _infer_group(name: str, is_dfc: bool) -> str:
    if is_dfc:
        return "double_first_class"
    if re.search(r"(医科|医学|中医|药科|药学)", name):
        return "medical"
    return "tuimian_non211"


def main() -> None:
    by_name, u582, svg_urls = _load_reference_maps()
    cov_path = DATA_DIR / "coverage-index.json"
    flat_path = DATA_DIR / "directory-flat.json"
    schools_dir = DATA_DIR / "schools"

    cov = json.loads(cov_path.read_text(encoding="utf-8"))
    flat = json.loads(flat_path.read_text(encoding="utf-8"))

    # 保留 001–132（先给它们补上 tuimianEligible / added2025 字段）
    base_and_first20 = [i for i in cov["data"] if int(i["id"]) <= 132]
    existing_names = {i["canonicalName"] for i in base_and_first20}
    for inst in base_and_first20:
        name = inst["canonicalName"]
        if inst["id"] == "116":
            inst["tuimianEligible"] = False
            inst["tuimianReceiverOnly"] = True
        else:
            inst["tuimianEligible"] = True
        if name in ADDED_2025_NAMES or (inst.get("id") in {"050", "107"}):
            inst["added2025"] = True
        if int(inst["id"]) <= 112:
            inst["doubleFirstClass"] = True

    base_flat = [r for r in flat["data"] if int(r["institutionId"]) <= 132]
    inst_by_id = {i["id"]: i for i in base_and_first20}
    for r in base_flat:
        ref = inst_by_id.get(r["institutionId"])
        if ref:
            r["moe211"] = bool(ref.get("moe211"))
            r["doubleFirstClass"] = bool(ref.get("doubleFirstClass"))
            r["added2025"] = bool(ref.get("added2025"))

    configs: list[dict[str, Any]] = []
    next_id = 133
    skipped_dups: list[str] = []
    missing_domains: list[str] = []

    for prov, name in CHSI_REMAINING:
        if name in existing_names:
            skipped_dups.append(name)
            continue
        existing_names.add(name)

        meta = by_name.get(name, {})
        loc = (meta.get("location") or "").replace("市", "").strip()
        city = loc or prov
        is_dfc = bool(meta.get("isDoubleFirstClass"))
        raw_url = svg_urls.get(name) or u582.get(name)
        if raw_url:
            root_domain = _extract_root_domain(raw_url)
            homepage = raw_url.replace("http://", "https://", 1)
        elif name in VERIFIED_DOMAINS:
            root_domain = VERIFIED_DOMAINS[name]
            homepage = f"https://www.{root_domain}/"
        else:
            missing_domains.append(name)
            continue

        aliases, note = RENAME_ALIASES.get(name, ([], ""))
        added_2025 = name in ADDED_2025_NAMES
        if added_2025 and not note:
            note = "2025年教育部《教学厅函〔2025〕20号》新增备案推免资格高校。"

        configs.append(
            {
                "id": f"{next_id:03d}",
                "canonicalName": name,
                "aliases": aliases,
                "province": prov,
                "city": city,
                "doubleFirstClass": is_dfc,
                "added2025": added_2025,
                "expansionGroup": _infer_group(name, is_dfc),
                "rootDomain": root_domain,
                "homepage": homepage,
                "note": note,
            }
        )
        next_id += 1

    print(
        f"Prepared {len(configs)} schools (skipped_dups={skipped_dups}, "
        f"missing_domains={missing_domains})"
    )

    results: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        futs = {pool.submit(_discover_one, c): c for c in configs}
        done_count = 0
        for fut in as_completed(futs):
            c = futs[fut]
            rec = fut.result()
            results[c["id"]] = rec
            done_count += 1
            if done_count % 30 == 0 or done_count == len(configs):
                ok = sum(1 for r in results.values() if r["units"])
                print(f"Progress {done_count}/{len(configs)} (with>=1 unit: {ok})")

    SEEDS_DIR.mkdir(parents=True, exist_ok=True)
    (SEEDS_DIR / "discovered_all_tuimian.json").write_text(
        json.dumps(
            {"generatedAt": datetime.now(UTC).isoformat(), "results": results},
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    today = datetime.now(UTC).strftime("%Y-%m-%d")
    new_insts: list[dict[str, Any]] = []
    new_flat: list[dict[str, Any]] = []

    for cfg in configs:
        sid = cfg["id"]
        rec = results[sid]
        units = rec["units"]
        tm_cols = rec["tuimian_columns"]
        if len(units) >= 8:
            audit_status = "discovered"
        elif len(units) >= 1:
            audit_status = "partial"
        else:
            audit_status = "manual_review"

        portal_url = rec["grad_portal"] or rec["homepage"]
        tuimian_sources = [
            {
                "id": _stable_id(sid, "tuimian", c["url"]),
                "url": c["url"],
                "sourceKind": "html_list",
                "scopeNote": f"推免/夏令营候选栏目：{c['label']}（来源页：{c['found_on']}）",
                "checkPolicy": "manual",
                "enabled": False,
            }
            for c in tm_cols
        ]
        school_portal_unit = {
            "id": _stable_id(sid, "portal", portal_url),
            "name": "研究生院 / 学校官网入口",
            "code": None,
            "unitType": "graduate_school",
            "campusName": "校本部",
            "coverageStatus": "待核实",
            "assertionType": "pending",
            "admissionYear": "2028",
            "evidenceNote": f"官方入口（自动核对记录于 {today}） | {portal_url}",
            "sources": [
                {
                    "id": _stable_id(sid, "portal_src", portal_url),
                    "url": portal_url,
                    "sourceKind": "html_list",
                    "scopeNote": "校级官网/研究生院入口，具体推免与夏令营通知以官网为准。",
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
                "unitType": u["unit_type"],
                "campusName": "校本部",
                "coverageStatus": "待核实",
                "assertionType": "pending",
                "admissionYear": "2028",
                "evidenceNote": f"官网公开名录自动发现候选单元（抓取于 {today}） | {u['found_on']}",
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
            "tuimianEligible": True,
            "added2025": cfg["added2025"],
            "expansionGroup": cfg["expansionGroup"],
            "needsMultiCampusCheck": False,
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
            "campusNotes": [{"name": "校本部", "city": cfg["city"], "note": ""}],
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
                    "added2025": cfg["added2025"],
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
                    "added2025": cfg["added2025"],
                    "province": cfg["province"],
                    "city": cfg["city"],
                    "campusName": "校本部",
                    "unitName": u["name"],
                    "unitType": u["unitType"],
                    "isTuimianColumn": False,
                    "url": u["sources"][0]["url"] if u["sources"] else None,
                }
            )

    all_insts = base_and_first20 + new_insts
    all_flat = base_flat + new_flat

    base112 = [i for i in all_insts if int(i["id"]) <= 112]
    provinces = sorted(
        {
            part.strip()
            for inst in all_insts
            for part in inst["province"].split("/")
            if part.strip()
        }
    )
    stats = dict(cov["stats"])
    stats["total211"] = len(base112)
    stats["total985"] = sum(1 for i in base112 if i.get("moe985"))
    stats["only211"] = stats["total211"] - stats["total985"]
    stats["totalExpandedNon211"] = len(all_insts) - len(base112)
    stats["totalDoubleFirstClass"] = sum(1 for i in all_insts if i.get("doubleFirstClass"))
    stats["totalAdded2025"] = sum(1 for i in all_insts if i.get("added2025"))
    stats["totalCatalog"] = len(all_insts)
    stats["multiCampusFlagged"] = sum(1 for i in all_insts if i.get("needsMultiCampusCheck"))
    stats["renameFlagged"] = sum(1 for i in base112 if i.get("renameNote"))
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

    print("\n=== ALL TUIMIAN DISCOVERY COMPLETE ===")
    print("Stats:", json.dumps(stats, ensure_ascii=False))
    print(
        f"New 298 batch: discovered={sum(1 for i in new_insts if i['auditStatus']=='discovered')}, "
        f"partial={sum(1 for i in new_insts if i['auditStatus']=='partial')}, "
        f"manual_review={sum(1 for i in new_insts if i['auditStatus']=='manual_review')}"
    )


if __name__ == "__main__":
    main()
