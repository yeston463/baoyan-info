from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.admin_ops import OperatorPrincipal, apply_feed_update_correction
from app.db import Base
from app.models import AuditLog, Institution, SourceFeedUpdate
from scripts.fix_batch22e_glued_dates import (
    apply_repair_plan,
    build_repair_plan,
    rollback_from_backup,
)


def _seed_repair_db():
    eng = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(eng)
    Session = sessionmaker(bind=eng)
    now = datetime(2026, 12, 29, 4, 0, tzinfo=UTC)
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
        s.add_all(
            [
                # 1. 正常粘连日期，应被修复
                SourceFeedUpdate(
                    id="thu-3264",
                    institution_id="003",
                    source_url="https://yz.tsinghua.edu.cn/zsxx/bszs/tjms.htm",
                    title="182026.09 2027年推荐免试直硕、直博生履行正式报名手续的通知",
                    article_url="https://yz.tsinghua.edu.cn/info/1011/3264.htm",
                    title_hash="h1",
                    published_at_raw=None,
                    published_date=None,
                    first_seen_at=now,
                    row_version=1,
                ),
                # 2. 已有有效日期与新解析不同 -> 冲突项，禁止自动改写
                SourceFeedUpdate(
                    id="thu-conflict",
                    institution_id="003",
                    source_url="https://yz.tsinghua.edu.cn/zsxx/bszs/tjms.htm",
                    title="102026.09 清华大学2027年推荐免试调剂信息",
                    article_url="https://yz.tsinghua.edu.cn/info/1011/3258.htm",
                    title_hash="h2",
                    published_at_raw="2026-09-12",
                    published_date="2026-09-12",
                    first_seen_at=now,
                    row_version=1,
                ),
                # 3. 已人工核验 -> 跳过
                SourceFeedUpdate(
                    id="thu-verified",
                    institution_id="003",
                    source_url="https://yz.tsinghua.edu.cn/zsxx/bszs/tjms.htm",
                    title="052026.09 某已核验公告",
                    article_url="https://yz.tsinghua.edu.cn/info/1011/3200.htm",
                    title_hash="h3",
                    published_at_raw="2026-09-05",
                    published_date="2026-09-05",
                    manual_verified_at=now,
                    manual_verified_by="a1",
                    first_seen_at=now,
                    row_version=2,
                ),
            ]
        )
        s.commit()
    return Session


def test_repair_plan_apply_idempotent_backup_protect_and_rollback(tmp_path: Path):
    Session = _seed_repair_db()
    backup_file = tmp_path / "b23a3_backup.json"

    with Session() as s:
        plan = build_repair_plan(s)
        assert plan["planned_count"] == 1
        assert plan["planned"][0]["id"] == "thu-3264"
        assert plan["conflict_count"] == 1
        assert plan["conflicts"][0]["id"] == "thu-conflict"
        assert plan["skipped_count"] == 1
        assert plan["skipped"][0]["id"] == "thu-verified"

        # 异常中断：零半写回滚
        boom_backup = tmp_path / "b23a3_boom.json"
        with pytest.raises(RuntimeError, match="mid-tx crash"):
            apply_repair_plan(
                s,
                plan,
                batch_id="batch-boom",
                backup_path=boom_backup,
                before_commit_hook=lambda: (_ for _ in ()).throw(RuntimeError("mid-tx crash")),
            )
        s.expire_all()
        assert s.get(SourceFeedUpdate, "thu-3264").row_version == 1
        assert s.get(SourceFeedUpdate, "thu-3264").published_date is None

        # 正式执行（首次修复）
        res = apply_repair_plan(s, plan, batch_id="batch-ok-1", backup_path=backup_file)
        assert res["applied_count"] == 1
        assert backup_file.exists()

        # 备份重名保护
        with pytest.raises(FileExistsError):
            apply_repair_plan(s, plan, batch_id="batch-dup", backup_path=backup_file)

        # 重复运行零新增
        plan2 = build_repair_plan(s)
        assert plan2["planned_count"] == 0

        # 修复后确认冲突项未动，且目标项保留 raw_title + 2027年
        rec = s.get(SourceFeedUpdate, "thu-3264")
        assert rec.published_date == "2026-09-18"
        assert rec.title == "2027年推荐免试直硕、直博生履行正式报名手续的通知"
        assert rec.raw_title.startswith("182026.09")
        assert rec.row_version == 2
        assert s.get(SourceFeedUpdate, "thu-conflict").published_date == "2026-09-12"

        # 模拟修复后管理员人工编辑了该条记录
        apply_feed_update_correction(
            s,
            principal=OperatorPrincipal(id="admin1", name="Admin", role="admin"),
            feed_id="thu-3264",
            expected_version=2,
            corrected_title="2027年推荐免试直硕、直博生履行正式报名手续的通知（人工补充）",
            reason="人工补充括号说明",
        )

        # 回滚必须跳过被人工编辑过的记录，不覆盖新修改
        rb_skip = rollback_from_backup(s, backup_file)
        assert rb_skip["restored_count"] == 0
        assert rb_skip["skipped_edited"][0]["id"] == "thu-3264"
        assert s.get(SourceFeedUpdate, "thu-3264").row_version == 3

        # 验证审计记录完整
        actions = [a.action for a in s.scalars(select(AuditLog)).all()]
        assert "feed_update.batch_repair" in actions
        assert "feed_update.correct" in actions


def test_rollback_succeeds_when_untouched(tmp_path: Path):
    Session = _seed_repair_db()
    backup_file = tmp_path / "b23a3_clean_rb.json"
    with Session() as s:
        plan = build_repair_plan(s)
        apply_repair_plan(s, plan, batch_id="batch-clean", backup_path=backup_file)
        rb = rollback_from_backup(s, backup_file)
        assert rb["restored_count"] == 1
        rec = s.get(SourceFeedUpdate, "thu-3264")
        assert rec.published_date is None
        assert rec.title.startswith("182026.09")
        assert rec.row_version == 3
