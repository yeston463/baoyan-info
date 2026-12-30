import { NextRequest, NextResponse } from "next/server";
import { authorizeAdminRole } from "@/lib/admin-auth";
import { isDbSchemaMissingError } from "@/lib/admin-tx";
import { loadCuratedPrograms, type CuratedProgram } from "@/lib/curated-programs";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { getPublicPrograms } from "@/lib/program-repository";
import { buildPublicProgramsSnapshot } from "@/lib/programs-snapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 导出单向只读公开快照（仅含 status='published'，含 unpublishedIds 黑名单与 SHA-256）；
 * 传入 ?mode=shadow 返回统一读取层的逐 ID、字段、发布时间及关联数影子差异报告。
 */
export async function GET(request: NextRequest) {
  const auth = authorizeAdminRole(request, "admin");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.code, message: auth.message }, { status: auth.status });
  }
  const mode = request.nextUrl.searchParams.get("mode") ?? "snapshot";

  if (mode === "shadow") {
    const res = await getPublicPrograms({ mode: "shadow", skipCache: true });
    return NextResponse.json(
      {
        mode: "shadow",
        studentSource: res.source,
        studentCount: res.programs.length,
        shadowReport: res.shadowReport ?? null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const staticData = loadCuratedPrograms();
  if (!isNeonConfigured()) {
    return NextResponse.json(
      { error: "DB_UNCONFIGURED", message: "未配置 Neon DATABASE_URL。" },
      { status: 503 },
    );
  }
  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  try {
    const rows = (await sql`
      SELECT p.id, p.status, pv.payload_json AS published_payload
      FROM curated_program p
      LEFT JOIN curated_program_version pv ON pv.id = p.published_version_id
    `) as Array<Record<string, unknown>>;

    const mapped = rows.map((r) => ({
      id: String(r.id),
      status: String(r.status),
      payload: (r.published_payload ?? {}) as CuratedProgram,
    }));

    const snapshot = buildPublicProgramsSnapshot({
      rows: mapped,
      batchId: `exp-${Date.now()}`,
      snapshotVersion: `v-${new Date().toISOString().slice(0, 19).replace(/[:T-]/g, "")}`,
      pilotScope: staticData.pilotScope,
    });

    return NextResponse.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json(
        { error: "MIGRATION_REQUIRED", message: "数据库尚未执行 d2batch23b 迁移。" },
        { status: 503 },
      );
    }
    throw err;
  }
}
