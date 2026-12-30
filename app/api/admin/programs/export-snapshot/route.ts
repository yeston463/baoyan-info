import { NextRequest, NextResponse } from "next/server";
import { authorizeAdminRole } from "@/lib/admin-auth";
import {
  buildPublicProgramsSnapshot,
  compareProgramsShadow,
} from "@/lib/programs-snapshot";
import { isDbSchemaMissingError } from "@/lib/admin-tx";
import { loadCuratedPrograms, type CuratedProgram } from "@/lib/curated-programs";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 导出单向只读公开快照（仅含 status='published'，含 unpublishedIds 黑名单与 SHA-256）；
 * 传入 ?mode=shadow 返回 DB 与仓库静态 JSON 的逐 ID/字段差异报告。
 */
export async function GET(request: NextRequest) {
  const auth = authorizeAdminRole(request, "admin");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.code, message: auth.message }, { status: auth.status });
  }
  const mode = request.nextUrl.searchParams.get("mode") ?? "snapshot";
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

    if (mode === "shadow") {
      return NextResponse.json(
        {
          mode: "shadow",
          shadowDiff: compareProgramsShadow(staticData.programs, snapshot.programs),
          snapshotMeta: {
            count: snapshot.count,
            sha256: snapshot.sha256,
            unpublishedCount: snapshot.unpublishedIds.length,
          },
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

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
