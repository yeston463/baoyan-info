import { NextRequest, NextResponse } from "next/server";
import { authorizeAdminRole } from "@/lib/admin-auth";
import { isDbSchemaMissingError } from "@/lib/admin-tx";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 仅授权后台人员可见的草稿学生视角预览接口（严格 no-store，不进入任何公开 API/缓存/sitemap）。
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = authorizeAdminRole(request, "viewer");
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.code, message: auth.message },
      { status: auth.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }
  const { id } = await context.params;
  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  try {
    const rows = (await sql`
      SELECT p.id, p.status, dv.payload_json AS payload,
             dv.linked_announcements_json AS links
      FROM curated_program p
      LEFT JOIN curated_program_version dv ON dv.id = p.draft_version_id
      WHERE p.id = ${id}
      LIMIT 1
    `) as Array<Record<string, unknown>>;
    if (rows.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json(
      {
        previewOnly: true,
        id: String(rows[0].id),
        status: String(rows[0].status),
        program: rows[0].payload,
        links: rows[0].links ?? [],
      },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json({ error: "MIGRATION_REQUIRED" }, { status: 503 });
    }
    throw err;
  }
}
