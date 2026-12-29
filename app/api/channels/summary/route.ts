import { NextResponse } from "next/server";
import {
  buildStaticCoverageSummary,
  type ChannelSummaryPayload,
} from "@/lib/coverage-summary";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!isNeonConfigured()) {
    return NextResponse.json(buildStaticCoverageSummary().summary);
  }

  const cacheKey = "ch:summary:v2";
  const cached = await cacheGetJson<ChannelSummaryPayload>(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json(buildStaticCoverageSummary().summary);

  const [schoolCountRows, chRows, pendingRows] = await Promise.all([
    sql`SELECT COUNT(*)::int AS total_schools FROM institution`,
    sql`
      SELECT
        COUNT(*)::int AS total_channels,
        COUNT(DISTINCT institution_id)::int AS schools_with_channel,
        COUNT(DISTINCT institution_id) FILTER (WHERE channel_kind = 'portal_system')::int AS schools_with_portal,
        COUNT(DISTINCT institution_id) FILTER (WHERE channel_kind = 'wechat_mp')::int AS schools_with_wechat,
        MAX(updated_at) AS latest_updated_at
      FROM official_channel_meta
    `,
    sql`
      SELECT i.id, i.canonical_name, i.current_display_name, i.province,
             i.moe_985, i.moe_211, i.double_first_class
      FROM institution i
      WHERE NOT EXISTS (
        SELECT 1 FROM official_channel_meta c WHERE c.institution_id = i.id
      )
      ORDER BY i.moe_985 DESC, i.moe_211 DESC, i.double_first_class DESC, i.id ASC
      LIMIT 20
    `,
  ]);

  const sc = (schoolCountRows as Array<Record<string, unknown>>)[0] ?? {};
  const ch = (chRows as Array<Record<string, unknown>>)[0] ?? {};

  const payload: ChannelSummaryPayload = {
    totalSchools: Number(sc.total_schools ?? 431),
    schoolsWithChannel: Number(ch.schools_with_channel ?? 0),
    schoolsWithPortal: Number(ch.schools_with_portal ?? 0),
    schoolsWithWechat: Number(ch.schools_with_wechat ?? 0),
    totalChannels: Number(ch.total_channels ?? 0),
    updatedAt: ch.latest_updated_at ? new Date(String(ch.latest_updated_at)).toISOString() : null,
    source: "database",
    pendingTopSchools: (pendingRows as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      schoolName: r.current_display_name
        ? String(r.current_display_name)
        : String(r.canonical_name),
      province: String(r.province ?? ""),
      moe985: Boolean(r.moe_985),
      moe211: Boolean(r.moe_211),
      doubleFirstClass: Boolean(r.double_first_class),
      hasPortal: false,
      hasWechat: false,
    })),
  };

  await cacheSetJson(cacheKey, payload, 300);
  return NextResponse.json(payload, { headers: { "X-Cache": "MISS" } });
}
