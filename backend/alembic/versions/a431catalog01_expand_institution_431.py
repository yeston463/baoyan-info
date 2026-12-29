"""expand_institution_431

Revision ID: a431catalog01
Revises: 7706566b9a43
Create Date: 2026-12-29 12:45:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a431catalog01"
down_revision: str | None = "7706566b9a43"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("institution", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                "double_first_class",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            )
        )
        batch_op.add_column(
            sa.Column(
                "tuimian_eligible",
                sa.Boolean(),
                nullable=False,
                server_default=sa.true(),
            )
        )
        batch_op.add_column(
            sa.Column(
                "tuimian_receiver_only",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            )
        )
        batch_op.add_column(
            sa.Column(
                "added_2025",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            )
        )
        batch_op.add_column(
            sa.Column("expansion_group", sa.String(length=64), nullable=True)
        )
        batch_op.add_column(
            sa.Column("data_source_mode", sa.String(length=32), nullable=True)
        )
        batch_op.add_column(
            sa.Column("root_domain", sa.String(length=128), nullable=True)
        )
        batch_op.add_column(
            sa.Column(
                "audit_errors_json",
                sa.JSON(),
                nullable=False,
                server_default="[]",
            )
        )

    with op.batch_alter_table("official_source", schema=None) as batch_op:
        batch_op.drop_constraint("uq_official_source_url_hash", type_="unique")
        batch_op.create_unique_constraint(
            "uq_official_source_unit_url_hash",
            ["academic_unit_id", "url_hash"],
        )


def downgrade() -> None:
    with op.batch_alter_table("official_source", schema=None) as batch_op:
        batch_op.drop_constraint("uq_official_source_unit_url_hash", type_="unique")
        batch_op.create_unique_constraint(
            "uq_official_source_url_hash",
            ["url_hash"],
        )

    with op.batch_alter_table("institution", schema=None) as batch_op:
        batch_op.drop_column("audit_errors_json")
        batch_op.drop_column("root_domain")
        batch_op.drop_column("data_source_mode")
        batch_op.drop_column("expansion_group")
        batch_op.drop_column("added_2025")
        batch_op.drop_column("tuimian_receiver_only")
        batch_op.drop_column("tuimian_eligible")
        batch_op.drop_column("double_first_class")
