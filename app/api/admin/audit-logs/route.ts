import { NextRequest, NextResponse } from "next/server";
import { sanitizeAuditPayload } from "@/lib/admin-audit";
import { authorizeAdminRole } from "@/lib/admin-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = authorizeAdminRole(request, "viewer");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.code, message: auth.message }, { status: auth.status });
  }
  const sql = getNeonSql();
  if (!sql || !isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }

  const sp = request.nextUrl.searchParams;
  const entityType = (sp.get("entityType") ?? "").trim();
  const actorId = (sp.get("actorId") ?? "").trim();
  const q = (sp.get("q") ?? "").trim().toLowerCase();
  const limit = Math.min(200, Math.max(1, Number.parseInt(sp.get("limit") ?? "50", 10) || 50));

  const rows = (await sql`
    SELECT id, actor_type, actor_id, action, entity_type, entity_id,
           before_json, after_json, reason, created_at
    FROM audit_log
    WHERE (${entityType} = '' OR entity_type = ${entityType})
      AND (${actorId} = '' OR actor_id = ${actorId})
    ORDER BY created_at DESC
    LIMIT ${limit}
  `) as Array<Record<string, unknown>>;

  const mapped = rows
    .map((r) => ({
      id: String(r.id),
      actorType: String(r.actor_type),
      actorId: r.actor_id ? String(r.actor_id) : null,
      action: String(r.action),
      entityType: String(r.entity_type),
      entityId: String(r.entity_id),
      beforeJson: sanitizeAuditPayload(r.before_json ?? null),
      afterJson: sanitizeAuditPayload(r.after_json ?? null),
      reason: r.reason ? String(r.reason) : null,
      createdAt:
        r.created_at instanceof Date
          ? r.created_at.toISOString()
          : String(r.created_at),
    }))
    .filter((it) => {
      if (!q) return true;
      return `${it.action} ${it.entityType} ${it.entityId} ${it.actorId ?? ""} ${it.reason ?? ""}`
        .toLowerCase()
        .includes(q);
    });

  return NextResponse.json(
    { data: mapped, total: mapped.length },
    { headers: { "Cache-Control": "no-store" } },
  );
}
