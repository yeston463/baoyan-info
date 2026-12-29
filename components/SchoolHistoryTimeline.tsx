"use client";

import { useEffect, useMemo, useState } from "react";

type UpdateRow = {
  id: string;
  title: string;
  articleUrl: string;
  publishedDateKey?: string | null;
  publishedAtRaw: string | null;
  firstSeenAt: string;
};

function classifyNoticeCategory(title: string): string {
  if (/夏令营|暑期学校|暑期研学|开放日/.test(title)) return "夏令营";
  if (/推免|推荐免试|预推免|直博/.test(title)) return "推免 / 直博";
  return "其他公开公告";
}

function getNoticeYear(row: UpdateRow): string {
  if (row.publishedDateKey && /^\d{4}-/.test(row.publishedDateKey)) {
    return row.publishedDateKey.slice(0, 4);
  }
  const m = (row.publishedAtRaw ?? row.title).match(/(20\d{2})/);
  if (m) return m[1];
  return "年份未明";
}

/**
 * 仅展示已核验的真实公开公告时间线（按年份与类型分组）。
 * 空数据时诚实展示“暂未收录 · 查看官网”，绝不绘制虚构历史趋势。
 */
export function SchoolHistoryTimeline({
  institutionId,
  officialUrl,
}: {
  institutionId: string;
  officialUrl?: string;
}) {
  const [rows, setRows] = useState<UpdateRow[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/updates?institutionId=${encodeURIComponent(institutionId)}&limit=60&sort=official`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { data?: UpdateRow[] } | null) => {
        if (!cancelled) setRows(Array.isArray(payload?.data) ? payload.data : []);
      })
      .catch(() => {
        if (!cancelled) setRows([]);
      });
    return () => {
      cancelled = true;
    };
  }, [institutionId]);

  const grouped = useMemo(() => {
    const map = new Map<string, Array<UpdateRow & { category: string }>>();
    for (const r of rows ?? []) {
      const y = getNoticeYear(r);
      const list = map.get(y) ?? [];
      list.push({ ...r, category: classifyNoticeCategory(r.title) });
      map.set(y, list);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [rows]);

  if (rows === null) return null;

  return (
    <section className="detail-block school-history-timeline">
      <h2>已收录历史公开公告（{rows.length}）</h2>
      {rows.length === 0 ? (
        <p className="section-note">
          暂未收录该校公开历史公告（未收录不代表未发布，不绘制推测趋势）。
          {officialUrl && (
            <>
              {" "}
              <a href={officialUrl} target="_blank" rel="noreferrer" className="subtle-link">
                查看官网 ↗
              </a>
            </>
          )}
        </p>
      ) : (
        <div className="history-year-groups">
          {grouped.map(([yr, list]) => (
            <div key={yr} className="history-year-block">
              <h3>{yr === "年份未明" ? "年份未明确" : `${yr} 年`}</h3>
              <ul className="college-list">
                {list.map((item) => (
                  <li key={item.id} className="college-row">
                    <div className="college-row-top">
                      <div className="college-row-main">
                        <span className="tag">{item.category}</span>
                        <a
                          href={item.articleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="overview-update-link"
                        >
                          {item.title} ↗
                        </a>
                      </div>
                    </div>
                    <div className="college-row-links">
                      <span className="subtle-meta">
                        官网日期：{item.publishedDateKey ?? item.publishedAtRaw ?? "未明确"}
                      </span>
                      <span className="subtle-meta">
                        本站发现：{item.firstSeenAt.slice(0, 10)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
