"""add_batch23b_curated_programs_versions_and_m2m

Revision ID: d2batch23b
Revises: d1batch23a
Create Date: 2026-12-30 17:30:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d2batch23b"
down_revision: str | None = "d1batch23a"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "curated_program",
        sa.Column("id", sa.String(length=100), nullable=False),
        sa.Column("institution_id", sa.String(length=16), nullable=False),
        sa.Column("college_unit_id", sa.String(length=80), nullable=True),
        sa.Column("parent_program_id", sa.String(length=100), nullable=True),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="draft"),
        sa.Column("draft_version_id", sa.String(length=64), nullable=True),
        sa.Column("published_version_id", sa.String(length=64), nullable=True),
        sa.Column("draft_revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("published_revision", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "is_manually_managed",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column("row_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("updated_by", sa.String(length=64), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("unpublished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["institution_id"],
            ["institution.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_curated_program_status_inst",
        "curated_program",
        ["status", "institution_id"],
        unique=False,
    )
    op.create_index(
        "ix_curated_program_updated",
        "curated_program",
        ["updated_at"],
        unique=False,
    )

    op.create_table(
        "curated_program_version",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("program_id", sa.String(length=100), nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column("payload_json", sa.JSON(), nullable=False),
        sa.Column("linked_announcements_json", sa.JSON(), nullable=False),
        sa.Column("diff_summary_json", sa.JSON(), nullable=True),
        sa.Column("restored_from_version_id", sa.String(length=64), nullable=True),
        sa.Column("actor_id", sa.String(length=64), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["program_id"],
            ["curated_program.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("program_id", "version_number", name="uq_curated_prog_ver_num"),
    )
    op.create_index(
        "ix_curated_prog_ver_prog",
        "curated_program_version",
        ["program_id", "created_at"],
        unique=False,
    )

    op.create_table(
        "program_announcement",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("program_id", sa.String(length=100), nullable=False),
        sa.Column("feed_update_id", sa.String(length=64), nullable=True),
        sa.Column("article_url", sa.String(length=1024), nullable=False),
        sa.Column("article_title", sa.String(length=512), nullable=True),
        sa.Column("published_date", sa.String(length=10), nullable=True),
        sa.Column(
            "relation_kind",
            sa.String(length=32),
            nullable=False,
            server_default="primary",
        ),
        sa.Column("scope", sa.String(length=16), nullable=False, server_default="draft"),
        sa.Column("created_by", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["program_id"],
            ["curated_program.id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["feed_update_id"],
            ["source_feed_update.id"],
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "program_id",
            "article_url",
            "scope",
            name="uq_prog_ann_prog_url_scope",
        ),
    )
    op.create_index(
        "ix_prog_ann_feed",
        "program_announcement",
        ["feed_update_id"],
        unique=False,
    )
    op.create_index(
        "ix_prog_ann_prog_scope",
        "program_announcement",
        ["program_id", "scope"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_prog_ann_prog_scope", table_name="program_announcement")
    op.drop_index("ix_prog_ann_feed", table_name="program_announcement")
    op.drop_table("program_announcement")

    op.drop_index("ix_curated_prog_ver_prog", table_name="curated_program_version")
    op.drop_table("curated_program_version")

    op.drop_index("ix_curated_program_updated", table_name="curated_program")
    op.drop_index("ix_curated_program_status_inst", table_name="curated_program")
    op.drop_table("curated_program")