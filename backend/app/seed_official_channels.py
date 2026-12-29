"""导入经官网引用核验的独立报名系统与官方微信公众号元数据。

同时写出 public/data/official-channels.json 供静态 /schools/[id] 详情页零延迟渲染。
仅收录已通过官方 .edu.cn / chsi.com.cn 页面核验的条目，绝不杜撰微信号。
"""

from __future__ import annotations

import hashlib
import json
import os
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select

from .db import configure_database, get_session_factory
from .models import OfficialChannelMeta

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"

# (institution_id, channel_kind, label, value, source_note)
VERIFIED_CHANNELS: list[tuple[str, str, str, str, str]] = [
    # 独立夏令营 / 预推免网报系统（已通过公开搜索引用及 DNS/HEAD 校验）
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
    # 官方微信公众号（仅收录官网 .edu.cn / chsi.com.cn 直接引用的账号）
    ("001", "wechat_mp", "北京大学研招官微", "北大研招", "pku.edu.cn 官方引用"),
    (
        "003", "wechat_mp", "清华大学研招官微（微信号：THUYJS）",
        "清华研招", "tsinghua.edu.cn 官方引用",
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
        "064", "wechat_mp", "中国科大研究生招生官微",
        "中国科大研究生招生", "ustc.edu.cn 官方引用",
    ),
    (
        "073", "wechat_mp", "武汉大学研究生院官微",
        "武汉大学研究生院", "chsi.com.cn 官方引用",
    ),
    (
        "084", "wechat_mp", "中山大学研究生招生官微",
        "中山大学研究生招生", "sysu.edu.cn 官方引用",
    ),
    ("113", "wechat_mp", "中国科学院大学官微", "中国科学院大学", "ucas.ac.cn 官方引用"),
]


def _stable_id(iid: str, kind: str, value: str) -> str:
    return hashlib.sha1(f"ch|{iid}|{kind}|{value}".encode()).hexdigest()[:32]


def write_static_json() -> dict[str, list[dict[str, str]]]:
    grouped: dict[str, list[dict[str, str]]] = {}
    for iid, kind, label, val, note in VERIFIED_CHANNELS:
        grouped.setdefault(iid, []).append(
            {
                "id": _stable_id(iid, kind, val),
                "channelKind": kind,
                "label": label,
                "value": val,
                "sourceNote": note,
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
                existing.updated_at = now
            else:
                session.add(
                    OfficialChannelMeta(
                        id=_stable_id(iid, kind, val),
                        institution_id=iid,
                        channel_kind=kind,
                        label=label,
                        value=val,
                        source_note=note,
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
