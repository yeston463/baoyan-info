"""add_feedback_sync_channels_updates

Revision ID: b5p0p1sync01
Revises: a431catalog01
Create Date: 2026-12-29 13:22:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b5p0p1sync01"
down_revision: str | None = "a431catalog01"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "link_feedback",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("institution_id", sa.String(length=16), nullable=False),
        sa.Column("unit_id", sa.String(length=64), nullable=True),
        sa.Column("unit_name", sa.String(length=160), nullable=True),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("suggested_url", sa.String(length=1024), nullable=True),
        sa.Column("wechat_name", sa.String(length=128), nullable=True),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="pending"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["institution_id"], ["institution.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("link_feedback", schema=None) as batch_op:
        batch_op.create_index(
            "ix_link_feedback_status_created",
            ["status", "created_at"],
            unique=False,
        )

    op.create_table(
        "follow_sync_space",
        sa.Column("sync_code_hash", sa.String(length=64), nullable=False),
        sa.Column("payload_json", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("sync_code_hash"),
    )

    op.create_table(
        "official_channel_meta",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("institution_id", sa.String(length=16), nullable=False),
        sa.Column("channel_kind", sa.String(length=32), nullable=False),
        sa.Column("label", sa.String(length=128), nullable=False),
        sa.Column("value", sa.String(length=512), nullable=False),
        sa.Column("source_note", sa.Text(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["institution_id"], ["institution.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "institution_id",
            "channel_kind",
            "value",
            name="uq_official_channel_inst_kind_val",
        ),
    )
    with op.batch_alter_table("official_channel_meta", schema=None) as batch_op:
        batch_op.create_index(
            "ix_official_channel_inst",
            ["institution_id"],
            unique=False,
        )

    op.create_table(
        "source_feed_update",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("institution_id", sa.String(length=16), nullable=False),
        sa.Column("source_url", sa.String(length=1024), nullable=False),
        sa.Column("title", sa.String(length=512), nullable=False),
        sa.Column("article_url", sa.String(length=1024), nullable=False),
        sa.Column("title_hash", sa.String(length=64), nullable=False),
        sa.Column("published_at_raw", sa.String(length=64), nullable=True),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["institution_id"], ["institution.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "institution_id",
            "article_url",
            name="uq_source_feed_inst_article",
        ),
    )
    with op.batch_alter_table("source_feed_update", schema=None) as batch_op:
        batch_op.create_index(
            "ix_source_feed_first_seen",
            ["first_seen_at"],
            unique=False,
        )
        batch_op.create_index(
            "ix_source_feed_inst_seen",
            ["institution_id", "first_seen_at"],
            unique=False,
        )


def downgrade() -> None:
    op.drop_table("source_feed_update")
    op.drop_table("official_channel_meta")
    op.drop_table("follow_sync_space")
    op.drop_table("link_feedback")
