import { NextRequest, NextResponse } from "next/server";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!isNeonConfigured()) {
    return NextResponse.json({
      data: [],
      total: 0,
      hasRecent: false,
      meta: { live: false },
    });
  }

  const params = request.nextUrl.searchParams;
  const institutionId = (params.get("institutionId") ?? "").trim();
  const q = (params.get("q") ?? "").trim().toLowerCase();
  const limit = Math.min(120, Math.max(1, Number.parseInt(params.get("limit") ?? "60", 10) || 60));

  const cacheKey = `upd:v1:${institutionId}:${q}:${limit}`;
  const cached = await cacheGetJson<Record<string, unknown>>(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
  }

  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({ data: [], total: 0, hasRecent: false });
  }

  const rows = (await sql`
    SELECT u.id, u.institution_id, i.canonical_name, i.current_display_name,
           i.moe_211, i.moe_985, i.double_first_class,
           u.source_url, u.title, u.article_url, u.published_at_raw, u.first_seen_at
    FROM source_feed_update u
    JOIN institution i ON i.id = u.institution_id
    ORDER BY u.first_seen_at DESC, u.published_at_raw DESC NULLS LAST
    LIMIT 400
  `) as Array<Record<string, unknown>>;

  const sevenDaysAgo = Date.now() - 7 * 86_400_000;
  let hasRecent = false;
  const filtered = rows
    .map((r) => {
      const seenAt = String(r.first_seen_at);
      if (Date.parse(seenAt) >= sevenDaysAgo) hasRecent = true;
      return {
        id: String(r.id),
        institutionId: String(r.institution_id),
        schoolName: r.current_display_name
          ? String(r.current_display_name)
          : String(r.canonical_name),
        moe211: Boolean(r.moe_211),
        moe985: Boolean(r.moe_985),
        doubleFirstClass: Boolean(r.double_first_class),
        sourceUrl: String(r.source_url),
        title: String(r.title),
        articleUrl: String(r.article_url),
        publishedAtRaw: r.published_at_raw ? String(r.published_at_raw) : null,
        firstSeenAt: seenAt,
      };
    })
    .filter((r) => {
      if (institutionId && r.institutionId !== institutionId) return false;
      if (q) {
        const hay = `${r.institutionId} ${r.schoolName} ${r.title}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

  const payload = {
    data: filtered.slice(0, limit),
    total: filtered.length,
    hasRecent,
    meta: {
      live: true,
      disclaimer:
        "仅监测允许公开访问的官网页面新增标题与原文链接，不提取或猜测截止日期；所有要求与时间请以原文为准。",
    },
  };
  await cacheSetJson(cacheKey, payload, 180);
  return NextResponse.json(payload, { headers: { "X-Cache": "MISS" } });
}
