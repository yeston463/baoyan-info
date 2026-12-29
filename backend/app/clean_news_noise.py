"""清理自动发现时误入学院列表的新闻标题/活动通告噪声行（零误删真实院系）。

同步更新 public/data/schools/*.json、coverage-index.json、directory-flat.json；
支持 --dry-run 预览与 --neon-delete 从 Neon/PostgreSQL 精准删除对应 academic_unit.id。
"""

from __future__ import annotations

import json
import os
import re
import sys
from collections import Counter
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"

# 严格针对新闻/活动/通知标题的正则（避免误删“一带一路”研究院、竞赛训练中心、XX学院党委）
NEWS_TITLE_RE = re.compile(
    r"(^\[?\d{2,4}[-/年]\d{1,2}|^\d{2}\s+20\d{4}|^\[?\d{2}-\d{2}\]?|"
    r"\.{3}|…|"
    r"我校|我院|获批|获评|召开|举行|举办|荣获|喜报|获奖|签约|挂牌|揭牌|启用|落幕|开班|开工|"
    r"一行|来校|到校|来访|到访|莅临|调研指导|赴.+交流|调研交流|交流座谈|座谈交流|"
    r"推进会|研讨会|学习会|交流会|座谈会|工作会|全体会议|专题会议|启动会|部署会|总结会|"
    r"典礼|聘任仪式|颁奖|大赛|一等奖|二等奖|三等奖|金奖|银奖|铜奖|"
    r"党支部书记|副校长|校长.+调研|书记.+调研|学术讲座|报告会|论坛|盛典|"
    r"联合编制|集中发布|新闻发布会|公示|拟录取|公开招聘|人才招聘|国奖风采|"
    r"中国科学院院士[｜|]|学子|师生|同学|教授.+作.+报告|邀请.+来|"
    r"工作推进|专项工作|专题学习|交流研讨|联合培养基地|党建.+会议|中心组学习)"
)

NEWS_URL_RE = re.compile(
    r"(/info/\d{4}/\d+\.htm|/202\d/\d{4}/c\d+a\d+/page\.htm|/t202\d{5}_\d+\.s?htm|/content_\d+)"
)


def is_news_noise(name: str, url: str) -> bool:
    s = name.strip()
    if NEWS_TITLE_RE.search(s):
        return True
    # 长标题 + 明显新闻稿 URL（避免误删长名真实联合研究院）
    if len(s) > 26 and NEWS_URL_RE.search(url):
        return True
    # 带竖线栏目头的新闻，如 "学术交流│xxx" / "到访交流│xxx"
    if ("│" in s or "｜" in s) and len(s) > 10:
        return True
    return False


def main() -> None:
    dry_run = "--dry-run" in sys.argv
    neon_delete = "--neon-delete" in sys.argv

    cov_path = DATA_DIR / "coverage-index.json"
    flat_path = DATA_DIR / "directory-flat.json"
    schools_dir = DATA_DIR / "schools"

    cov = json.loads(cov_path.read_text(encoding="utf-8"))
    inst_by_id = {i["id"]: i for i in cov["data"]}

    removed_ids: list[str] = []
    removed_samples: list[tuple[str, str, str, str]] = []
    affected_schools: Counter[str] = Counter()

    for sp in sorted(schools_dir.glob("*.json")):
        doc = json.loads(sp.read_text(encoding="utf-8"))
        blk = doc["data"]
        iid = blk["institution"]["id"]
        cols = blk.get("colleges") or []
        kept_cols = []
        school_removed = 0
        for u in cols:
            primary_url = (u.get("sources") or [{}])[0].get("url") or ""
            if is_news_noise(u["name"], primary_url):
                removed_ids.append(u["id"])
                removed_samples.append(
                    (iid, inst_by_id[iid]["canonicalName"], u["name"], primary_url)
                )
                school_removed += 1
            else:
                kept_cols.append(u)
        if school_removed:
            affected_schools[iid] = school_removed
            if not dry_run:
                blk["colleges"] = kept_cols
                blk["filteredCollegeCount"] = len(kept_cols)
                tm_cnt = len(blk.get("tuimianColumns") or [])
                portal_cnt = len(blk.get("schoolPortals") or [])
                src_cnt = (
                    tm_cnt
                    + sum(len(x.get("sources") or []) for x in blk.get("schoolPortals") or [])
                    + sum(len(x.get("sources") or []) for x in kept_cols)
                )
                for obj in (blk["institution"], inst_by_id[iid]):
                    obj["candidateCollegeCount"] = len(kept_cols)
                    obj["unitCount"] = len(kept_cols) + portal_cnt
                    obj["sourceCount"] = src_cnt
                    obj["auditStatus"] = (
                        "discovered"
                        if len(kept_cols) >= 8
                        else "partial"
                        if len(kept_cols) >= 1
                        else "manual_review"
                    )
                sp.write_text(
                    json.dumps(doc, ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8",
                )

    print(
        f"DRY_RUN={dry_run}: removed={len(removed_ids)} rows "
        f"across {len(affected_schools)} schools"
    )
    short = [x for x in removed_samples if len(x[2]) <= 12]
    print(f"Short removed (<=12 chars): {len(short)}")
    for x in short:
        print(f"  {x[0]} {x[1]} | {x[2]} | {x[3]}")
    zero_after = [
        (iid, inst_by_id[iid]["canonicalName"])
        for iid, cnt in affected_schools.items()
        if (inst_by_id[iid].get("candidateCollegeCount") or 0) == 0
        or (dry_run and (inst_by_id[iid].get("candidateCollegeCount") or 0) - cnt == 0)
    ]
    print(f"Schools dropping to 0: {len(zero_after)}", zero_after)

    if dry_run:
        return

    # 同步删除 directory-flat.json 中对应行
    rem_set = set(removed_ids)
    flat = json.loads(flat_path.read_text(encoding="utf-8"))
    flat["data"] = [r for r in flat["data"] if r["unitId"] not in rem_set]
    flat_path.write_text(
        json.dumps(flat, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    stats = cov.setdefault("stats", {})
    stats["totalCandidateColleges"] = sum(
        i.get("candidateCollegeCount") or 0 for i in cov["data"]
    )
    stats["totalUnits"] = sum(i.get("unitCount") or 0 for i in cov["data"])
    stats["totalSources"] = sum(i.get("sourceCount") or 0 for i in cov["data"])
    stats["institutionsWithGe1Unit"] = sum(
        1 for i in cov["data"] if (i.get("candidateCollegeCount") or 0) >= 1
    )
    stats["institutionsWithGe8Units"] = sum(
        1 for i in cov["data"] if (i.get("candidateCollegeCount") or 0) >= 8
    )
    stats["institutionsNeedingManualReview"] = sum(
        1 for i in cov["data"] if (i.get("candidateCollegeCount") or 0) < 8
    )
    cov_path.write_text(
        json.dumps(cov, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(
        f"Updated local JSON: colleges={stats['totalCandidateColleges']}, "
        f"flat_rows={len(flat['data'])}, small_under_8={stats['institutionsNeedingManualReview']}"
    )

    if neon_delete and removed_ids:
        import psycopg

        url = os.environ["DATABASE_URL"]
        with psycopg.connect(url, connect_timeout=15) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "DELETE FROM academic_unit WHERE id = ANY(%s)",
                    (removed_ids,),
                )
                print(
                    f"Deleted {cur.rowcount} rows from Neon academic_unit "
                    "(cascaded sources/assertions)"
                )
            conn.commit()


if __name__ == "__main__":
    main()
