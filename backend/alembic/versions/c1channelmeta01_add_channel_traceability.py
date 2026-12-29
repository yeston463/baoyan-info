"""add_traceability_fields_to_official_channel_meta

Revision ID: c1channelmeta01
Revises: b6updatesdate01
Create Date: 2026-12-29 22:20:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c1channelmeta01"
down_revision: str | None = "b6updatesdate01"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("official_channel_meta", schema=None) as batch_op:
        batch_op.add_column(sa.Column("source_url", sa.String(length=1024), nullable=True))
        batch_op.add_column(sa.Column("source_title", sa.String(length=256), nullable=True))
        batch_op.add_column(sa.Column("verified_at", sa.String(length=10), nullable=True))
        batch_op.add_column(
            sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.add_column(
            sa.Column("verification_method", sa.String(length=32), nullable=True)
        )
        batch_op.add_column(sa.Column("availability", sa.String(length=24), nullable=True))
        batch_op.add_column(sa.Column("wechat_id", sa.String(length=128), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("official_channel_meta", schema=None) as batch_op:
        batch_op.drop_column("wechat_id")
        batch_op.drop_column("availability")
        batch_op.drop_column("verification_method")
        batch_op.drop_column("last_checked_at")
        batch_op.drop_column("verified_at")
        batch_op.drop_column("source_title")
        batch_op.drop_column("source_url")
