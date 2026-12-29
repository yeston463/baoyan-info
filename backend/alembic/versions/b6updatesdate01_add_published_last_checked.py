"""add_published_date_and_last_checked_to_source_feed_update

Revision ID: b6updatesdate01
Revises: b5p0p1sync01
Create Date: 2026-12-29 18:15:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b6updatesdate01"
down_revision: str | None = "b5p0p1sync01"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("source_feed_update", schema=None) as batch_op:
        batch_op.add_column(sa.Column("published_date", sa.String(length=10), nullable=True))
        batch_op.add_column(
            sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.create_index(
            "ix_source_feed_published_date",
            ["published_date"],
            unique=False,
        )


def downgrade() -> None:
    with op.batch_alter_table("source_feed_update", schema=None) as batch_op:
        batch_op.drop_index("ix_source_feed_published_date")
        batch_op.drop_column("last_checked_at")
        batch_op.drop_column("published_date")
