import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { institutions } from "@/lib/institutions";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ChannelSummaryPayload = {
  totalSchools: number;
  schoolsWithChannel: number;
  schoolsWithPortal: number;
  schoolsWithWechat: number;
  totalChannels: number;
  pendingTopSchools: Array<{
    id: string;
    schoolName: string;
    province: string;
    moe985: boolean;
    moe211: boolean;
    doubleFirstClass: boolean;
  }>;
};

function buildStaticFallback(): ChannelSummaryPayload {
  let channelMap: Record<string, Array<{ channelKind: string }>> = {};
  try {
    const filePath = path.join(
      process.cwd(),
      "public",
      "data",
      "official-channels.json",
    );
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
      data?: Record<string, Array<{ channelKind: string }>>;
    };
    channelMap = parsed.data ?? {};
  } catch {
    channelMap = {};
  }

  const coveredIds = new Set(Object.keys(channelMap));
  let portalSchools = 0;
  let wechatSchools = 0;
  let totalChannels = 0;

  for (const list of Object.values(channelMap)) {
    totalChannels += list.length;
    if (list.some((x) => x.channelKind === "portal_system")) portalSchools += 1;
    if (list.some((x) => x.channelKind === "wechat_mp")) wechatSchools += 1;
  }

  const pendingTopSchools = institutions
    .filter((i) => !coveredIds.has(i.id))
    .sort((a, b) => {
      if (a.moe985 !== b.moe985) return a.moe985 ? -1 : 1;
      if (a.moe211 !== b.moe211) return a.moe211 ? -1 : 1;
      return a.id.localeCompare(b.id);
    })
    .slice(0, 18)
    .map((i) => ({
      id: i.id,
      schoolName: i.canonicalName,
      province: i.province,
      moe985: i.moe985,
      moe211: i.moe211,
      doubleFirstClass: i.moe211,
    }));

  return {
    totalSchools: 431,
    schoolsWithChannel: coveredIds.size,
    schoolsWithPortal: portalSchools,
    schoolsWithWechat: wechatSchools,
    totalChannels,
    pendingTopSchools,
  };
}

export async function GET() {
  if (!isNeonConfigured()) {
    return NextResponse.json(buildStaticFallback());
  }

  const cacheKey = "ch:summary:v1";
  const cached = await cacheGetJson<ChannelSummaryPayload>(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json(buildStaticFallback());

  const [schoolCountRows, chRows, pendingRows] = await Promise.all([
    sql`SELECT COUNT(*)::int AS total_schools FROM institution`,
    sql`
      SELECT
        COUNT(*)::int AS total_channels,
        COUNT(DISTINCT institution_id)::int AS schools_with_channel,
        COUNT(DISTINCT institution_id) FILTER (WHERE channel_kind = 'portal_system')::int AS schools_with_portal,
        COUNT(DISTINCT institution_id) FILTER (WHERE channel_kind = 'wechat_mp')::int AS schools_with_wechat
      FROM official_channel_meta
    `,
    sql`
      SELECT i.id, i.canonical_name, i.province, i.moe_985, i.moe_211, i.double_first_class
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
    pendingTopSchools: (pendingRows as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      schoolName: String(r.canonical_name),
      province: String(r.province ?? ""),
      moe985: Boolean(r.moe_985),
      moe211: Boolean(r.moe_211),
      doubleFirstClass: Boolean(r.double_first_class),
    })),
  };

  await cacheSetJson(cacheKey, payload, 300);
  return NextResponse.json(payload, { headers: { "X-Cache": "MISS" } });
}
