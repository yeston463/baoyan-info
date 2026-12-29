from datetime import UTC, datetime, timedelta

from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import sessionmaker

from app.check_updates import parse_official_date_key, upsert_feed_updates
from app.models import Base, Institution, SourceFeedUpdate


def test_parse_official_date_key_strict():
    assert parse_official_date_key("2026/09/14") == "2026-09-14"
    assert parse_official_date_key("2026-10-19") == "2026-10-19"
    assert parse_official_date_key("2026.5.3") == "2026-05-03"
    assert parse_official_date_key("2026年9月1日") == "2026-09-01"
    # Invalid or missing year/day must return None (never guess)
    assert parse_official_date_key("09-14") is None
    assert parse_official_date_key("9月14日") is None
    assert parse_official_date_key("2026-09") is None
    assert parse_official_date_key("2026-02-30") is None
    assert parse_official_date_key("09/10/2026") is None
    assert parse_official_date_key(None) is None


def test_duplicate_crawl_preserves_first_seen_at():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    t1 = datetime(2026, 12, 29, 2, 0, tzinfo=UTC)
    t2 = t1 + timedelta(hours=12)

    with Session() as session:
        session.add(
            Institution(
                id="088",
                canonical_name="广西大学",
                province="广西",
                city="南宁",
                moe_211=True,
                moe_985=False,
                needs_multi_campus_check=False,
            )
        )
        session.commit()

        row = {
            "institution_id": "088",
            "source_url": "https://yjsc.gxu.edu.cn/",
            "title": "广西大学2027年接收推荐免试研究生招生简章",
            "article_url": "https://yjsc.gxu.edu.cn/info/1001/2001.htm",
            "published_at_raw": "2026/09/14",
            "published_date": None,
        }
        inserted1, has_b6 = upsert_feed_updates(session, [row], t1)
        assert inserted1 == 1
        assert has_b6 is True

        rec = session.scalar(select(SourceFeedUpdate))
        assert rec is not None
        assert rec.published_date == "2026-09-14"
        first_seen_initial = rec.first_seen_at

        # Repeat crawl 12h later must NOT overwrite first_seen_at
        inserted2, _ = upsert_feed_updates(session, [row], t2)
        assert inserted2 == 0
        session.expire_all()
        rec2 = session.scalar(select(SourceFeedUpdate))
        assert rec2 is not None
        assert rec2.first_seen_at == first_seen_initial
        assert rec2.last_checked_at.replace(tzinfo=None) == t2.replace(tzinfo=None)


def test_upsert_adapts_safely_when_b6_columns_not_yet_migrated():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE source_feed_update (
                    id VARCHAR(64) PRIMARY KEY,
                    institution_id VARCHAR(16) NOT NULL,
                    source_url VARCHAR(1024) NOT NULL,
                    title VARCHAR(320) NOT NULL,
                    article_url VARCHAR(1024) NOT NULL,
                    title_hash VARCHAR(64) NOT NULL,
                    published_at_raw VARCHAR(64),
                    first_seen_at DATETIME NOT NULL,
                    UNIQUE (institution_id, article_url)
                )
                """
            )
        )
    Session = sessionmaker(bind=engine)
    now = datetime(2026, 12, 29, 4, 0, tzinfo=UTC)
    with Session() as session:
        row = {
            "institution_id": "062",
            "source_url": "https://yjsy.zju.edu.cn/zs",
            "title": "浙江大学2027年推免招生简章",
            "article_url": "https://yjsy.zju.edu.cn/zs/123.htm",
            "published_at_raw": "2026-09-10",
            "published_date": "2026-09-10",
        }
        inserted, has_b6 = upsert_feed_updates(session, [row], now)
        assert has_b6 is False
        assert inserted == 1
        inserted_dup, _ = upsert_feed_updates(session, [row], now + timedelta(hours=1))
        assert inserted_dup == 0
