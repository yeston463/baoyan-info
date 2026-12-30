from __future__ import annotations

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.admin_ops import ForbiddenRoleError, OperatorPrincipal, VersionConflictError
from app.db import Base
from app.models import (
    CuratedProgramRecord,
    CuratedProgramVersion,
    Institution,
    ProgramAnnouncementLink,
)
from app.program_ops import (
    publish_program_draft,
    restore_program_version,
    save_program_draft,
    unpublish_program,
)


def test_full_program_lifecycle_v1_v2_unpublish_restore_creates_new_version():
    eng = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(eng)
    Session = sessionmaker(bind=eng)
    editor = OperatorPrincipal(id="e1", name="编辑", role="editor")
    admin = OperatorPrincipal(id="a1", name="管理员", role="admin")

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
        s.commit()

        # 1) editor 创建 V1 草稿
        base_payload = {
            "id": "prog-test-lifecycle",
            "institutionId": "003",
            "schoolName": "清华大学",
            "collegeName": "测试学院",
            "level": "college",
            "title": "V1 标题",
            "programType": "预推免",
            "admissionYear": "2027",
            "activityYear": "2026",
            "applyEndDate": "2026-09-10",
            "contentVerification": "verified_content",
        }
        v1 = save_program_draft(
            s,
            principal=editor,
            program_id="prog-test-lifecycle",
            payload=base_payload,
            links=[{"articleUrl": "https://example.edu.cn/n1", "relationKind": "primary"}],
            expected_row_version=None,
            reason="创建 V1 草稿",
        )
        assert v1["status"] == "draft"
        assert v1["row_version"] == 1

        # editor 无权直接发布
        with pytest.raises(ForbiddenRoleError):
            publish_program_draft(
                s,
                principal=editor,
                program_id="prog-test-lifecycle",
                expected_row_version=1,
                reason="越权发布",
            )

        # 2) admin 发布 V1
        pub1 = publish_program_draft(
            s,
            principal=admin,
            program_id="prog-test-lifecycle",
            expected_row_version=1,
            reason="发布 V1",
        )
        v1_pub_id = pub1["version_id"]
        assert pub1["status"] == "published"
        assert pub1["version_number"] == 2

        # 3) editor 编辑 V2 草稿（增加延期通知）：不得改动公开版 payload 或 published M2M 关联！
        v2_payload = {**base_payload, "title": "V2 延期标题", "applyEndDate": "2026-09-20"}
        v2 = save_program_draft(
            s,
            principal=editor,
            program_id="prog-test-lifecycle",
            payload=v2_payload,
            links=[
                {"articleUrl": "https://example.edu.cn/n1", "relationKind": "primary"},
                {"articleUrl": "https://example.edu.cn/n2-ext", "relationKind": "extension"},
            ],
            expected_row_version=2,
            reason="保存 V2 草稿",
        )
        assert v2["version_number"] == 3
        pub_links_during_draft = s.scalars(
            select(ProgramAnnouncementLink).where(
                ProgramAnnouncementLink.program_id == "prog-test-lifecycle",
                ProgramAnnouncementLink.scope == "published",
            )
        ).all()
        assert len(pub_links_during_draft) == 1

        # 4) 并发发布冲突检测 (409)
        with pytest.raises(VersionConflictError):
            publish_program_draft(
                s,
                principal=admin,
                program_id="prog-test-lifecycle",
                expected_row_version=2,
                reason="过期版本发布",
            )

        # 5) 正确发布 V2
        pub2 = publish_program_draft(
            s,
            principal=admin,
            program_id="prog-test-lifecycle",
            expected_row_version=3,
            reason="正式发布 V2",
        )
        assert pub2["version_number"] == 4
        pub_links_after = s.scalars(
            select(ProgramAnnouncementLink).where(
                ProgramAnnouncementLink.program_id == "prog-test-lifecycle",
                ProgramAnnouncementLink.scope == "published",
            )
        ).all()
        assert len(pub_links_after) == 2

        # 6) 下架
        unpub = unpublish_program(
            s,
            principal=admin,
            program_id="prog-test-lifecycle",
            expected_row_version=4,
            reason="招生结束下架",
        )
        assert unpub["status"] == "unpublished"
        assert unpub["version_number"] == 5

        # 7) 从 V1 恢复为全新版本（不改写 V1！）
        restored = restore_program_version(
            s,
            principal=admin,
            program_id="prog-test-lifecycle",
            target_version_id=v1_pub_id,
            expected_row_version=5,
            publish_immediately=True,
            reason="恢复至 V1 发布",
        )
        assert restored["status"] == "published"
        assert restored["version_number"] == 6
        assert restored["restored_from_version_number"] == 2

        all_vers = s.scalars(
            select(CuratedProgramVersion)
            .where(CuratedProgramVersion.program_id == "prog-test-lifecycle")
            .order_by(CuratedProgramVersion.version_number.asc())
        ).all()
        assert len(all_vers) == 6
        assert all_vers[1].id == v1_pub_id
        assert all_vers[1].payload_json["title"] == "V1 标题"
        assert all_vers[5].restored_from_version_id == v1_pub_id
        assert all_vers[5].payload_json["applyEndDate"] == "2026-09-10"

        rec = s.get(CuratedProgramRecord, "prog-test-lifecycle")
        assert rec.published_revision == 6
        assert rec.status == "published"
