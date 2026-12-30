"""Batch 23E-3: 真实 PostgreSQL 运行态集成测试（迁移、幂等、并发 409 与触发器故障回滚）。

触发条件：设置环境变量 PG_TEST_DATABASE_URL（严禁指向生产 Neon！）。
"""

from __future__ import annotations

import json
import os
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from alembic.config import Config
from sqlalchemy import create_engine, inspect, select
from sqlalchemy.orm import sessionmaker

from alembic import command
from app.models import (
    AuditLog,
    CuratedProgramRecord,
    CuratedProgramVersion,
    Institution,
    ProgramAnnouncementLink,
    SourceFeedUpdate,
)
from scripts.seed_curated_programs import seed_curated_programs

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
PG_URL = os.getenv("PG_TEST_DATABASE_URL", "").strip()

pytestmark = pytest.mark.skipif(
    not PG_URL, reason="PG_TEST_DATABASE_URL not set; skipping live PostgreSQL tests"
)


def _alembic_cfg(db_url: str) -> Config:
    backend_dir = REPO_ROOT / "backend"
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.attributes["database_url"] = db_url
    return cfg


def _raw_dsn(db_url: str) -> str:
    return db_url.replace("postgresql+psycopg://", "postgresql://")


def _reset_public_schema(db_url: str) -> None:
    with psycopg.connect(_raw_dsn(db_url), autocommit=True) as conn:
        conn.execute("DROP SCHEMA public CASCADE;")
        conn.execute("CREATE SCHEMA public;")


def _assert_not_production(db_url: str) -> None:
    if "neon.tech" in db_url.lower():
        raise RuntimeError("拒绝在生产 Neon 数据库上运行隔离测试！")


def test_pg_empty_upgrade_legacy_upgrade_downgrade_and_seed():
    _assert_not_production(PG_URL)
    _reset_public_schema(PG_URL)

    # 1. 模拟 Batch 22E 旧库（停留在 c1channelmeta01）并插入存量历史记录
    cfg = _alembic_cfg(PG_URL)
    command.upgrade(cfg, "c1channelmeta01")
    with psycopg.connect(_raw_dsn(PG_URL), autocommit=True) as conn:
        conn.execute(
            """
            INSERT INTO institution (id, canonical_name, aliases_json, province, city,
              moe_211, moe_985, double_first_class, tuimian_eligible, tuimian_receiver_only,
              added_2025, audit_errors_json, needs_multi_campus_check, coverage_status, status)
            VALUES ('003', '清华大学', '[]', '北京', '北京', true, true, true,
              true, false, false, '[]', false, '已收录', 'active')
            ON CONFLICT (id) DO NOTHING;
            """
        )
        conn.execute(
            """
            INSERT INTO source_feed_update
              (id, institution_id, source_url, title, article_url, title_hash,
               published_at_raw, published_date, first_seen_at)
            VALUES
              ('legacy-thu-3264', '003', 'https://yz.tsinghua.edu.cn/',
               '182026.09 2027年推荐免试直硕通知', 'https://yz.tsinghua.edu.cn/info/1011/3264.htm',
               'h-legacy', NULL, NULL, '2026-12-20T08:00:00Z');
            """
        )

    # 2. 增量升级至 head，确认历史记录完好
    command.upgrade(cfg, "head")
    with psycopg.connect(_raw_dsn(PG_URL)) as conn:
        row = conn.execute(
            "SELECT title, is_hidden, row_version FROM source_feed_update "
            "WHERE id = 'legacy-thu-3264'"
        ).fetchone()
        assert row is not None
        assert row[0].startswith("182026.09")
        assert row[1] is False
        assert row[2] == 1

    # 3. 隔离环境 downgrade -> upgrade
    command.downgrade(cfg, "c1channelmeta01")
    eng = create_engine(PG_URL.replace("postgresql://", "postgresql+psycopg://"))
    assert not inspect(eng).has_table("curated_program")
    command.upgrade(cfg, "head")
    assert inspect(eng).has_table("curated_program")
    assert inspect(eng).has_table("program_announcement")
    assert inspect(eng).has_table("data_quality_issue")

    # 4. 导入 431 院校 + 102 精选项目 + 重复导入幂等
    cov = json.loads((REPO_ROOT / "public/data/coverage-index.json").read_text("utf-8"))
    Session = sessionmaker(bind=eng)
    with Session() as s:
        for row in cov["data"]:
            if s.get(Institution, row["id"]) is None:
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
        s.commit()

        r1 = seed_curated_programs(s)
        assert r1["total_in_json"] == 102
        assert r1["inserted"] == 102
        r2 = seed_curated_programs(s)
        assert r2["inserted"] == 0
        assert r2["skipped_existing"] == 102
    eng.dispose()


def _exec_publish_cte(
    conn: psycopg.Connection,
    *,
    program_id: str,
    expected_version: int,
    new_ver_id: str,
    next_num: int,
    payload: dict,
    links: list[dict],
    urls: list[str],
    audit_id: str,
) -> list:
    """与 Next.js app/api/admin/programs/[id]/publish/route.ts 完全同构的单条原子 CTE SQL。"""
    with conn.cursor() as cur:
        cur.execute(
            """
            WITH updated AS (
              UPDATE curated_program
              SET status = 'published',
                  draft_version_id = %s,
                  published_version_id = %s,
                  draft_revision = %s,
                  published_revision = %s,
                  is_manually_managed = true,
                  row_version = row_version + 1,
                  updated_by = 'pg-test-admin',
                  published_at = NOW(),
                  unpublished_at = NULL,
                  updated_at = NOW()
              WHERE id = %s AND row_version = %s
              RETURNING id, status, row_version
            ),
            ins_ver AS (
              INSERT INTO curated_program_version
                (id, program_id, version_number, action, payload_json, linked_announcements_json,
                 diff_summary_json, actor_id, reason, created_at)
              SELECT
                %s, u.id, %s, 'publish', %s::json, %s::json, '[]'::json,
                'pg-test-admin', 'PG CTE atomic publish test', NOW()
              FROM updated u
              RETURNING id
            ),
            del_links AS (
              DELETE FROM program_announcement
              WHERE program_id = %s
                AND scope = 'published'
                AND NOT (article_url = ANY(%s::text[]))
                AND EXISTS (SELECT 1 FROM updated)
              RETURNING id
            ),
            ins_links AS (
              INSERT INTO program_announcement
                (id, program_id, feed_update_id, article_url, article_title, published_date,
                 relation_kind, scope, created_by, created_at)
              SELECT
                l.id, u.id, l.feed_update_id, l.article_url, l.article_title, l.published_date,
                l.relation_kind, 'published', 'pg-test-admin', NOW()
              FROM updated u
              CROSS JOIN jsonb_to_recordset(%s::jsonb) AS l(
                id text, feed_update_id text, article_url text,
                article_title text, published_date text, relation_kind text
              )
              ON CONFLICT (program_id, article_url, scope) DO UPDATE SET
                article_title = EXCLUDED.article_title,
                relation_kind = EXCLUDED.relation_kind
              RETURNING id
            ),
            audit AS (
              INSERT INTO audit_log
                (id, actor_type, actor_id, action, entity_type, entity_id,
                 before_json, after_json, reason, created_at)
              SELECT
                %s, 'admin', 'pg-test-admin', 'curated_program.publish',
                'curated_program', u.id, '{}'::json, '{}'::json, 'PG atomic test', NOW()
              FROM updated u
              RETURNING id
            )
            SELECT * FROM updated
            """,
            (
                new_ver_id,
                new_ver_id,
                next_num,
                next_num,
                program_id,
                expected_version,
                new_ver_id,
                next_num,
                json.dumps(payload),
                json.dumps(links),
                program_id,
                urls,
                json.dumps(links),
                audit_id,
            ),
        )
        return cur.fetchall()


def test_pg_single_cte_fault_injection_rollbacks_and_concurrency():
    _assert_not_production(PG_URL)
    _reset_public_schema(PG_URL)
    command.upgrade(_alembic_cfg(PG_URL), "head")

    eng = create_engine(PG_URL.replace("postgresql://", "postgresql+psycopg://"))
    Session = sessionmaker(bind=eng)
    pid = "prog-003-pg-tx-test"
    now = datetime.now(UTC)

    with Session() as s:
        s.add(
            Institution(
                id="003",
                canonical_name="清华大学",
                province="北京",
                city="北京",
                moe_211=True,
                moe_985=True,
                needs_multi_campus_check=False,
            )
        )
        s.flush()
        s.add(
            SourceFeedUpdate(
                id="pg-feed-1",
                institution_id="003",
                source_url="https://yz.tsinghua.edu.cn/",
                title="PG 集成测试公告",
                article_url="https://yz.tsinghua.edu.cn/pg/1",
                title_hash="h1",
                first_seen_at=now,
                row_version=1,
            )
        )
        s.add(
            CuratedProgramRecord(
                id=pid,
                institution_id="003",
                status="draft",
                draft_revision=1,
                published_revision=0,
                row_version=1,
                created_at=now,
                updated_at=now,
            )
        )
        s.commit()

    payload = {"id": pid, "institutionId": "003", "title": "PG 原子发布测试"}
    links = [
        {
            "id": uuid4().hex,
            "feed_update_id": "pg-feed-1",
            "article_url": "https://yz.tsinghua.edu.cn/pg/1",
            "article_title": "主通知",
            "published_date": "2026-09-18",
            "relation_kind": "primary",
        }
    ]
    urls = [links[0]["article_url"]]

    # 故障注入 1: program_announcement 触发器报错 -> 全部回滚
    # 故障注入 2: curated_program_version 触发器报错 -> 全部回滚
    # 故障注入 3: audit_log 触发器报错 -> 全部回滚
    for table_name in ("program_announcement", "curated_program_version", "audit_log"):
        trig_name = f"trg_fail_{table_name}"
        fn_name = f"fn_fail_{table_name}"
        with psycopg.connect(_raw_dsn(PG_URL), autocommit=True) as conn:
            conn.execute(
                f"""
                CREATE OR REPLACE FUNCTION {fn_name}() RETURNS trigger AS $$
                BEGIN
                  RAISE EXCEPTION 'injected failure on {table_name}';
                END;
                $$ LANGUAGE plpgsql;
                CREATE TRIGGER {trig_name}
                BEFORE INSERT ON {table_name}
                FOR EACH ROW EXECUTE FUNCTION {fn_name}();
                """
            )
        with psycopg.connect(_raw_dsn(PG_URL), autocommit=False) as conn:
            with pytest.raises(psycopg.Error, match=f"injected failure on {table_name}"):
                _exec_publish_cte(
                    conn,
                    program_id=pid,
                    expected_version=1,
                    new_ver_id=uuid4().hex,
                    next_num=2,
                    payload=payload,
                    links=links,
                    urls=urls,
                    audit_id=uuid4().hex,
                )
            conn.rollback()

        with psycopg.connect(_raw_dsn(PG_URL), autocommit=True) as conn:
            conn.execute(f"DROP TRIGGER {trig_name} ON {table_name};")
            conn.execute(f"DROP FUNCTION {fn_name}();")

        # 确认零半写！
        with Session() as s:
            rec = s.get(CuratedProgramRecord, pid)
            assert rec.status == "draft"
            assert rec.row_version == 1
            assert rec.published_version_id is None
            assert s.scalars(select(CuratedProgramVersion)).all() == []
            assert s.scalars(select(ProgramAnnouncementLink)).all() == []
            assert s.scalars(select(AuditLog)).all() == []

    # 正常发布成功
    with psycopg.connect(_raw_dsn(PG_URL), autocommit=False) as conn:
        rows = _exec_publish_cte(
            conn,
            program_id=pid,
            expected_version=1,
            new_ver_id="ver-pub-1",
            next_num=1,
            payload=payload,
            links=links,
            urls=urls,
            audit_id="aud-pub-1",
        )
        conn.commit()
        assert len(rows) == 1

    # 故障注入 4: 并发过期版本号发布（expected=1，实际=2）-> 0 行变更、现有关联未删！
    with psycopg.connect(_raw_dsn(PG_URL), autocommit=False) as conn:
        stale = _exec_publish_cte(
            conn,
            program_id=pid,
            expected_version=1,
            new_ver_id="ver-stale",
            next_num=2,
            payload={**payload, "title": "过期覆盖"},
            links=[],
            urls=[],
            audit_id="aud-stale",
        )
        conn.commit()
        assert stale == []

    with Session() as s:
        assert s.get(CuratedProgramRecord, pid).row_version == 2
        assert len(s.scalars(select(ProgramAnnouncementLink)).all()) == 1
        assert len(s.scalars(select(AuditLog)).all()) == 1
    eng.dispose()
