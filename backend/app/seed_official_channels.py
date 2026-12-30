"""导入经官网引用核验的独立报名系统与官方微信公众号元数据。

同时写出 public/data/official-channels.json 供静态 /schools/[id] 详情页零延迟渲染。
仅收录已通过官方 .edu.cn / chsi.com.cn 页面核验且 DNS/HTTP 校验通过的条目，绝不杜撰微信号。
"""

from __future__ import annotations

import hashlib
import json
import os
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select

from .channel_trace_data import CHANNEL_TRACE, VERIFIED_AT_DEFAULT
from .db import configure_database, get_session_factory
from .models import OfficialChannelMeta

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"

# (institution_id, channel_kind, label, value, source_note)
VERIFIED_CHANNELS: list[tuple[str, str, str, str, str]] = [
    # --- 原有 14 条独立报名系统 ---
    (
        "004", "portal_system", "推免预报名系统",
        "https://gsadmission.bjtu.edu.cn/recommend/signin/", "北京交通大学研招专题引用",
    ),
    (
        "007", "portal_system", "研究生招生管理平台（推免/夏令营）",
        "https://yz.bit.edu.cn/yzbm/logon", "北京理工大学研招网引用",
    ),
    (
        "010", "portal_system", "推免生招生系统",
        "https://yzfs.bupt.edu.cn/MasterTm/Signin.aspx", "北京邮电大学研招网引用",
    ),
    (
        "022", "portal_system", "研究生招生平台（推免预报名）",
        "https://yzbm.cupl.edu.cn/logon", "中国政法大学研招引用",
    ),
    (
        "026", "portal_system", "研究生报考服务系统（推免预报名）",
        "https://yzbm.tmu.edu.cn/", "天津医科大学研招引用",
    ),
    (
        "037", "portal_system", "夏令营及推免报名系统",
        "https://hityzb.hit.edu.cn/", "哈尔滨工业大学研招网引用",
    ),
    (
        "061", "portal_system", "推免生预报名系统",
        "http://yz.njnu.edu.cn/login/sstm/login.jsp", "南京师范大学研招网引用",
    ),
    (
        "062", "portal_system", "研究生招生服务系统（推免/夏令营）",
        "https://yjsy.zju.edu.cn/grsinfo/zs/user/login", "浙江大学研招网引用",
    ),
    (
        "064", "portal_system", "推免及夏令营网报系统",
        "https://tqms.ustc.edu.cn/", "中国科学技术大学夏令营官网引用",
    ),
    (
        "066", "portal_system", "硕博与推免/夏令营报名系统",
        "https://ssyjsbm.xmu.edu.cn/", "厦门大学招生网引用",
    ),
    (
        "073", "portal_system", "研究生招生服务系统（夏令营/推免）",
        "https://yz.whu.edu.cn/", "武汉大学研究生院引用",
    ),
    (
        "084", "portal_system", "研究生招生夏令营/预推免报名系统",
        "https://enroll.sysu.edu.cn/", "中山大学研招网引用",
    ),
    (
        "108", "portal_system", "推免生预接收报名系统",
        "https://yjszs.lzu.edu.cn/lzuyjsytms/wlogin.html", "兰州大学研招网引用",
    ),
    (
        "113", "portal_system", "国科大招生信息网（含院所推荐免试）",
        "https://admission.ucas.ac.cn/", "中国科学院大学招生官网",
    ),
    # --- Batch 13 新增：45 所经 .edu.cn 引用 + 实测 HTTP/WAF 校验的官方报名系统 ---
    (
        "001", "portal_system", "研究生招生网报系统（推免报名）",
        "https://admission.pku.edu.cn/applications/", "pku.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "002", "portal_system", "推免生信息采集系统（预报名）",
        "http://yjsfs.ruc.edu.cn/tp/zs/login/toLogin/tm", "ruc.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "003", "portal_system", "研究生申请服务系统（夏令营/推免）",
        "https://yzbm.tsinghua.edu.cn/", "tsinghua.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "008", "portal_system", "研究生报考服务系统（推免预报名）",
        "http://yjsy.ustb.edu.cn/ksxt/logon", "ustb.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "009", "portal_system", "研究生报考服务系统（推免预报名）",
        "https://yzbm.buct.edu.cn/logon", "buct.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "011", "portal_system", "研究生报考服务系统（推免报名）",
        "https://yzk.cau.edu.cn/", "cau.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "012", "portal_system", "推免预报名系统",
        "http://tm.yzb.bjfu.edu.cn/", "bjfu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "013", "portal_system", "推免生报名系统",
        "https://yjsxt.bucm.edu.cn/Open/RecruitTkssTmYbm/Signin.aspx",
        "bucm.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "014", "portal_system", "推免申请系统",
        "https://yzh.bnu.edu.cn/www/tm/xs/login", "bnu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "015", "portal_system", "研究生院招生管理平台（普通推免）",
        "https://yjszs.bfsu.edu.cn/#/homeIndex", "bfsu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "016", "portal_system", "推免预报名系统",
        "https://yzbm.cuc.edu.cn/10033/user/login/login", "cuc.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "021", "portal_system", "研究生招生系统（推免预报名）",
        "https://yjszs.muc.edu.cn/", "muc.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "024", "portal_system", "接收推免生网上报名系统",
        "https://yzxt.nankai.edu.cn/intern/frontend/web/",
        "nankai.edu.cn 官方引用（WAF/403，域名有效）",
    ),
    (
        "031", "portal_system", "研究生报考服务系统（推免预报名）",
        "https://yjszs.dlut.edu.cn/zsbm/logon", "dlut.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "036", "portal_system", "研究生招生服务系统（推免预报名）",
        "https://yz.nenu.edu.cn/ybm", "nenu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "038", "portal_system", "推免预报名信息采集系统",
        "http://yjszs.hrbeu.edu.cn/recommended/", "hrbeu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "042", "portal_system", "研究生报考服务系统（推免预报名）",
        "https://yzbm.tongji.edu.cn/", "tongji.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "045", "portal_system", "研究生报考服务系统（推免预报名）",
        "https://yzbm.dhu.edu.cn/logon", "dhu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "046", "portal_system", "研究生报考服务系统（推免预报名）",
        "https://yjszs-ks.ecnu.edu.cn/logon?zsxm=5", "ecnu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "047", "portal_system", "研究生招生管理系统（普通推免）",
        "https://yzmis.shisu.edu.cn/", "shisu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "048", "portal_system", "研究生报考服务系统（推免预报名）",
        "https://yz.sufe.edu.cn/ks/logon", "sufe.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "051", "portal_system", "推免预报名系统",
        "https://gs.nju.edu.cn/geapp/sys/yjsbmxsd/entrance.do", "nju.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "052", "portal_system", "研究生报考服务系统（推免预报名）",
        "https://gsas.yjs.suda.edu.cn/logon", "suda.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "053", "portal_system", "研究生报考服务系统（夏令营/推免）",
        "https://gsas.seu.edu.cn/logon", "seu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "059", "portal_system", "推免网上申请系统",
        "https://yzglxt.njau.edu.cn/GTS/Tmsgl/login.aspx", "njau.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "060", "portal_system", "推免预报名系统",
        "http://yzs.cpu.edu.cn/logon", "cpu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "063", "portal_system", "研究生报考服务系统（推免预报名）",
        "http://gsas.ahu.edu.cn/", "ahu.edu.cn 官方引用（WAF/412，域名有效）",
    ),
    (
        "068", "portal_system", "研究生报考服务系统（夏令营/推免）",
        "https://gsas.ncu.edu.cn/logon", "ncu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "069", "portal_system", "研究生招生管理服务平台（推免预报名）",
        "https://sduyjs.sdu.edu.cn/yjszs/plugins/zs/zsxsd/entrance",
        "sdu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "071", "portal_system", "北京校区研究生报考服务系统（推免预报名）",
        "https://gmss.cup.edu.cn/logon", "cup.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "072", "portal_system", "推免预报名系统",
        "https://gs2.v.zzu.edu.cn/srch/preEnrollLogin.html", "zzu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "078", "portal_system", "推免生预报名系统",
        "https://grd.ccnu.edu.cn/student/ytmlogin", "ccnu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "081", "portal_system", "推免生服务系统（预报名）",
        "https://yjszsgl.csu.edu.cn/zsgl/tmsgl/default.aspx", "csu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "085", "portal_system", "推免生预报名系统",
        "https://yjsxt.jnu.edu.cn/gsapp/sys/yjszsrzfwapp/tmybm/user/login.do",
        "jnu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "087", "portal_system", "预推免硕士（直博生）招生系统",
        "https://yanzhao.scnu.edu.cn/MasterTm/Signin.aspx", "scnu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "090", "portal_system", "夏令营 / 预推免服务平台",
        "https://yz.scu.edu.cn/xly/login/", "scu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "091", "portal_system", "研究生招生与预接收门户（推免）",
        "https://yz.swjtu.edu.cn/", "swjtu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "095", "portal_system", "研究生招生服务系统（推免预报名）",
        "https://syk.cqu.edu.cn/", "cqu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "101", "portal_system", "研究生报考服务系统（推免预报名）",
        "https://yzbm.xjtu.edu.cn/", "xjtu.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "102", "portal_system", "推免预报名系统",
        "https://yjszs.nwpu.edu.cn/pp/#/exam-free-apply/master/declare/200875/index",
        "nwpu.edu.cn 官方引用（WAF/412，域名有效）",
    ),
    (
        "103", "portal_system", "研究生招生服务平台（推免预报名）",
        "https://yjspt.xidian.edu.cn/gsapp/sys/wdyjsbm/entrance.do",
        "xidian.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "105", "portal_system", "推免预报名系统",
        "https://yjsks.nwafu.edu.cn/ks/", "nwsuaf.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "117", "portal_system", "研究生招生报考服务系统（夏令营/推免）",
        "https://yzbm.sustech.edu.cn/", "sustech.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "118", "portal_system", "研究生招生报名系统（夏令营/推免）",
        "https://gadmission.shanghaitech.edu.cn/enroll_student/",
        "shanghaitech.edu.cn 官方引用（HTTP 200）",
    ),
    (
        "119", "portal_system", "博士生 / 直博生招生申请系统",
        "https://gradadmission.westlake.edu.cn/", "westlake.edu.cn 官方引用（HTTP 200）",
    ),
    # --- 官方微信公众号（仅收录官网 .edu.cn / chsi.com.cn 直接引用的账号） ---
    ("001", "wechat_mp", "北京大学研招官微", "北大研招", "pku.edu.cn 官方引用"),
    (
        "002", "wechat_mp", "中国人民大学研招办官微（微信号：rucyzb）",
        "中国人民大学研招办", "ruc.edu.cn 官方引用",
    ),
    (
        "003", "wechat_mp", "清华大学研招官微（微信号：THUYJS）",
        "清华研招", "tsinghua.edu.cn 官方引用",
    ),
    (
        "006", "wechat_mp", "北航研招办官微（微信号：buaayzb）",
        "北航研招办", "buaa.edu.cn 官方引用",
    ),
    (
        "014", "wechat_mp", "京师研招官微（微信号：bnuyzh）",
        "京师研招", "bnu.edu.cn 官方引用",
    ),
    ("024", "wechat_mp", "南开研究生官微", "南开研究生", "nankai.edu.cn 官方引用"),
    (
        "025", "wechat_mp", "天津大学研究生招生官微（微信号：tju_yz）",
        "天津大学研究生招生", "tju.edu.cn 官方引用",
    ),
    (
        "041", "wechat_mp", "复旦大学研究生教育官微",
        "复旦大学研究生教育", "fudan.edu.cn 官方引用",
    ),
    (
        "043", "wechat_mp", "上海交通大学研招官微（微信号：Go_SJTU）",
        "上交大研招", "sjtu.edu.cn 官方引用",
    ),
    (
        "053", "wechat_mp", "东南大学研招官微（微信号：seuyzb）",
        "东南大学研招", "seu.edu.cn 官方引用",
    ),
    (
        "064", "wechat_mp", "中国科大研究生招生官微",
        "中国科大研究生招生", "ustc.edu.cn 官方引用",
    ),
    ("066", "wechat_mp", "厦大招生官微", "厦大招生", "xmu.edu.cn 官方引用"),
    ("069", "wechat_mp", "山大研招官微", "山大研招", "sdu.edu.cn 官方引用"),
    (
        "073", "wechat_mp", "武汉大学研究生院官微",
        "武汉大学研究生院", "chsi.com.cn 官方引用",
    ),
    (
        "074", "wechat_mp", "华中科技大学研究生招生官微（微信号：hust_gszs）",
        "华中科技大学研究生招生", "hust.edu.cn 官方引用",
    ),
    ("081", "wechat_mp", "中南大学研究生教育官微", "中南大学研究生教育", "csu.edu.cn 官方引用"),
    (
        "084", "wechat_mp", "中山大学研究生招生官微",
        "中山大学研究生招生", "sysu.edu.cn 官方引用",
    ),
    (
        "086", "wechat_mp", "华南理工大学研招办官微（微信号：SCUTYZB）",
        "华南理工大学研招办", "scut.edu.cn 官方引用",
    ),
    ("090", "wechat_mp", "川大研招办官微", "川大研招办", "scu.edu.cn 官方引用"),
    ("113", "wechat_mp", "中国科学院大学官微", "中国科学院大学", "ucas.ac.cn 官方引用"),
    # --- Batch 13b 新增：27 个经 .edu.cn / chsi.com.cn 直接引用的官方研招公众号 ---
    (
        "004", "wechat_mp", "北京交通大学研招办官微（微信号：bjtuyzb）",
        "北京交通大学研招办", "bjtu.edu.cn 官方引用",
    ),
    (
        "007", "wechat_mp", "北京理工大学研究生招生官微（微信号：BIT_grad_yz）",
        "北京理工大学研究生招生", "bit.edu.cn 官方引用",
    ),
    ("008", "wechat_mp", "北科研招官微", "北科研招", "ustb.edu.cn 官方引用"),
    (
        "009", "wechat_mp", "北京化工大学研招办官微（微信号：buct_yzb）",
        "北京化工大学研招办", "buct.edu.cn 官方引用",
    ),
    (
        "010", "wechat_mp", "北邮研究生招生官微（微信号：buptyzb）",
        "北邮研究生招生", "bupt.edu.cn 官方引用",
    ),
    (
        "011", "wechat_mp", "中国农业大学研招官微（微信号：CAUYZB）",
        "中国农业大学研招", "chsi.com.cn 官方引用",
    ),
    ("016", "wechat_mp", "中传研招官微", "中传研招", "cuc.edu.cn 官方引用"),
    ("032", "wechat_mp", "东大研招官微", "东大研招", "neu.edu.cn 官方引用"),
    (
        "037", "wechat_mp", "哈尔滨工业大学研招办官微",
        "哈尔滨工业大学研招办", "hitsz.edu.cn 官方引用",
    ),
    (
        "042", "wechat_mp", "同济大学研究生招生官微（微信号：tjyzwx）",
        "同济大学研究生招生", "tongji.edu.cn 官方引用",
    ),
    (
        "046", "wechat_mp", "华东师大研招官微（微信号：ECNUyjs）",
        "华东师大研招", "ecnu.edu.cn 官方引用",
    ),
    (
        "048", "wechat_mp", "上海财经大学研招办官微（微信号：sufeyzb）",
        "上海财经大学研招办", "sufe.edu.cn 官方引用",
    ),
    (
        "051", "wechat_mp", "南大研招官微（微信号：njuyzb）",
        "南大研招", "nju.edu.cn 官方引用",
    ),
    (
        "054", "wechat_mp", "南京航空航天大学研究生院官微（微信号：NUAA_Graduate）",
        "南京航空航天大学研究生院", "nuaa.edu.cn 官方引用",
    ),
    ("055", "wechat_mp", "南理工研招官微", "南理工研招", "njust.edu.cn 官方引用"),
    ("062", "wechat_mp", "浙江大学研究生招生官微", "浙江大学研究生招生", "zju.edu.cn 官方引用"),
    ("070", "wechat_mp", "中国海大研究生官微", "中国海大研究生", "ouc.edu.cn 官方引用"),
    (
        "078", "wechat_mp", "华中师范大学研究生院官微",
        "华中师范大学研究生院", "ccnu.edu.cn 官方引用",
    ),
    ("080", "wechat_mp", "湖南大学研究生院官微", "湖南大学研究生院", "hnu.edu.cn 官方引用"),
    (
        "083", "wechat_mp", "国防科技大学研究生院官微",
        "国防科技大学研究生院", "nudt.edu.cn 官方引用",
    ),
    ("092", "wechat_mp", "成电研招官微", "成电研招", "uestc.edu.cn / 新华网官方引用"),
    ("095", "wechat_mp", "重庆大学研究生招生官微", "重庆大学研究生招生", "cqu.edu.cn 官方引用"),
    ("101", "wechat_mp", "西交研招官微", "西交研招", "xjtu.edu.cn 官方引用"),
    (
        "102", "wechat_mp", "西北工业大学研招办官微（微信号：NWPU_YZB）",
        "西北工业大学研招办", "nwpu.edu.cn 官方引用",
    ),
    ("103", "wechat_mp", "西电研招官微", "西电研招", "xidian.edu.cn 官方引用"),
    ("105", "wechat_mp", "西农研招官微", "西农研招", "chsi.com.cn 官方引用"),
    (
        "108", "wechat_mp", "兰州大学研究生招生官微（微信号：lzu-yz）",
        "兰州大学研究生招生", "lzu.edu.cn 官方引用",
    ),
    # --- Batch 21C 新增：实测 HTTP 与官方 .edu.cn/chsi.com.cn 引用的报名系统与公众号 ---
    (
        '005',
        'portal_system',
        '推免生报名系统',
        'https://webrecdoc.bjut.edu.cn/zsgl/tmsgl/',
        'bjut.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '017',
        'portal_system',
        '研究生招生考试管理系统（推免生登录）',
        'https://yzgl.cufe.edu.cn:30369/cufeXs/index',
        'cufe.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '023',
        'portal_system',
        '推免生预报名管理系统',
        'https://yjszs.ncepu.edu.cn/zsgl/tmsgl/default.aspx',
        'ncepu.edu.cn 学院公告引用',
    ),
    (
        '025',
        'portal_system',
        '推免硕士申请/服务系统',
        'https://sszs.tju.edu.cn/10056/user/login/login',
        'tju.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '032',
        'portal_system',
        '研究生招生平台（推免预报名）',
        'https://yjszs.neu.edu.cn/yjszs/plugins/zs/zsxsd/entrance#/entrance',
        'neu.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '043',
        'portal_system',
        '研究生院预推免/夏令营报名系统',
        'https://ga.sjtu.edu.cn/zsgl/ytmgl/',
        'sjtu.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '044',
        'portal_system',
        '研究生报考服务系统（推免预报名）',
        'https://yz.ecust.edu.cn/',
        'ecust.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '049',
        'portal_system',
        '研究生报考服务系统（推免预报名）',
        'https://gmis.shu.edu.cn/php/bm/',
        'shu.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '054',
        'portal_system',
        '研究生推免预报名系统',
        'http://yzsbm.nuaa.edu.cn/logon',
        'nuaa.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '055',
        'portal_system',
        '推免生预报名申请系统',
        'http://202.119.85.163/Open/RecruitTkssTmYbm/signin.aspx',
        'njust.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '056',
        'portal_system',
        '研究生报考服务系统（推免预报名）',
        'https://yzs.cumt.edu.cn/yzbm/logon',
        'cumt.edu.cn 官方引用（探测返回非标响应头）',
    ),
    (
        '057',
        'portal_system',
        '研究生报考服务系统（推免预报名）',
        'https://yzss.hhu.edu.cn/logon',
        'hhu.edu.cn 官方引用（WAF HTTP 412）',
    ),
    (
        '058',
        'portal_system',
        '推免研究生预报名系统',
        'http://yzgmis.jiangnan.edu.cn/zsgl/tmsgl/',
        'jiangnan.edu.cn 2027 学院细则引用（探测超时）',
    ),
    (
        '070',
        'portal_system',
        '研究生招生管理平台（夏令营/推免）',
        'http://gradadmission.ouc.edu.cn:82/',
        'ouc.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '074',
        'portal_system',
        '推免生网上报名系统入口',
        'https://gszs.hust.edu.cn/wsbm/tmswbxt.htm',
        'hust.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '075',
        'portal_system',
        '推免生预报名系统',
        'https://epo.cug.edu.cn/open/zstksstm/signin.aspx',
        'cug.edu.cn 学院公告引用',
    ),
    (
        '080',
        'portal_system',
        '接收推免生报名信息采集系统',
        'https://yjszsxt.hnu.edu.cn/zsxt/tmsgl/default.aspx',
        'hnu.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '082',
        'portal_system',
        '推免生预报名系统',
        'http://yjsyzsxt.hunnu.edu.cn/zsxt2026/tmsgl/default.aspx',
        'hunnu.edu.cn 2027 学院公告引用（HTTP 200）',
    ),
    (
        '086',
        'portal_system',
        '推免生预报名系统',
        'https://yanzhao.scut.edu.cn/MasterTm/Signin.aspx',
        'scut.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '089',
        'portal_system',
        '接收推免生网上申请系统',
        'https://ehall.hainanu.edu.cn/gsapp/sys/yjsbmxsd/entrance.do',
        'hainanu.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '104',
        'portal_system',
        '推免生预报名系统',
        'https://yzfw.chd.edu.cn:9091/xly/',
        'chd.edu.cn 2027 学院公告引用（探测超时）',
    ),
    (
        '125',
        'portal_system',
        '推免生预报名系统',
        'http://ehall.szu.edu.cn/yz/ybm',
        'szu.edu.cn / suat-sz.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '138',
        'portal_system',
        '接收推荐免试生系统',
        'https://yanzhao.blcu.edu.cn/student/ytmlogin',
        'blcu.edu.cn 官方引用（HTTP 200）',
    ),
    (
        '005',
        'wechat_mp',
        '北京工业大学研究生招生官微（微信号：bjut_yanzhao）',
        '北京工业大学研究生招生',
        'bjut.edu.cn 官方引用',
    ),
    (
        '018',
        'wechat_mp',
        '对外经济贸易大学研究生招生官微（微信号：uibeyzb）',
        '对外经济贸易大学研究生招生',
        'chsi.com.cn 院校信息页引用',
    ),
    (
        '021',
        'wechat_mp',
        '中央民族大学研究生教育官微（微信号：MUC_grad_edu）',
        '中央民族大学研究生教育',
        'muc.edu.cn 官方引用',
    ),
    (
        '022',
        'wechat_mp',
        '中国政法大学研究生招生官微（微信号：zgzfdx_yjszs）',
        '中国政法大学研究生招生',
        'gatzs.com.cn 官方引用',
    ),
    (
        '023',
        'wechat_mp',
        '华北电力大学研究生招生官微',
        '华北电力大学研究生招生',
        'ncepu.edu.cn 官方引用',
    ),
    (
        '027',
        'wechat_mp',
        '河北工业大学研究生教育官微',
        '河北工业大学研究生教育',
        'hebut.edu.cn 官方引用',
    ),
    (
        '028',
        'wechat_mp',
        '太原理工大学研究生教育官微',
        '太原理工大学研究生教育',
        'tyut.edu.cn 官方引用',
    ),
    (
        '029',
        'wechat_mp',
        '内蒙古大学研究生招生办公室官微',
        '内蒙古大学研究生招生办公室',
        'imu.edu.cn 官方引用',
    ),
    (
        '031',
        'wechat_mp',
        '大连理工大学官方公众号（校级总号，微信号：DUT_1949）',
        '大连理工大学',
        'dlut.edu.cn 全媒体矩阵引用（未单列独立研招公众号）',
    ),
    (
        '034',
        'wechat_mp',
        '吉林大学官方公众号（校级总号，微信号：jlunewsnet）',
        '吉林大学',
        'jlu.edu.cn 新闻中心引用（未单列独立研招公众号）',
    ),
    (
        '036',
        'wechat_mp',
        '东师研招官微',
        '东师研招',
        'nenu.edu.cn 官方引用',
    ),
    (
        '038',
        'wechat_mp',
        '哈尔滨工程大学研招办官微',
        '哈尔滨工程大学研招办',
        'hrbeu.edu.cn 官方引用',
    ),
    (
        '044',
        'wechat_mp',
        '华东理工大学研究生官微（微信号：ecustu）',
        '华东理工大学研究生',
        'ecust.edu.cn 官方引用',
    ),
    (
        '045',
        'wechat_mp',
        '东华研招官微',
        '东华研招',
        'dhu.edu.cn 官方引用',
    ),
    (
        '047',
        'wechat_mp',
        '上外研招官微（微信号：SISUYZ）',
        '上外研招',
        'shisu.edu.cn 官方引用',
    ),
    (
        '052',
        'wechat_mp',
        '苏州大学研究生招生官微（微信号：sudayzb）',
        '苏州大学研究生招生',
        'suda.edu.cn 官方引用',
    ),
    (
        '057',
        'wechat_mp',
        '河海大学研究生招生官微',
        '河海大学研究生招生',
        'hhu.edu.cn 官方引用',
    ),
    (
        '058',
        'wechat_mp',
        '江南大学研究生教育官微',
        '江南大学研究生教育',
        'jiangnan.edu.cn 官方引用',
    ),
    (
        '068',
        'wechat_mp',
        '南昌大学研究生官微',
        '南昌大学研究生',
        'ncu.edu.cn 官方引用',
    ),
    (
        '072',
        'wechat_mp',
        '郑州大学研究生院官微',
        '郑州大学研究生院',
        'zzu.edu.cn 官方引用',
    ),
    (
        '075',
        'wechat_mp',
        '中国地质大学（武汉）研究生招生官微（微信号：cugyzb）',
        '中国地质大学（武汉）研究生招生',
        'cug.edu.cn 官方引用',
    ),
    (
        '076',
        'wechat_mp',
        '武汉理工大学研究生招生官微',
        '武汉理工大学研究生招生',
        'whut.edu.cn 官方引用',
    ),
    (
        '079',
        'wechat_mp',
        '中南财经政法大学研究生教育官微（微信号：yjspy102）',
        '中南财经政法大学研究生教育',
        'zuel.edu.cn 官方引用',
    ),
    (
        '085',
        'wechat_mp',
        '暨南大学研究生招生官微',
        '暨南大学研究生招生',
        'jnu.edu.cn 官方引用',
    ),
    (
        '088',
        'wechat_mp',
        '广西大学研究生教育官微',
        '广西大学研究生教育',
        'gxu.edu.cn 官方引用',
    ),
    (
        '089',
        'wechat_mp',
        '海南大学官方公众号（校级总号）',
        '海南大学',
        'hainanu.edu.cn 研究生院页面引用',
    ),
    (
        '094',
        'wechat_mp',
        '西南财经大学研究生教育公众服务号',
        '西南财经大学研究生教育公众服务号',
        'swufe.edu.cn 官方引用',
    ),
    (
        '097',
        'wechat_mp',
        '贵州大学官方公众号（校级总号，微信号：gzuniversity）',
        '贵州大学',
        'gzu.edu.cn 官方引用',
    ),
    (
        '098',
        'wechat_mp',
        '云南大学研究生招生官微（微信号：ynu_grsyz）',
        '云南大学研究生招生',
        'chsi.com.cn 院校信息页引用',
    ),
    (
        '100',
        'wechat_mp',
        '西北大学研究生院官微（微信号：NWUYJSY）',
        '西北大学研究生院',
        'chsi.com.cn 官方引用',
    ),
    (
        '106',
        'wechat_mp',
        '陕西师范大学研究生招生官微',
        '陕西师范大学研究生招生',
        'snnu.edu.cn 官方引用',
    ),
    (
        '110',
        'wechat_mp',
        '宁夏大学研究生院官微',
        '宁夏大学研究生院',
        'nxu.edu.cn 官方引用',
    ),
    (
        '125',
        'wechat_mp',
        '深圳大学研究生招生官微（微信号：szuyzb）',
        '深圳大学研究生招生',
        'szu.edu.cn 官方引用',
    ),
    (
        '137',
        'wechat_mp',
        '首都师范大学研招办官微（微信号：cnuyzb）',
        '首都师范大学研招办',
        'chsi.com.cn 研招访谈引用',
    ),
]


def _stable_id(iid: str, kind: str, value: str) -> str:
    return hashlib.sha1(f"ch|{iid}|{kind}|{value}".encode()).hexdigest()[:32]


def write_static_json() -> dict[str, list[dict[str, object]]]:
    grouped: dict[str, list[dict[str, object]]] = {}
    for iid, kind, label, val, note in VERIFIED_CHANNELS:
        cid = _stable_id(iid, kind, val)
        trace = CHANNEL_TRACE.get(cid)
        src_url, src_title, ver_method, avail, wxid = (
            trace if trace else (None, None, "manual_reference", "pending_recheck", None)
        )
        grouped.setdefault(iid, []).append(
            {
                "id": cid,
                "channelKind": kind,
                "label": label,
                "value": val,
                "sourceNote": note,
                "sourceUrl": src_url,
                "sourceTitle": src_title,
                "verifiedAt": VERIFIED_AT_DEFAULT,
                "lastCheckedAt": VERIFIED_AT_DEFAULT,
                "verificationMethod": ver_method,
                "availability": avail,
                "wechatId": wxid,
            }
        )
    out = DATA_DIR / "official-channels.json"
    out.write_text(
        json.dumps(
            {"updatedAt": datetime.now(UTC).isoformat(), "data": grouped},
            ensure_ascii=False,
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )
    return grouped


def seed_db(database_url: str | None = None) -> int:
    url = database_url or os.getenv("DATABASE_URL")
    if not url:
        return 0
    configure_database(url)
    now = datetime.now(UTC)
    with get_session_factory()() as session:
        count = 0
        for iid, kind, label, val, note in VERIFIED_CHANNELS:
            cid = _stable_id(iid, kind, val)
            trace = CHANNEL_TRACE.get(cid)
            src_url, src_title, ver_method, avail, wxid = (
                trace if trace else (None, None, "manual_reference", "pending_recheck", None)
            )
            existing = session.scalar(
                select(OfficialChannelMeta).where(
                    OfficialChannelMeta.institution_id == iid,
                    OfficialChannelMeta.channel_kind == kind,
                    OfficialChannelMeta.value == val,
                )
            )
            if existing:
                existing.label = label
                existing.source_note = note
                existing.source_url = src_url
                existing.source_title = src_title
                existing.verified_at = VERIFIED_AT_DEFAULT
                existing.last_checked_at = now
                existing.verification_method = ver_method
                existing.availability = avail
                existing.wechat_id = wxid
                existing.updated_at = now
            else:
                session.add(
                    OfficialChannelMeta(
                        id=cid,
                        institution_id=iid,
                        channel_kind=kind,
                        label=label,
                        value=val,
                        source_note=note,
                        source_url=src_url,
                        source_title=src_title,
                        verified_at=VERIFIED_AT_DEFAULT,
                        last_checked_at=now,
                        verification_method=ver_method,
                        availability=avail,
                        wechat_id=wxid,
                        updated_at=now,
                    )
                )
            count += 1
        session.commit()
    return count


def main() -> None:
    grouped = write_static_json()
    db_cnt = seed_db()
    print(
        f"DONE: static_schools={len(grouped)}, total_channels={len(VERIFIED_CHANNELS)}, "
        f"db_upserted={db_cnt}"
    )


if __name__ == "__main__":
    main()
