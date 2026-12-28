from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient

from alembic import command
from app.config import get_settings
from app.db import configure_database, get_session_factory
from app.domain import DEMO_NOW, compute_batch_status
from app.main import create_app
from app.models import LoginCode, OpportunityBatch, User
from app.security import hmac_sha256
from app.seed import seed_demo_notices, seed_moe_baseline


@pytest.fixture()
def client(tmp_path: Path):
    db_file = tmp_path / "test_baoyan.sqlite3"
    db_url = f"sqlite:///{db_file.as_posix()}"

    # 运行真实 Alembic 迁移（空库 -> head）
    alembic_cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    alembic_cfg.set_main_option(
        "script_location", str(Path(__file__).resolve().parent.parent / "alembic")
    )
    alembic_cfg.attributes["database_url"] = db_url
    command.upgrade(alembic_cfg, "head")

    configure_database(db_url)
    factory = get_session_factory()
    with factory() as session:
        inst_1, _ = seed_moe_baseline(session)
        assert inst_1 == 112
        # 幂等重跑
        inst_2, camp_2 = seed_moe_baseline(session)
        assert inst_2 == 0
        assert camp_2 == 0
        assert seed_demo_notices(session) == 11
        assert seed_demo_notices(session) == 0

    app = create_app()
    with TestClient(app) as tc:
        yield tc


def _login(client: TestClient, email: str) -> str:
    res = client.post("/api/v1/auth/request-code", json={"email": email})
    assert res.status_code == 200, res.text
    code = res.json()["devCode"]
    ver = client.post("/api/v1/auth/verify", json={"email": email, "code": code})
    assert ver.status_code == 200, ver.text
    return ver.json()["token"]


def test_health_and_request_id(client: TestClient):
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"
    assert res.headers.get("X-Request-ID")


def test_a01_coverage_baseline_honest_counts(client: TestClient):
    res = client.get("/api/v1/coverage")
    assert res.status_code == 200
    body = res.json()
    assert body["stats"]["total211"] == 112
    assert body["stats"]["total985"] == 39
    assert body["stats"]["only211"] == 73
    assert body["stats"]["mappedUnitCount"] is None
    assert body["stats"]["verifiedSourceCount"] == 0
    assert body["stats"]["coverageDenominatorPending"] is True

    geo = client.get("/api/v1/coverage", params={"q": "中国地质大学"}).json()
    assert geo["total"] == 1
    assert len(geo["data"][0]["campusNotes"]) == 2

    navy = client.get("/api/v1/coverage", params={"q": "海军军医大学"}).json()
    assert navy["total"] == 1
    assert navy["data"][0]["id"] == "050"


def test_b01_b02_notices_filters(client: TestClient):
    tier211 = client.get("/api/v1/notices", params={"tier": "211"}).json()
    assert any(item["tier"] == "985" for item in tier211["data"])
    assert any(item["tier"] == "211" for item in tier211["data"])
    assert all(item["tier"] in {"985", "211"} for item in tier211["data"])

    only211 = client.get("/api/v1/notices", params={"tier": "仅211非985"}).json()
    assert all(item["tier"] == "211" for item in only211["data"])

    hit = client.get("/api/v1/notices", params={"q": "081200 云岫"}).json()
    assert hit["total"] == 1
    assert hit["data"][0]["id"] == "yunxiu-cs-summer-2027"

    by_ann = client.get(
        "/api/v1/notices", params={"announcementYear": "2026", "includeEnded": "true"}
    ).json()
    assert by_ann["total"] == 1
    assert by_ann["data"][0]["id"] == "moshan-math-2026-for-2027"

    by_adm_2026 = client.get(
        "/api/v1/notices", params={"admissionYear": "2026", "includeEnded": "true"}
    ).json()
    assert by_adm_2026["total"] == 0

    refs = client.get("/api/v1/notices", params={"tab": "reference"}).json()
    assert refs["total"] == 1
    assert refs["data"][0]["isReferenceOnly"] is True


def test_c03_c04_status_and_calendar(client: TestClient):
    with get_session_factory()() as session:
        b1 = session.get(OpportunityBatch, "yunxiu-cs-summer-2027-b1")
        assert b1 is not None
        assert (
            compute_batch_status(b1, datetime.fromisoformat("2027-06-08T16:59:59+08:00"))
            == "报名中"
        )
        assert (
            compute_batch_status(b1, datetime.fromisoformat("2027-06-08T17:00:00+08:00"))
            == "已截止"
        )

        st = session.get(OpportunityBatch, "songting-data-summer-2027-b1")
        assert st is not None
        assert (
            compute_batch_status(st, datetime.fromisoformat("2027-06-10T23:59:59+08:00"))
            == "开始时间未说明"
        )
        assert (
            compute_batch_status(st, datetime.fromisoformat("2027-06-11T00:00:00+08:00"))
            == "已截止"
        )

    cal = client.get("/api/v1/calendar").json()
    # 延期后的第二批应落在 06-11，rolling_until 应落在 06-20
    june_11_ids = [item["batchId"] for item in cal["byDate"]["2027-06-11"]]
    assert "yunxiu-cs-summer-2027-b2" in june_11_ids
    june_20_ids = [item["batchId"] for item in cal["byDate"]["2027-06-20"]]
    assert "nanshan-optics-summer-2027-b1" in june_20_ids

    unscheduled_ids = {item["batchId"] for item in cal["unscheduled"]}
    assert "xiyuan-cs-pre-2027-b1" in unscheduled_ids
    assert "qinghe-software-formal-2027-b1" in unscheduled_ids
    # 已撤销不应出现在有效日历或待确认列表
    assert "linze-bio-2027-b1" not in unscheduled_ids


def test_b04_b05_auth_isolation_and_reminders(client: TestClient):
    # 未登录访问个人接口 -> 401
    assert client.get("/api/v1/me/applications").status_code == 401

    # 请求验证码 cooldown 限流
    r1 = client.post("/api/v1/auth/request-code", json={"email": "alice@example.edu.cn"})
    assert r1.status_code == 200
    r2 = client.post("/api/v1/auth/request-code", json={"email": "alice@example.edu.cn"})
    assert r2.status_code == 429

    # 错误验证码拒绝
    bad = client.post(
        "/api/v1/auth/verify", json={"email": "alice@example.edu.cn", "code": "000000"}
    )
    assert bad.status_code == 400

    # 正确验证登录
    good = client.post(
        "/api/v1/auth/verify",
        json={"email": "alice@example.edu.cn", "code": r1.json()["devCode"]},
    )
    assert good.status_code == 200
    alice_headers = {"Authorization": f"Bearer {good.json()['token']}"}

    # 过期验证码拒绝
    bob_req = client.post("/api/v1/auth/request-code", json={"email": "bob@example.edu.cn"})
    bob_code = bob_req.json()["devCode"]
    settings = get_settings()
    bob_hash = hmac_sha256(settings.session_secret, "bob@example.edu.cn", purpose="email_lookup")
    with get_session_factory()() as session:
        rec = session.query(LoginCode).filter(LoginCode.email_lookup_hash == bob_hash).first()
        assert rec is not None
        rec.expires_at = datetime.now(UTC) - timedelta(seconds=10)
        session.commit()
    assert (
        client.post(
            "/api/v1/auth/verify", json={"email": "bob@example.edu.cn", "code": bob_code}
        ).status_code
        == 400
    )

    # 先收藏再加入第二批（重复加入幂等）
    batch_id = "yunxiu-cs-summer-2027-b2"
    assert (
        client.post(
            "/api/v1/me/saved", json={"batch_id": batch_id}, headers=alice_headers
        ).status_code
        == 201
    )
    app1 = client.post(
        "/api/v1/me/applications", json={"batch_id": batch_id}, headers=alice_headers
    )
    assert app1.status_code == 201
    assert app1.json()["created"] is True
    app_id = app1.json()["data"]["id"]

    app2 = client.post(
        "/api/v1/me/applications", json={"batch_id": batch_id}, headers=alice_headers
    )
    assert app2.json()["created"] is False

    # 备注加密保存 & 站内消息幂等生成（1 条延期变更 + 2 条未来临期提醒）
    patched = client.patch(
        f"/api/v1/me/applications/{app_id}",
        json={"note": "Alice 私人备注"},
        headers=alice_headers,
    )
    assert patched.status_code == 200
    assert patched.json()["data"]["note"] == "Alice 私人备注"

    msgs_1 = client.get("/api/v1/me/messages", headers=alice_headers).json()["data"]
    msgs_2 = client.get("/api/v1/me/messages", headers=alice_headers).json()["data"]
    assert len(msgs_1) == 3
    assert len(msgs_2) == 3
    assert sum(1 for m in msgs_1 if m["kind"] == "已变更") == 1
    assert sum(1 for m in msgs_1 if m["kind"] == "临期提醒") == 2

    # 邮件默认关闭
    prefs = client.get("/api/v1/me/preferences", headers=alice_headers).json()["data"]
    assert prefs["emailEnabled"] is False

    # 普通学生访问运营后台 -> 403
    assert client.get("/api/v1/admin/overview", headers=alice_headers).status_code == 403

    # 跨账号隔离：Charlies 不能读改删 Alice 的申请记录
    charlie_token = _login(client, "charlie@example.edu.cn")
    charlie_headers = {"Authorization": f"Bearer {charlie_token}"}
    assert client.get("/api/v1/me/applications", headers=charlie_headers).json()["data"] == []
    assert (
        client.patch(
            f"/api/v1/me/applications/{app_id}",
            json={"progress": "已放弃"},
            headers=charlie_headers,
        ).status_code
        == 404
    )
    assert (
        client.delete(f"/api/v1/me/applications/{app_id}", headers=charlie_headers).status_code
        == 404
    )

    # 运营角色可查看审核队列统计
    charlie_hash = hmac_sha256(
        settings.session_secret, "charlie@example.edu.cn", purpose="email_lookup"
    )
    with get_session_factory()() as session:
        charlie = (
            session.query(User)
            .filter(User.email_lookup_hash == charlie_hash)
            .first()
        )
        assert charlie is not None
        charlie.role = "operator"
        session.commit()
    overview = client.get("/api/v1/admin/overview", headers=charlie_headers)
    assert overview.status_code == 200
    assert overview.json()["institutionBaseline"] == 112
    assert overview.json()["pendingReviewTasks"] == 1

    # 移除申请保留收藏（docs/product.md S5）
    assert (
        client.delete(
            f"/api/v1/me/applications/{app_id}", headers=alice_headers
        ).status_code
        == 200
    )
    assert len(client.get("/api/v1/me/saved", headers=alice_headers).json()["data"]) == 1

    # 注销账号后清空个人数据并失效会话
    assert client.delete("/api/v1/me/account", headers=alice_headers).status_code == 200
    assert client.get("/api/v1/me/saved", headers=alice_headers).status_code == 401
    assert DEMO_NOW.year == 2027
