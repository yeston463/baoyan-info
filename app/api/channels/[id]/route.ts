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

  const cacheKey = `ch:v1:${id}`;
  const cached = await cacheGetJson<Record<string, unknown>>(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ data: [], meta: { live: false } });

  const rows = (await sql`
    SELECT id, channel_kind, label, value, source_note
    FROM official_channel_meta
    WHERE institution_id = ${id}
    ORDER BY channel_kind, label
  `) as Array<Record<string, unknown>>;

  const payload = {
    data: rows.map((r) => ({
      id: String(r.id),
      channelKind: String(r.channel_kind),
      label: String(r.label),
      value: String(r.value),
      sourceNote: r.source_note ? String(r.source_note) : null,
    })),
    meta: { live: true },
  };
  await cacheSetJson(cacheKey, payload, 300);
  return NextResponse.json(payload, { headers: { "X-Cache": "MISS" } });
}
