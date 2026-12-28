from __future__ import annotations

from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient

from alembic import command
from app.config import get_settings
from app.db import configure_database, get_session_factory
from app.mailer import MemoryMailer
from app.main import create_app
from app.models import Application, DeliveryAttempt, OpportunityBatch, UserNotification
from app.seed import seed_demo_notices, seed_moe_baseline
from app.worker import enqueue_due_deliveries, process_pending_deliveries, run_reminder_tick


@pytest.fixture()
def env(tmp_path: Path):
    db_file = tmp_path / "test_worker.sqlite3"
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
        seed_demo_notices(session)
        yield session


def test_d03_d04_d05_d06_worker_outbox_retry_privacy_and_unsubscribe(env):
    settings = get_settings()
    app = create_app()
    with TestClient(app) as client:
        req = client.post("/api/v1/auth/request-code", json={"email": "student@example.edu.cn"})
        ver = client.post(
            "/api/v1/auth/verify",
            json={"email": "student@example.edu.cn", "code": req.json()["devCode"]},
        )
        headers = {"Authorization": f"Bearer {ver.json()['token']}"}

        # 加入延期至 06-11 17:00 的第二批（默认邮件关闭）
        created = client.post(
            "/api/v1/me/applications",
            json={"batch_id": "yunxiu-cs-summer-2027-b2"},
            headers=headers,
        )
        app_id = created.json()["data"]["id"]
        client.patch(
            f"/api/v1/me/applications/{app_id}",
            json={"note": "机密私人备注-绝不进邮件", "result": "候补"},
            headers=headers,
        )

        # 未开启邮件 -> 仅创建 in_app 投递
        enqueue_due_deliveries(env, now=datetime.fromisoformat("2027-06-07T10:00:00+08:00"))
        assert (
            env.query(DeliveryAttempt).filter(DeliveryAttempt.channel == "email").count() == 0
        )

        # 开启邮件 -> 补建 email 投递任务
        client.patch("/api/v1/me/preferences", json={"email_enabled": True}, headers=headers)
        mailer = MemoryMailer(fail_next=True)
        # 模拟 06-07 10:00：延期变更邮件立即到期；第一次发送失败应进入 retry，站内不重复
        enqueue_due_deliveries(env, now=datetime.fromisoformat("2027-06-07T10:00:00+08:00"))
        stats_1 = process_pending_deliveries(
            env, settings, mailer=mailer, now=datetime.fromisoformat("2027-06-07T10:00:00+08:00")
        )
        assert stats_1["failed"] == 1
        assert stats_1["sent"] == 1  # in_app delivered once

        # 重试后邮件成功，且不含私人备注与结果；包含可用退订链接
        stats_2 = process_pending_deliveries(
            env, settings, mailer=mailer, now=datetime.fromisoformat("2027-06-07T10:05:00+08:00")
        )
        assert stats_2["sent"] == 1
        assert len(mailer.sent) == 1
        sent_body = mailer.sent[0]["body"] or ""
        assert "机密私人备注" not in sent_body
        assert "候补" not in sent_body
        unsub_url = mailer.sent[0]["unsubscribe_url"]
        assert unsub_url is not None

        # 验证无效退订 token 被拒，合法 token 关闭 email_enabled
        assert client.get("/api/v1/unsubscribe?uid=x&token=bad").status_code == 400
        parsed = urlparse(unsub_url)
        qs = parse_qs(parsed.query)
        unsub_res = client.get(
            "/api/v1/unsubscribe",
            params={"uid": qs["uid"][0], "token": qs["token"][0]},
        )
        assert unsub_res.status_code == 200
        assert (
            client.get("/api/v1/me/preferences", headers=headers).json()["data"]["emailEnabled"]
            is False
        )

        # D06: 批次版本更新后，旧版本的 06-08 09:00 提醒被舍弃
        batch = env.get(OpportunityBatch, "yunxiu-cs-summer-2027-b2")
        assert batch is not None
        batch.version += 1
        env.commit()
        stats_stale = process_pending_deliveries(
            env, settings, mailer=mailer, now=datetime.fromisoformat("2027-06-08T09:05:00+08:00")
        )
        assert stats_stale["skipped_stale"] >= 1

        # 同一分钟重复 tick 幂等
        t1 = run_reminder_tick(
            env, settings, mailer=mailer, now=datetime.fromisoformat("2027-06-09T09:00:00+08:00")
        )
        t2 = run_reminder_tick(
            env, settings, mailer=mailer, now=datetime.fromisoformat("2027-06-09T09:00:00+08:00")
        )
        assert t1["duplicate_tick"] == 0
        assert t2["duplicate_tick"] == 1

        # D04: 已提交后不再触发未发送的临期提醒
        app_row = env.get(Application, app_id)
        assert app_row is not None
        app_row.progress = "已提交"
        env.commit()
        process_pending_deliveries(
            env, settings, mailer=mailer, now=datetime.fromisoformat("2027-06-10T09:05:00+08:00")
        )
        skipped_progress = (
            env.query(DeliveryAttempt)
            .filter(DeliveryAttempt.status == "skipped_progress_or_disabled")
            .count()
        )
        assert skipped_progress >= 1
        assert env.query(UserNotification).count() >= 3
