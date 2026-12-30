from __future__ import annotations

from pathlib import Path

from alembic.config import Config
from sqlalchemy import create_engine, inspect

from alembic import command

REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def _make_cfg(db_url: str) -> Config:
    backend_dir = REPO_ROOT / "backend"
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.attributes["database_url"] = db_url
    return cfg


def test_batch23c_migration_upgrade_downgrade(tmp_path: Path):
    db_file = tmp_path / "test_23c.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    cfg = _make_cfg(db_url)

    command.upgrade(cfg, "head")
    eng = create_engine(db_url)
    assert inspect(eng).has_table("data_quality_issue")
    eng.dispose()

    command.downgrade(cfg, "d2batch23b")
    eng2 = create_engine(db_url)
    assert not inspect(eng2).has_table("data_quality_issue")
    eng2.dispose()

    command.upgrade(cfg, "head")
    eng3 = create_engine(db_url)
    assert inspect(eng3).has_table("data_quality_issue")
    eng3.dispose()
