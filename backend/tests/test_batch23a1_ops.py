from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from alembic.config import Config
from sqlalchemy import create_engine, inspect, select
from sqlalchemy.orm import sessionmaker

from alembic import command
from app.admin_ops import (
    ForbiddenRoleError,
    OperatorPrincipal,
    VersionConflictError,
    apply_feed_update_correction,
    sanitize_audit_payload,
    submit_feed_proposal,
)
from app.check_updates import upsert_feed_updates
from app.db import Base
from app.models import AuditLog, Institution, SourceFeedProposal, SourceFeedUpdate


def _make_alembic_cfg(db_url: str) -> Config:
    backend_dir = Path(__file__).resolve().parent.parent
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.attributes["database_url"] = db_url
    return cfg


def test_alembic_upgrade_downgrade_reupgrade_sqlite(tmp_path: Path):
    db_file = tmp_path / "test_23a1.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    cfg = _make_alembic_cfg(db_url)

    command.upgrade(cfg, "head")
    eng = create_engine(db_url)
    insp = inspect(eng)
    cols = {c["name"] for c in insp.get_columns("source_feed_update")}
    assert "raw_title" in cols
    assert "is_hidden" in cols
    assert "row_version" in cols
    assert "manual_verified_at" in cols
    assert insp.has_table("admin_operator")
    assert insp.has_table("source_feed_proposal")
    eng.dispose()

    command.downgrade(cfg, "c1channelmeta01")
    eng2 = create_engine(db_url)
    insp2 = inspect(eng2)
    cols2 = {c["name"] for c in insp2.get_columns("source_feed_update")}
    assert "raw_title" not in cols2
    assert not insp2.has_table("admin_operator")
    assert not insp2.has_table("source_feed_proposal")
    eng2.dispose()

    command.upgrade(cfg, "head")
    eng3 = create_engine(db_url)
    insp3 = inspect(eng3)
    assert insp3.has_table("admin_operator")
    assert insp3.has_table("source_feed_proposal")
    eng3.dispose()


def test_alembic_postgresql_offline_sql_compiles():
    """在无运行态 Postgres 容器时，离线编译 PostgreSQL 方言 DDL 校验零语法/类型错误。"""
    import io
    from contextlib import redirect_stdout

    cfg = _make_alembic_cfg("postgresql+psycopg://user:pass@localhost:5432/baoyan_test")
    buf = io.StringIO()
    with redirect_stdout(buf):
        command.upgrade(cfg, "c1channelmeta01:d1batch23a", sql=True)
    sql_out = buf.getvalue()
    assert "ALTER TABLE source_feed_update" in sql_out
    assert "CREATE TABLE admin_operator" in sql_out
    assert "CREATE TABLE source_feed_proposal" in sql_out
    assert "is_hidden BOOLEAN DEFAULT false NOT NULL" in sql_out


def _seed_feed(session):
    session.add(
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
    now = datetime(2026, 12, 29, 8, 0, tzinfo=UTC)
    session.add(
        SourceFeedUpdate(
            id="thu-3264",
            institution_id="003",
            source_url="https://yz.tsinghua.edu.cn/zsxx/bszs/tjms.htm",
            title="182026.09 2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求",
            raw_title="182026.09 2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求",
            article_url="https://yz.tsinghua.edu.cn/info/1011/3264.htm",
            title_hash="hash-initial",
            published_at_raw=None,
            published_date=None,
            first_seen_at=now,
            is_hidden=False,
            row_version=1,
        )
    )
    session.commit()
    return now


def test_rbac_concurrency_and_audit_rollback_atomicity():
    eng = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(eng)
    Session = sessionmaker(bind=eng)
    viewer = OperatorPrincipal(id="v1", name="观察员", role="viewer")
    editor = OperatorPrincipal(id="e1", name="编辑", role="editor")
    admin = OperatorPrincipal(id="a1", name="管理员", role="admin")

    with Session() as s:
        t0 = _seed_feed(s)

        # viewer 和 editor 无法直接修改公开公告
        with pytest.raises(ForbiddenRoleError):
            apply_feed_update_correction(
                s,
                principal=viewer,
                feed_id="thu-3264",
                expected_version=1,
                corrected_title="x",
                reason="越权测试",
            )
        with pytest.raises(ForbiddenRoleError):
            apply_feed_update_correction(
                s,
                principal=editor,
                feed_id="thu-3264",
                expected_version=1,
                corrected_title="x",
                reason="越权测试",
            )

        # editor 可以提交提案（不改变公开字段）
        prop = submit_feed_proposal(
            s,
            principal=editor,
            feed_id="thu-3264",
            base_row_version=1,
            proposed_title="2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求",
            proposed_published_date="2026-09-18",
            reason="清华分节点日期粘连修正",
        )
        assert s.get(SourceFeedProposal, prop.id) is not None
        assert s.get(SourceFeedUpdate, "thu-3264").row_version == 1

        # 审计写入失败时，业务字段与 row_version 必须全部回滚
        def _boom():
            raise RuntimeError("simulated audit_log write failure")

        with pytest.raises(RuntimeError, match="simulated audit_log"):
            apply_feed_update_correction(
                s,
                principal=admin,
                feed_id="thu-3264",
                expected_version=1,
                corrected_title="不应落库",
                corrected_published_date="2026-09-18",
                mark_verified=True,
                reason="事务回滚测试",
                before_audit_hook=_boom,
            )

        s.expire_all()
        rec_after_fail = s.get(SourceFeedUpdate, "thu-3264")
        assert rec_after_fail is not None
        assert rec_after_fail.row_version == 1
        assert rec_after_fail.corrected_title is None
        assert rec_after_fail.manual_verified_at is None

        # 并发修改：两个请求都基于 version=1，第一个成功，第二个报 VersionConflictError (409)
        res1 = apply_feed_update_correction(
            s,
            principal=admin,
            feed_id="thu-3264",
            expected_version=1,
            corrected_title="2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求",
            corrected_published_date="2026-09-18",
            attribution_level="school",
            mark_verified=True,
            reason="核验清华 3264.htm 官方日期",
        )
        assert res1["row_version"] == 2
        assert res1["published_date"] == "2026-09-18"

        with pytest.raises(VersionConflictError) as exc_info:
            apply_feed_update_correction(
                s,
                principal=admin,
                feed_id="thu-3264",
                expected_version=1,
                corrected_title="过期并发提交",
                reason="冲突测试",
            )
        assert exc_info.value.latest["row_version"] == 2

        # 重复采集两次不能覆盖人工核验与隐藏状态，且保留 first_seen_at
        upsert_feed_updates(
            s,
            [
                {
                    "institution_id": "003",
                    "source_url": "https://yz.tsinghua.edu.cn/zsxx/bszs/tjms.htm",
                    "title": "182026.09 脏标题回退",
                    "article_url": "https://yz.tsinghua.edu.cn/info/1011/3264.htm",
                    "published_at_raw": None,
                    "published_date": None,
                }
            ],
            t0 + timedelta(days=1),
        )
        s.expire_all()
        rec_final = s.get(SourceFeedUpdate, "thu-3264")
        assert rec_final is not None
        assert rec_final.title == "2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求"
        assert rec_final.published_date == "2026-09-18"
        assert rec_final.raw_title.startswith("182026.09")
        assert rec_final.first_seen_at.replace(tzinfo=None) == t0.replace(tzinfo=None)

        logs = s.scalars(select(AuditLog).where(AuditLog.entity_id == "thu-3264")).all()
        assert len(logs) == 1
        assert logs[0].actor_id == "a1"
        assert logs[0].action == "feed_update.correct"


def test_sanitize_audit_payload_redacts_credentials():
    cleaned = sanitize_audit_payload(
        {"adminToken": "abc", "nested": {"sync_code": "BY-1-2", "ok": 1}}
    )
    assert cleaned["adminToken"] == "[REDACTED]"
    assert cleaned["nested"]["sync_code"] == "[REDACTED]"
    assert cleaned["nested"]["ok"] == 1
