from __future__ import annotations

import json
from pathlib import Path

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient

from alembic import command
from app.config import get_settings
from app.coverage_import import import_coverage_payload
from app.db import configure_database, get_session_factory
from app.main import create_app
from app.models import AuditLog, OfficialSource, User
from app.security import hmac_sha256
from app.seed import seed_moe_baseline

SEEDS_DIR = Path(__file__).resolve().parent.parent / "seeds"


@pytest.fixture()
def env(tmp_path: Path):
    db_file = tmp_path / "test_cov_import.sqlite3"
    db_url = f"sqlite:///{db_file.as_posix()}"
    alembic_cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    alembic_cfg.set_main_option(
        "script_location", str(Path(__file__).resolve().parent.parent / "alembic")
    )
    alembic_cfg.attributes["database_url"] = db_url
    command.upgrade(alembic_cfg, "head")

    configure_database(db_url)
    with get_session_factory()() as session:
        seed_moe_baseline(session)
        yield session


def test_coverage_import_validation_rules(env):
    bad_payload = {
        "admission_year": "2028",
        "units": [
            {
                "institution_id": "999",
                "campus_name": "本部",
                "unit_name": "不存在学校",
                "assertion_type": "pending",
            },
            {
                "institution_id": "003",
                "campus_name": "校本部",
                "unit_name": "某学院",
                "assertion_type": "unified",
                # 缺少 evidence_note / evidence_url
            },
            {
                "institution_id": "003",
                "campus_name": "校本部",
                "unit_name": "另一学院",
                "assertion_type": "not_applicable",
            },
        ],
        "sources": [
            {
                "institution_id": "003",
                "campus_name": "校本部",
                "unit_name": "研究生院",
                "url": "javascript:alert(1)",
                "source_kind": "html_list",
            }
        ],
    }
    res = import_coverage_payload(env, bad_payload)
    assert res.ok is False
    assert len(res.errors) == 4
    assert env.query(OfficialSource).count() == 0


def test_coverage_import_template_idempotent_and_api_rbac(env):
    template = json.loads((SEEDS_DIR / "coverage_ledger_template.json").read_text(encoding="utf-8"))

    dry = import_coverage_payload(env, template, dry_run=True)
    assert dry.ok is True
    assert env.query(OfficialSource).count() == 0

    app = create_app()
    settings = get_settings()
    with TestClient(app) as client:
        req = client.post("/api/v1/auth/request-code", json={"email": "lead@example.edu.cn"})
        code = req.json()["devCode"]
        ver = client.post(
            "/api/v1/auth/verify", json={"email": "lead@example.edu.cn", "code": code}
        )
        headers = {"Authorization": f"Bearer {ver.json()['token']}"}

        # 学生无权导入
        assert (
            client.post("/api/v1/admin/coverage/import", json=template, headers=headers).status_code
            == 403
        )

        # 提升为 operator 后可导入，且二次导入幂等
        user_hash = hmac_sha256(
            settings.session_secret, "lead@example.edu.cn", purpose="email_lookup"
        )
        user = env.query(User).filter(User.email_lookup_hash == user_hash).first()
        assert user is not None
        user.role = "operator"
        env.commit()

        first = client.post(
            "/api/v1/admin/coverage/import", json=template, headers=headers
        )
        assert first.status_code == 200
        assert first.json()["unitsCreated"] == 2
        assert first.json()["sourcesCreated"] == 1

        # 导入后 enabled 强制为 False
        src = env.query(OfficialSource).first()
        assert src is not None
        assert src.enabled is False

        second = client.post(
            "/api/v1/admin/coverage/import", json=template, headers=headers
        )
        assert second.status_code == 200
        assert second.json()["unitsCreated"] == 0
        assert second.json()["sourcesCreated"] == 0

        # 写入审计日志且覆盖率接口绝不虚标 100%
        assert env.query(AuditLog).filter(AuditLog.action == "coverage.import").count() == 2
        cov = client.get("/api/v1/coverage").json()
        assert cov["stats"]["verifiedSourceCount"] == 0
        assert cov["stats"]["coverageDenominatorPending"] is True


def test_p6_batch1_highrisk_ledger_validates_and_stays_disabled(env):
    batch1 = json.loads((SEEDS_DIR / "coverage_batch1_highrisk.json").read_text(encoding="utf-8"))
    first = import_coverage_payload(env, batch1)
    assert first.ok is True, first.errors
    assert first.units_created == 17
    assert first.sources_created == 18
    assert all(src.enabled is False for src in env.query(OfficialSource).all())

    # 幂等重跑
    second = import_coverage_payload(env, batch1)
    assert second.ok is True
    assert second.units_created == 0
    assert second.sources_created == 0


def test_p6_all_five_batches_cover_112_baseline_idempotently(env):
    batch_files = [
        "coverage_batch1_highrisk.json",
        "coverage_batch2_985.json",
        "coverage_batch3_north_ne.json",
        "coverage_batch4_east_central.json",
        "coverage_batch5_south_west.json",
    ]
    seen_ids: set[str] = set()
    total_units = 0
    total_sources = 0

    for fname in batch_files:
        payload = json.loads((SEEDS_DIR / fname).read_text(encoding="utf-8"))
        res = import_coverage_payload(env, payload)
        assert res.ok is True, f"{fname}: {res.errors}"
        total_units += res.units_created
        total_sources += res.sources_created
        for u in payload["units"]:
            seen_ids.add(u["institution_id"])
        for s in payload["sources"]:
            assert ".edu.cn" in s["url"]

    assert len(seen_ids) == 112
    assert total_units == 119
    assert total_sources == 120
    assert all(src.enabled is False for src in env.query(OfficialSource).all())

    # 全部重跑必须完全幂等
    for fname in batch_files:
        payload = json.loads((SEEDS_DIR / fname).read_text(encoding="utf-8"))
        res = import_coverage_payload(env, payload)
        assert res.ok is True
        assert res.units_created == 0
        assert res.sources_created == 0


def test_p6_batch6_and_batch7_validate_and_stay_pending_disabled(env):
    batch6 = json.loads((SEEDS_DIR / "coverage_batch6_subportals.json").read_text(encoding="utf-8"))
    b6_first = import_coverage_payload(env, batch6)
    assert b6_first.ok is True, b6_first.errors
    assert b6_first.units_created == 9
    assert b6_first.sources_created == 9
    b6_second = import_coverage_payload(env, batch6)
    assert b6_second.ok is True
    assert b6_second.units_created == 0
    assert b6_second.sources_created == 0

    batch7 = json.loads((SEEDS_DIR / "coverage_batch7_colleges.json").read_text(encoding="utf-8"))
    b7_dry = import_coverage_payload(env, batch7, dry_run=True)
    assert b7_dry.ok is True, b7_dry.errors
    assert len(batch7["units"]) >= 2500
    assert len(batch7["sources"]) >= 2500
    assert all(u["assertion_type"] == "pending" for u in batch7["units"])
    assert all(s["check_policy"] == "manual" for s in batch7["sources"])
    assert all(
        "cas_login" not in s["url"].lower() and "sso." not in s["url"].lower()
        for s in batch7["sources"]
    )
    assert all(
        (".edu.cn" in s["url"]) or ("医院" in s["unit_name"]) for s in batch7["sources"]
    )
    # 所有真实已落库来源仍强制保持禁用
    assert all(src.enabled is False for src in env.query(OfficialSource).all())


def test_coverage_detail_and_admin_sources_pagination(env):
    batch1 = json.loads((SEEDS_DIR / "coverage_batch1_highrisk.json").read_text(encoding="utf-8"))
    assert import_coverage_payload(env, batch1).ok is True

    app = create_app()
    settings = get_settings()
    with TestClient(app) as client:
        cov = client.get("/api/v1/coverage")
        assert cov.status_code == 200
        body = cov.json()
        assert body["stats"]["totalSources"] == 18
        assert body["stats"]["enabledSourceCount"] == 0
        assert body["stats"]["coverageDenominatorPending"] is True
        assert body["meta"]["live"] is True

        detail = client.get("/api/v1/coverage/003")
        assert detail.status_code == 200
        d = detail.json()["data"]
        assert d["institution"]["id"] == "003"
        assert len(d["schoolPortals"]) + len(d["colleges"]) >= 1

        assert client.get("/api/v1/coverage/999").status_code == 404

        # 管理员分页搜索
        req = client.post("/api/v1/auth/request-code", json={"email": "ops2@example.edu.cn"})
        ver = client.post(
            "/api/v1/auth/verify",
            json={"email": "ops2@example.edu.cn", "code": req.json()["devCode"]},
        )
        headers = {"Authorization": f"Bearer {ver.json()['token']}"}
        assert client.get("/api/v1/admin/sources", headers=headers).status_code == 403

        user_hash = hmac_sha256(
            settings.session_secret, "ops2@example.edu.cn", purpose="email_lookup"
        )
        user = env.query(User).filter(User.email_lookup_hash == user_hash).first()
        assert user is not None
        user.role = "operator"
        env.commit()

        page1 = client.get(
            "/api/v1/admin/sources?page=1&pageSize=5&enabled=false", headers=headers
        )
        assert page1.status_code == 200
        p = page1.json()
        assert p["total"] == 18
        assert p["totalPages"] == 4
        assert p["enabledCount"] == 0
        assert len(p["data"]) == 5
        assert all("schoolName" in row and "unitName" in row for row in p["data"])


def test_directory_search_and_shadow_candidates_hide_pii(env):
    from app.crawler.pipeline import run_fixture_replay
    from app.crawler.types import RawFetchedDocument

    batch1 = json.loads((SEEDS_DIR / "coverage_batch1_highrisk.json").read_text(encoding="utf-8"))
    assert import_coverage_payload(env, batch1).ok is True

    src = env.query(OfficialSource).first()
    assert src is not None

    docs = [
        RawFetchedDocument(
            url="https://yz.tsinghua.edu.cn/test-real-notice.htm",
            title_raw="清华大学 2028 年推荐免试研究生招生通知",
            body_text="网上报名截止时间为 2027 年 9 月 15 日 17:00，欢迎申请。",
            school="清华大学",
            unit="研究生院",
            city="北京",
            province="北京",
            tier="985",
        ),
        RawFetchedDocument(
            url="https://yz.tsinghua.edu.cn/test-pii-notice.htm",
            title_raw="清华大学拟入营名单（含身份证号测试）",
            body_text="身份证号 110101200001011234 手机号 13800138000",
            school="清华大学",
            unit="研究生院",
            city="北京",
            province="北京",
            tier="985",
        ),
    ]
    run_fixture_replay(
        env,
        source_id=src.id,
        docs=docs,
        source_verified=False,
        shadow_mode=True,
    )

    app = create_app()
    with TestClient(app) as client:
        # 别名检索（“清华”应命中 003）
        s = client.get("/api/v1/directory/search?q=清华")
        assert s.status_code == 200
        assert s.json()["total"] >= 1
        assert any(row["institutionId"] == "003" for row in s.json()["data"])

        # 公开 shadow-candidates 必须严格隐藏 suspected_pii 记录
        sc = client.get("/api/v1/shadow-candidates")
        assert sc.status_code == 200
        items = sc.json()["data"]
        assert len(items) == 1
        assert "110101200001011234" not in json.dumps(items, ensure_ascii=False)
        assert items[0]["reasonCode"] != "suspected_pii"
        assert sc.json()["meta"]["shadowOnly"] is True


def test_neon_url_normalizer_and_shadow_title_filter():
    from app.db import normalize_database_url
    from app.shadow_pilot import _extract_title

    assert (
        normalize_database_url("postgres://u:p@ep-x-pooler.aws.neon.tech/db?sslmode=require")
        == "postgresql+psycopg://u:p@ep-x-pooler.aws.neon.tech/db?sslmode=require"
    )
    assert (
        normalize_database_url("postgresql://u:p@ep-x.aws.neon.tech/db?sslmode=require")
        == "postgresql+psycopg://u:p@ep-x.aws.neon.tech/db?sslmode=require"
    )
    assert normalize_database_url("sqlite:///./test.db") == "sqlite:///./test.db"

    noisy_tongji = (
        '<h2>信息来源： 发布日期: 2026-07-22 浏览次数: _showDynClicks("wbnews", 1, 2)</h2>'
        "<h1>同济大学2027年接收推荐免试研究生通知</h1>"
    )
    assert _extract_title(noisy_tongji, "备用标题") == "同济大学2027年接收推荐免试研究生通知"
    noisy_pku = '<h2>" + str + "</h2>'
    assert _extract_title(noisy_pku, "北京大学智能学院夏令营通知") == "北京大学智能学院夏令营通知"






