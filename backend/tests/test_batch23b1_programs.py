from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

from alembic.config import Config
from sqlalchemy import create_engine, inspect, select
from sqlalchemy.orm import sessionmaker

from alembic import command
from app.db import Base
from app.models import (
    CuratedProgramRecord,
    CuratedProgramVersion,
    Institution,
    ProgramAnnouncementLink,
    SourceFeedUpdate,
)
from scripts.seed_curated_programs import seed_curated_programs

REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def _make_cfg(db_url: str) -> Config:
    backend_dir = REPO_ROOT / "backend"
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.attributes["database_url"] = db_url
    return cfg


def test_batch23b_migration_upgrade_downgrade(tmp_path: Path):
    db_file = tmp_path / "test_23b1.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    cfg = _make_cfg(db_url)

    command.upgrade(cfg, "head")
    eng = create_engine(db_url)
    insp = inspect(eng)
    assert insp.has_table("curated_program")
    assert insp.has_table("curated_program_version")
    assert insp.has_table("program_announcement")
    eng.dispose()

    command.downgrade(cfg, "d1batch23a")
    eng2 = create_engine(db_url)
    insp2 = inspect(eng2)
    assert not insp2.has_table("curated_program")
    assert not insp2.has_table("curated_program_version")
    assert not insp2.has_table("program_announcement")
    eng2.dispose()

    command.upgrade(cfg, "head")
    eng3 = create_engine(db_url)
    assert inspect(eng3).has_table("program_announcement")
    eng3.dispose()


def test_seed_102_programs_idempotent_m2m_and_manual_guard():
    eng = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(eng)
    Session = sessionmaker(bind=eng)

    cov = json.loads((REPO_ROOT / "public/data/coverage-index.json").read_text("utf-8"))
    progs_raw = json.loads(
        (REPO_ROOT / "public/data/curated-programs.json").read_text("utf-8")
    )["programs"]
    now = datetime(2026, 12, 30, 8, 0, tzinfo=UTC)

    with Session() as s:
        for row in cov["data"]:
            s.add(
                Institution(
                    id=row["id"],
                    canonical_name=row["canonicalName"],
                    province=row.get("province") or "",
                    city=row.get("city") or "",
                    moe_211=bool(row.get("moe211")),
                    moe_985=bool(row.get("moe985")),
                    needs_multi_campus_check=False,
                )
            )
        # 故意注入一条匹配清华的公告（测试 M2M 命中 + 未命中仍保留原 URL）
        s.add(
            SourceFeedUpdate(
                id="feed-thu-3234",
                institution_id="003",
                source_url="https://yz.tsinghua.edu.cn/",
                title="清华大学2027年接收推免生报名通知",
                article_url="https://yz.tsinghua.edu.cn/info/1024/3234.htm",
                title_hash="hash-3234",
                published_at_raw="2026-07-01",
                published_date="2026-07-01",
                first_seen_at=now,
                row_version=1,
            )
        )
        s.commit()

        # 第一次导入全部 102 个项目
        r1 = seed_curated_programs(s)
        assert r1["total_in_json"] == 102
        assert r1["inserted"] == 102
        assert r1["skipped_missing_inst"] == []

        # 验证清华校级、计算机、电子共用同一报名系统但绝不误合并
        thu_progs = s.scalars(
            select(CuratedProgramRecord).where(CuratedProgramRecord.institution_id == "003")
        ).all()
        assert len(thu_progs) >= 3

        # 验证命中 feed_update 的项目写入外键，未命中的仍保留原文 URL
        thu_link = s.scalar(
            select(ProgramAnnouncementLink).where(
                ProgramAnnouncementLink.program_id == "prog-003-2027-tm",
                ProgramAnnouncementLink.relation_kind == "primary",
            )
        )
        assert thu_link is not None
        assert thu_link.feed_update_id == "feed-thu-3234"
        assert r1["unmatched_urls"] > 0

        # 同一公告可同时服务多个项目；同一项目可关联多条公告
        s.add(
            ProgramAnnouncementLink(
                id="extra-m2m-1",
                program_id="prog-003-2027-tm",
                feed_update_id="feed-thu-3234",
                article_url="https://yz.tsinghua.edu.cn/info/1024/3234-ext.htm",
                article_title="延期通知",
                relation_kind="extension",
                scope="draft",
                created_by="editor1",
                created_at=now,
            )
        )
        s.add(
            ProgramAnnouncementLink(
                id="extra-m2m-2",
                program_id=thu_progs[1].id,
                feed_update_id="feed-thu-3234",
                article_url="https://yz.tsinghua.edu.cn/info/1024/3234.htm",
                article_title="校级总通知",
                relation_kind="supplement",
                scope="draft",
                created_by="editor1",
                created_at=now,
            )
        )
        # 模拟人工维护该项目
        p0 = s.get(CuratedProgramRecord, "prog-003-2027-tm")
        p0.is_manually_managed = True
        p0.row_version = 2
        s.commit()

        # 第二次重复导入：0 新增，人工维护项被跳过不覆盖
        r2 = seed_curated_programs(s)
        assert r2["inserted"] == 0
        assert r2["skipped_manual"] == 1
        assert r2["skipped_existing"] == 101

        # 字段逐项核对（含空值与 verification level）
        ver_by_id = {
            v.program_id: v.payload_json
            for v in s.scalars(select(CuratedProgramVersion)).all()
        }
        assert len(ver_by_id) == 102
        for raw_p in progs_raw:
            db_p = ver_by_id[raw_p["id"]]
            assert db_p["institutionId"] == raw_p["institutionId"]
            assert db_p["admissionYear"] == raw_p["admissionYear"]
            assert db_p["announcementUrl"] == raw_p.get("announcementUrl")
            assert db_p.get("contentVerification") == raw_p.get("contentVerification")
            assert db_p.get("applyEndDate") == raw_p.get("applyEndDate")
            assert db_p.get("materials") == raw_p.get("materials")
