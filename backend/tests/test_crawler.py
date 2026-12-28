from __future__ import annotations

from pathlib import Path

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient

from alembic import command
from app.config import get_settings
from app.crawler import (
    HtmlListDetailAdapter,
    ManualSourceAdapter,
    PdfAttachmentAdapter,
    contains_suspected_pii,
    extract_notice_from_document,
    run_fixture_replay,
)
from app.db import configure_database, get_session_factory
from app.main import create_app
from app.models import (
    AuditLog,
    ChangeEvent,
    DocumentOpportunity,
    DocumentVersion,
    Opportunity,
    OpportunityBatch,
    ReviewTask,
    User,
)
from app.security import hmac_sha256

FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"


@pytest.fixture()
def db_session(tmp_path: Path):
    db_file = tmp_path / "test_crawler.sqlite3"
    db_url = f"sqlite:///{db_file.as_posix()}"

    alembic_cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    alembic_cfg.set_main_option(
        "script_location", str(Path(__file__).resolve().parent.parent / "alembic")
    )
    alembic_cfg.attributes["database_url"] = db_url
    command.upgrade(alembic_cfg, "head")

    configure_database(db_url)
    with get_session_factory()() as session:
        yield session


def test_html_adapter_list_and_date_context_extraction():
    adapter = HtmlListDetailAdapter()
    list_html = (FIXTURES_DIR / "list_page.html").read_text(encoding="utf-8")
    items = adapter.parse_list(list_html, "https://example.edu.cn/zs/index.htm")
    assert len(items) == 3
    assert items[0].url == "https://example.edu.cn/info/1001.htm"

    detail_html = (FIXTURES_DIR / "detail_clear.html").read_text(encoding="utf-8")
    doc = adapter.parse_detail(
        detail_html,
        "https://example.edu.cn/info/1001.htm",
        school="示例大学",
        campus="主校区",
        unit="软件学院",
        city="杭州",
        province="浙江",
        tier="985",
    )
    extracted = extract_notice_from_document(doc)
    assert extracted.phase == "夏令营"
    assert extracted.announcement_year == "2027"
    assert extracted.admission_year == "2028"
    assert extracted.deadline_precision == "datetime"
    assert extracted.deadline_end_at == "2027-06-18T17:00:00+08:00"
    assert extracted.apply_url == "https://example.edu.cn/apply/demo-se-2027"
    # C03: 网上报名、纸质邮寄、考核面试分别记录
    assert set(c.purpose for c in extracted.date_candidates) == {
        "网上报名",
        "纸质邮寄",
        "考核面试",
    }
    assert any(ev.field_name == "deadline" for ev in extracted.evidence)


def test_c01_shadow_mode_vs_publish_and_idempotent_replay(db_session):
    adapter = HtmlListDetailAdapter()
    detail_html = (FIXTURES_DIR / "detail_clear.html").read_text(encoding="utf-8")
    doc = adapter.parse_detail(
        detail_html,
        "https://example.edu.cn/info/1001.htm",
        school="示例大学",
        campus="主校区",
        unit="软件学院",
        city="杭州",
        province="浙江",
        tier="985",
    )

    # shadow_mode=True 时绝不直接发布到线上 Opportunity 表
    shadow_res = run_fixture_replay(
        db_session, source_id=None, docs=[doc], source_verified=True, shadow_mode=True
    )
    assert shadow_res[0]["action"] == "queue_review"
    assert shadow_res[0]["shadowBlocked"] is True
    assert db_session.query(Opportunity).count() == 0
    assert db_session.query(ReviewTask).count() == 1

    # 放行 shadow_mode=False 后可自动发布，且重复回放幂等
    pub_1 = run_fixture_replay(
        db_session, source_id=None, docs=[doc], source_verified=True, shadow_mode=False
    )
    assert pub_1[0]["action"] == "auto_publish"
    assert db_session.query(Opportunity).count() == 1
    assert db_session.query(DocumentVersion).count() == 1

    pub_2 = run_fixture_replay(
        db_session, source_id=None, docs=[doc], source_verified=True, shadow_mode=False
    )
    assert pub_2[0]["skippedDuplicateJob"] is True
    assert db_session.query(Opportunity).count() == 1


def test_c02_repost_dedupe_diff_campus_and_url_year_reuse(db_session):
    adapter = HtmlListDetailAdapter()
    detail_html = (FIXTURES_DIR / "detail_clear.html").read_text(encoding="utf-8")

    doc_col_a = adapter.parse_detail(
        detail_html,
        "https://example.edu.cn/col-a/1001.htm",
        school="示例大学",
        campus="主校区",
        unit="软件学院",
        city="杭州",
        province="浙江",
        tier="985",
    )
    doc_col_b_repost = adapter.parse_detail(
        detail_html,
        "https://example.edu.cn/col-b/2002.htm",
        school="示例大学",
        campus="主校区",
        unit="软件学院",
        city="杭州",
        province="浙江",
        tier="985",
    )

    run_fixture_replay(
        db_session, source_id=None, docs=[doc_col_a], source_verified=True, shadow_mode=False
    )
    repost_res = run_fixture_replay(
        db_session,
        source_id=None,
        docs=[doc_col_b_repost],
        source_verified=True,
        shadow_mode=False,
    )
    assert repost_res[0]["action"] == "duplicate_attach_source"
    assert db_session.query(Opportunity).count() == 1
    assert (
        db_session.query(DocumentOpportunity)
        .filter(DocumentOpportunity.relation_kind == "repost_source")
        .count()
        == 1
    )

    # 同校同标题但不同校区（使用略有不同的正文模拟独立校区通知）-> 保留独立机会
    manual = ManualSourceAdapter()
    doc_baoding = manual.build_document(
        url="https://example.edu.cn/baoding/1001.htm",
        title_raw="2027年软件工程暑期夏令营报名通知",
        body_text="保定校区独立举办，面向 2028 届本科生，网上报名截至 2027年6月22日 17:00。",
        school="示例大学",
        campus="保定校区",
        unit="软件学院",
        city="保定",
        province="河北",
        tier="985",
        published_at_raw="2027-06-02",
    )
    bd_res = run_fixture_replay(
        db_session, source_id=None, docs=[doc_baoding], source_verified=True, shadow_mode=False
    )
    assert bd_res[0]["action"] == "auto_publish"
    assert bd_res[0]["matchKind"] == "same_title_diff_campus"
    assert db_session.query(Opportunity).count() == 2

    # 同一 URL 复用于下一年度 -> 禁止覆盖往年项目，进入复核
    doc_next_year = manual.build_document(
        url="https://example.edu.cn/col-a/1001.htm",
        title_raw="2028年软件工程暑期夏令营报名通知",
        body_text="面向 2029 届本科生，网上报名截至 2028年6月18日 17:00。",
        school="示例大学",
        campus="主校区",
        unit="软件学院",
        city="杭州",
        province="浙江",
        tier="985",
        published_at_raw="2028-06-01",
    )
    yr_res = run_fixture_replay(
        db_session, source_id=None, docs=[doc_next_year], source_verified=True, shadow_mode=False
    )
    assert yr_res[0]["action"] == "queue_review"
    assert yr_res[0]["reasonCode"] == "url_reused_across_years"


def test_c04_c05_c06_extension_conflict_rolling_pdf_and_pii(db_session):
    adapter = HtmlListDetailAdapter()
    manual = ManualSourceAdapter()

    # 先发布主批次
    base_doc = adapter.parse_detail(
        (FIXTURES_DIR / "detail_clear.html").read_text(encoding="utf-8"),
        "https://example.edu.cn/info/base.htm",
        school="北湖大学",
        campus="主校区",
        unit="软件学院",
        city="上海",
        province="上海",
        tier="211",
    )
    run_fixture_replay(
        db_session, source_id=None, docs=[base_doc], source_verified=True, shadow_mode=False
    )

    # 唯一指向的延期公告自动更新并写入 ChangeEvent
    ext_doc = adapter.parse_detail(
        (FIXTURES_DIR / "detail_extension.html").read_text(encoding="utf-8"),
        "https://example.edu.cn/info/ext.htm",
        school="北湖大学",
        campus="主校区",
        unit="软件学院",
        city="上海",
        province="上海",
        tier="211",
    )
    ext_res = run_fixture_replay(
        db_session, source_id=None, docs=[ext_doc], source_verified=True, shadow_mode=False
    )
    assert ext_res[0]["action"] == "auto_update_extension"
    batch = db_session.query(OpportunityBatch).first()
    assert batch is not None
    assert batch.end_at == "2027-06-25T17:00:00+08:00"
    assert batch.version == 2
    assert db_session.query(ChangeEvent).count() == 1

    # 日期冲突进审核队列
    conflict_doc = adapter.parse_detail(
        (FIXTURES_DIR / "detail_conflict.html").read_text(encoding="utf-8"),
        "https://example.edu.cn/info/conflict.htm",
        school="北湖大学",
        campus="主校区",
        unit="物理学院",
        city="上海",
        province="上海",
        tier="211",
    )
    conf_res = run_fixture_replay(
        db_session, source_id=None, docs=[conflict_doc], source_verified=True, shadow_mode=False
    )
    assert conf_res[0]["action"] == "queue_review"
    assert conf_res[0]["reasonCode"] == "deadline_conflict"

    # rolling_until 保留双重语义
    rolling_doc = manual.build_document(
        url="https://example.edu.cn/info/rolling.htm",
        title_raw="光电学院夏令营报名通知",
        body_text="面向 2028 届本科生，招满即止，最晚至 2027年6月20日。",
        school="北湖大学",
        campus="主校区",
        unit="光电学院",
        city="上海",
        province="上海",
        tier="211",
        published_at_raw="2027-06-02",
    )
    roll_ext = extract_notice_from_document(rolling_doc)
    assert roll_ext.deadline_precision == "rolling_until"
    assert roll_ext.deadline_end_at == "2027-06-20"

    # 疑似学生身份证/手机号信息拦截
    pii_text = "面向 2028 届夏令营，考生身份证号：110101200501011234，网上报名截至 2027年6月20日。"
    assert contains_suspected_pii(pii_text) is True
    pii_doc = manual.build_document(
        url="https://example.edu.cn/info/pii.htm",
        title_raw="夏令营补充说明",
        body_text=pii_text,
        school="北湖大学",
        campus="主校区",
        unit="计算机学院",
        city="上海",
        province="上海",
        tier="211",
        published_at_raw="2027-06-03",
    )
    pii_res = run_fixture_replay(
        db_session, source_id=None, docs=[pii_doc], source_verified=True, shadow_mode=False
    )
    assert pii_res[0]["action"] == "queue_review"
    assert pii_res[0]["reasonCode"] == "suspected_pii"

    # 坏 PDF 返回错误且不抛异常
    pdf_adapter = PdfAttachmentAdapter()
    text, err, digest = pdf_adapter.inspect_bytes(b"not-a-pdf", "https://example.edu.cn/bad.pdf")
    assert text is None
    assert err == "invalid_or_unreadable_pdf"
    assert len(digest) == 64


def test_operator_review_resolution_and_audit(db_session):
    task = ReviewTask(
        task_kind="candidate_review",
        reason_code="deadline_conflict",
        priority=10,
        status="pending",
    )
    db_session.add(task)
    db_session.commit()

    app = create_app()
    settings = get_settings()
    with TestClient(app) as client:
        req = client.post("/api/v1/auth/request-code", json={"email": "op@example.edu.cn"})
        code = req.json()["devCode"]
        ver = client.post(
            "/api/v1/auth/verify", json={"email": "op@example.edu.cn", "code": code}
        )
        headers = {"Authorization": f"Bearer {ver.json()['token']}"}

        # 普通学生不能处置审核任务
        assert (
            client.post(
                f"/api/v1/admin/review-tasks/{task.id}/resolve",
                json={"decision": "approve", "reason": "越权测试"},
                headers=headers,
            ).status_code
            == 403
        )

        # 提升为 operator 后可处置并写审计日志
        op_hash = hmac_sha256(
            settings.session_secret, "op@example.edu.cn", purpose="email_lookup"
        )
        op_user = db_session.query(User).filter(User.email_lookup_hash == op_hash).first()
        assert op_user is not None
        op_user.role = "operator"
        db_session.commit()

        res = client.post(
            f"/api/v1/admin/review-tasks/{task.id}/resolve",
            json={"decision": "approve", "reason": "已对照学院 PDF 附件确认截止时间"},
            headers=headers,
        )
        assert res.status_code == 200
        assert res.json()["status"] == "resolved_approve"

        logs = (
            db_session.query(AuditLog)
            .filter(AuditLog.action == "review.approve", AuditLog.entity_id == task.id)
            .all()
        )
        assert len(logs) == 1
