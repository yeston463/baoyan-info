"""add_batch23a_ops_foundation_cols_and_tables

Revision ID: d1batch23a
Revises: c1channelmeta01
Create Date: 2026-12-30 17:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d1batch23a"
down_revision: str | None = "c1channelmeta01"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("source_feed_update", schema=None) as batch_op:
        batch_op.add_column(sa.Column("raw_title", sa.String(length=512), nullable=True))
        batch_op.add_column(
            sa.Column("raw_published_at_text", sa.String(length=128), nullable=True)
        )
        batch_op.add_column(
            sa.Column("raw_article_url", sa.String(length=1024), nullable=True)
        )
        batch_op.add_column(sa.Column("corrected_title", sa.String(length=512), nullable=True))
        batch_op.add_column(
            sa.Column("corrected_published_date", sa.String(length=10), nullable=True)
        )
        batch_op.add_column(sa.Column("attribution_level", sa.String(length=24), nullable=True))
        batch_op.add_column(sa.Column("attribution_unit_id", sa.String(length=80), nullable=True))
        batch_op.add_column(
            sa.Column("attribution_unit_name", sa.String(length=160), nullable=True)
        )
        batch_op.add_column(
            sa.Column(
                "is_hidden",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            )
        )
        batch_op.add_column(sa.Column("hidden_reason", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("hidden_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("hidden_by", sa.String(length=64), nullable=True))
        batch_op.add_column(
            sa.Column("manual_verified_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.add_column(sa.Column("manual_verified_by", sa.String(length=64), nullable=True))
        batch_op.add_column(sa.Column("linked_program_id", sa.String(length=100), nullable=True))
        batch_op.add_column(
            sa.Column(
                "row_version",
                sa.Integer(),
                nullable=False,
                server_default="1",
            )
        )
        batch_op.add_column(sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.create_index("ix_source_feed_hidden", ["is_hidden"], unique=False)
        batch_op.create_index("ix_source_feed_verified", ["manual_verified_at"], unique=False)

    op.create_table(
        "admin_operator",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("role", sa.String(length=24), nullable=False, server_default="viewer"),
        sa.Column("token_sha256", sa.String(length=64), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_by", sa.String(length=64), nullable=True),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("row_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_sha256"),
    )
    op.create_index(
        "ix_admin_operator_role_enabled",
        "admin_operator",
        ["role", "enabled"],
        unique=False,
    )

    op.create_table(
        "source_feed_proposal",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("feed_update_id", sa.String(length=64), nullable=False),
        sa.Column("proposed_title", sa.String(length=512), nullable=True),
        sa.Column("proposed_published_date", sa.String(length=10), nullable=True),
        sa.Column("proposed_attribution_level", sa.String(length=24), nullable=True),
        sa.Column("proposed_unit_id", sa.String(length=80), nullable=True),
        sa.Column("proposed_unit_name", sa.String(length=160), nullable=True),
        sa.Column("proposed_is_hidden", sa.Boolean(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("base_row_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="pending"),
        sa.Column("proposed_by", sa.String(length=64), nullable=False),
        sa.Column("reviewed_by", sa.String(length=64), nullable=True),
        sa.Column("review_note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["feed_update_id"],
            ["source_feed_update.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_source_feed_proposal_status",
        "source_feed_proposal",
        ["status", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_source_feed_proposal_feed",
        "source_feed_proposal",
        ["feed_update_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_source_feed_proposal_feed", table_name="source_feed_proposal")
    op.drop_index("ix_source_feed_proposal_status", table_name="source_feed_proposal")
    op.drop_table("source_feed_proposal")

    op.drop_index("ix_admin_operator_role_enabled", table_name="admin_operator")
    op.drop_table("admin_operator")

    with op.batch_alter_table("source_feed_update", schema=None) as batch_op:
        batch_op.drop_index("ix_source_feed_verified")
        batch_op.drop_index("ix_source_feed_hidden")
        batch_op.drop_column("updated_at")
        batch_op.drop_column("row_version")
        batch_op.drop_column("linked_program_id")
        batch_op.drop_column("manual_verified_by")
        batch_op.drop_column("manual_verified_at")
        batch_op.drop_column("hidden_by")
        batch_op.drop_column("hidden_at")
        batch_op.drop_column("hidden_reason")
        batch_op.drop_column("is_hidden")
        batch_op.drop_column("attribution_unit_name")
        batch_op.drop_column("attribution_unit_id")
        batch_op.drop_column("attribution_level")
        batch_op.drop_column("corrected_published_date")
        batch_op.drop_column("corrected_title")
        batch_op.drop_column("raw_article_url")
        batch_op.drop_column("raw_published_at_text")
        batch_op.drop_column("raw_title")