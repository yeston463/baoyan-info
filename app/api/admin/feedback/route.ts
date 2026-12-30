import { NextRequest, NextResponse } from "next/server";
import { authorizeAdminRole } from "@/lib/admin-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_STATUS_FILTERS = new Set([
  "pending",
  "needs_verify",
  "approved",
  "rejected",
  "all",
]);

export async function GET(request: NextRequest) {
  const auth = authorizeAdminRole(request, "viewer");
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.code, message: auth.message },
      { status: auth.status },
    );
  }

  if (!isNeonConfigured()) {
    return NextResponse.json(
      { error: "DB_UNCONFIGURED", message: "未配置 Neon DATABASE_URL。" },
      { status: 503 },
    );
  }

  const rawStatus = (request.nextUrl.searchParams.get("status") ?? "pending").trim();
  const status = ALLOWED_STATUS_FILTERS.has(rawStatus) ? rawStatus : "pending";

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  const rows = (
    status === "all"
      ? await sql`
          SELECT f.id, f.institution_id, i.canonical_name AS school_name,
                 i.official_portal_url, i.moe_985, i.moe_211,
                 f.unit_id, f.unit_name, f.kind, f.suggested_url,
                 f.wechat_name, f.note, f.status, f.created_at
          FROM link_feedback f
          LEFT JOIN institution i ON i.id = f.institution_id
          ORDER BY
            CASE f.status WHEN 'pending' THEN 0 WHEN 'needs_verify' THEN 1 ELSE 2 END ASC,
            f.created_at DESC
          LIMIT 150
        `
      : await sql`
          SELECT f.id, f.institution_id, i.canonical_name AS school_name,
                 i.official_portal_url, i.moe_985, i.moe_211,
                 f.unit_id, f.unit_name, f.kind, f.suggested_url,
                 f.wechat_name, f.note, f.status, f.created_at
          FROM link_feedback f
          LEFT JOIN institution i ON i.id = f.institution_id
          WHERE f.status = ${status}
          ORDER BY f.created_at DESC
          LIMIT 150
        `
  ) as Array<Record<string, unknown>>;

  const instIds = Array.from(
    new Set(rows.map((r) => String(r.institution_id)).filter(Boolean)),
  );

  // 为每条反馈加载当前已发布的官方渠道快照，用于后台展示「修改前后差异」
  const channelsByInst = new Map<
    string,
    Array<{ id: string; channelKind: string; label: string; value: string; sourceNote: string | null }>
  >();

  if (instIds.length > 0) {
    const chRows = (await sql`
      SELECT id, institution_id, channel_kind, label, value, source_note
      FROM official_channel_meta
      WHERE institution_id = ANY(${instIds})
      ORDER BY channel_kind, label
    `) as Array<Record<string, unknown>>;

    for (const c of chRows) {
      const iid = String(c.institution_id);
      const list = channelsByInst.get(iid) ?? [];
      list.push({
        id: String(c.id),
        channelKind: String(c.channel_kind),
        label: String(c.label),
        value: String(c.value),
        sourceNote: c.source_note ? String(c.source_note) : null,
      });
      channelsByInst.set(iid, list);
    }
  }

  return NextResponse.json(
    {
      status,
      data: rows.map((r) => {
        const iid = String(r.institution_id);
        return {
          id: String(r.id),
          institutionId: iid,
          schoolName: String(r.school_name ?? iid),
          moe985: Boolean(r.moe_985),
          moe211: Boolean(r.moe_211),
          unitId: r.unit_id ? String(r.unit_id) : null,
          unitName: r.unit_name ? String(r.unit_name) : null,
          kind: String(r.kind),
          suggestedUrl: r.suggested_url ? String(r.suggested_url) : null,
          wechatName: r.wechat_name ? String(r.wechat_name) : null,
          note: String(r.note ?? ""),
          status: String(r.status),
          createdAt:
            r.created_at instanceof Date
              ? r.created_at.toISOString()
              : String(r.created_at),
          currentSnapshot: {
            officialPortalUrl: r.official_portal_url
              ? String(r.official_portal_url)
              : null,
            channels: channelsByInst.get(iid) ?? [],
          },
        };
      }),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
