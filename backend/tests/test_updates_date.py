from datetime import UTC, datetime, timedelta

from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import sessionmaker

from app.check_updates import (
    _LinkExtractor,
    extract_date_and_clean_title,
    is_relevant_announcement_title,
    parse_official_date_key,
    upsert_feed_updates,
)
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


def test_announcement_title_filter_positive_and_negative_samples():
    # 真实招生公告包含“注册”、“下载”、“登录”等词，绝不能被误过滤
    assert is_relevant_announcement_title("2027年推免报名系统注册通知") is True
    assert is_relevant_announcement_title("夏令营申请材料下载") is True
    assert is_relevant_announcement_title("2027年接收推荐免试研究生登录报名须知") is True
    assert is_relevant_announcement_title("2027年全国优秀大学生夏令营招生简章") is True

    # 独立导航文字应精确排除
    assert is_relevant_announcement_title("注册") is False
    assert is_relevant_announcement_title("下载") is False
    assert is_relevant_announcement_title("登录/注册") is False
    assert is_relevant_announcement_title("关于我们") is False

    # 明确无关公告（干部选拔/采购招标等）必须排除
    assert (
        is_relevant_announcement_title(
            "关于在研究生院范围内以民主推荐方式选拔研究生院办公室副主任、质量与专业学位处主任秘书的公告"
        )
        is False
    )
    assert is_relevant_announcement_title("2026年专职辅导员招聘选拔公告") is False
    assert is_relevant_announcement_title("研究生院办公家具采购公告") is False


def test_tsinghua_split_date_dom_and_glued_prefix_preserve_admission_year():
    html = """
    <ul>
      <li>
        <a href="../../info/1011/3264.htm" target="_blank"
           title="2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求">
          <div class="time"><em>18</em><span>2026.09</span></div>
          <div class="name">2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求</div>
        </a>
      </li>
      <li>
        <a href="../../info/1011/3258.htm" target="_blank"
           title="清华大学2027年推荐免试调剂信息">
          <div class="time"><em>10</em><span>2026.09</span></div>
          <div class="name">清华大学2027年推荐免试调剂信息</div>
        </a>
      </li>
    </ul>
    """
    parser = _LinkExtractor()
    parser.feed(html)
    assert len(parser.links) == 2

    t1, raw1, d1 = extract_date_and_clean_title(
        str(parser.links[0]["text"]),
        attr_title=str(parser.links[0]["attr_title"]),
        date_parts=parser.links[0]["date_parts"],  # type: ignore[arg-type]
        title_parts=parser.links[0]["title_parts"],  # type: ignore[arg-type]
    )
    assert d1 == "2026-09-18"
    assert raw1 == "2026-09-18"
    assert t1 == "2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求"

    # 纯文本粘连格式（存量脏数据兼容）也不得误删 2027年
    t2, raw2, d2 = extract_date_and_clean_title(
        "102026.09 清华大学2027年推荐免试调剂信息"
    )
    assert d2 == "2026-09-10"
    assert raw2 == "2026-09-10"
    assert t2 == "清华大学2027年推荐免试调剂信息"


def test_recrawl_never_overwrites_manually_verified_title_or_date():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    t1 = datetime(2026, 12, 29, 2, 0, tzinfo=UTC)
    t2 = t1 + timedelta(hours=6)

    with Session() as session:
        session.add(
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
        session.commit()

        verified_row = {
            "institution_id": "003",
            "source_url": "https://yz.tsinghua.edu.cn/zsxx/bszs/tjms.htm",
            "title": "清华大学2027年推荐免试调剂信息",
            "article_url": "https://yz.tsinghua.edu.cn/info/1011/3258.htm",
            "published_at_raw": "2026-09-10",
            "published_date": "2026-09-10",
        }
        upsert_feed_updates(session, [verified_row], t1)

        bad_recrawl = {
            **verified_row,
            "title": "102026.09 清华大学2027年推荐免试调剂信息",
            "published_at_raw": None,
            "published_date": None,
        }
        upsert_feed_updates(session, [bad_recrawl], t2)
        session.expire_all()
        rec = session.scalar(select(SourceFeedUpdate))
        assert rec is not None
        assert rec.title == "清华大学2027年推荐免试调剂信息"
        assert rec.published_date == "2026-09-10"
        assert rec.published_at_raw == "2026-09-10"

