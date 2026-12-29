import { NextRequest, NextResponse } from "next/server";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!/^\d{3}$/.test(id)) {
    return NextResponse.json({ data: [] }, { status: 400 });
  }

  if (!isNeonConfigured()) {
    return NextResponse.json({ data: [], meta: { live: false } });
  }

  const cacheKey = `ch:v2:${id}`;
  const cached = await cacheGetJson<Record<string, unknown>>(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ data: [], meta: { live: false } });

  let rows: Array<Record<string, unknown>>;
  try {
    rows = (await sql`
      SELECT id, channel_kind, label, value, source_note,
             source_url, source_title, verified_at, last_checked_at,
             verification_method, availability, wechat_id
      FROM official_channel_meta
      WHERE institution_id = ${id}
      ORDER BY channel_kind, label
    `) as Array<Record<string, unknown>>;
  } catch {
    // 兼容迁移前数据库：退回基础列读取
    rows = (await sql`
      SELECT id, channel_kind, label, value, source_note
      FROM official_channel_meta
      WHERE institution_id = ${id}
      ORDER BY channel_kind, label
    `) as Array<Record<string, unknown>>;
  }

  const payload = {
    data: rows.map((r) => ({
      id: String(r.id),
      channelKind: String(r.channel_kind),
      label: String(r.label),
      value: String(r.value),
      sourceNote: r.source_note ? String(r.source_note) : null,
      sourceUrl: r.source_url ? String(r.source_url) : null,
      sourceTitle: r.source_title ? String(r.source_title) : null,
      verifiedAt: r.verified_at ? String(r.verified_at) : null,
      lastCheckedAt: r.last_checked_at
        ? new Date(String(r.last_checked_at)).toISOString()
        : null,
      verificationMethod: r.verification_method ? String(r.verification_method) : null,
      availability: r.availability ? String(r.availability) : null,
      wechatId: r.wechat_id ? String(r.wechat_id) : null,
    })),
    meta: { live: true },
  };
  await cacheSetJson(cacheKey, payload, 300);
  return NextResponse.json(payload, { headers: { "X-Cache": "MISS" } });
}
