import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { newAuditId, sanitizeAuditPayload } from "@/lib/admin-audit";
import { authorizeAdminRole } from "@/lib/admin-auth";
import {
  validateProgramDraft,
  type LinkedAnnouncementInput,
} from "@/lib/admin-programs";
import { isDbSchemaMissingError } from "@/lib/admin-tx";
import { loadCuratedPrograms, type CuratedProgram } from "@/lib/curated-programs";
import { matchesParsedDirectoryQuery, parseDirectoryQuery } from "@/lib/directory-search";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { prepareAnnouncementSyncPayload } from "@/lib/program-tx";
import { loadSearchableSchools } from "@/lib/school-search-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = authorizeAdminRole(request, "viewer");
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.code, message: auth.message },
      { status: auth.status },
    );
  }

  const sp = request.nextUrl.searchParams;
  const q = (sp.get("q") ?? "").trim();
  const statusFilter = (sp.get("status") ?? "all").trim();
  const levelFilter = (sp.get("level") ?? "all").trim();
  const yearFilter = (sp.get("year") ?? "all").trim();
  const verifyFilter = (sp.get("verification") ?? "all").trim();
  const page = Math.max(1, Number.parseInt(sp.get("page") ?? "1", 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(sp.get("limit") ?? "25", 10) || 25));

  type AdminProgramRow = {
    id: string;
    institutionId: string;
    schoolName: string;
    collegeName: string;
    level: string;
    title: string;
    programType: string;
    admissionYear: string;
    activityYear: string;
    cohort: string;
    applyEndDate: string | null;
    applyEndTime: string | null;
    contentVerification: string;
    status: string;
    draftRevision: number;
    publishedRevision: number;
    rowVersion: number;
    isManuallyManaged: boolean;
    updatedAt: string | null;
    updatedBy: string | null;
    sourceTier: "db" | "static_fallback";
    payload: CuratedProgram;
  };

  let items: AdminProgramRow[] = [];
  let sourceTier: "db" | "static_fallback" = "db";
  let migrationRequired = false;

  if (isNeonConfigured()) {
    const sql = getNeonSql();
    if (sql) {
      try {
        const rows = (await sql`
          SELECT p.id, p.institution_id, p.status, p.draft_revision, p.published_revision,
                 p.row_version, p.is_manually_managed, p.updated_at, p.updated_by,
                 dv.payload_json AS draft_payload,
                 pv.payload_json AS published_payload
          FROM curated_program p
          LEFT JOIN curated_program_version dv ON dv.id = p.draft_version_id
          LEFT JOIN curated_program_version pv ON pv.id = p.published_version_id
          ORDER BY p.updated_at DESC
        `) as Array<Record<string, unknown>>;

        items = rows.map((r) => {
          const payload = (r.draft_payload ?? r.published_payload ?? {}) as CuratedProgram;
          return {
            id: String(r.id),
            institutionId: String(r.institution_id),
            schoolName: String(payload.schoolName ?? r.institution_id),
            collegeName: String(payload.collegeName ?? ""),
            level: String(payload.level ?? "school"),
            title: String(payload.title ?? r.id),
            programType: String(payload.programType ?? ""),
            admissionYear: String(payload.admissionYear ?? ""),
            activityYear: String(payload.activityYear ?? ""),
            cohort: String(payload.cohort ?? ""),
            applyEndDate: payload.applyEndDate ?? null,
            applyEndTime: payload.applyEndTime ?? null,
            contentVerification: String(payload.contentVerification ?? "link_readable"),
            status: String(r.status),
            draftRevision: Number(r.draft_revision ?? 1),
            publishedRevision: Number(r.published_revision ?? 0),
            rowVersion: Number(r.row_version ?? 1),
            isManuallyManaged: Boolean(r.is_manually_managed),
            updatedAt: r.updated_at ? String(r.updated_at) : null,
            updatedBy: r.updated_by ? String(r.updated_by) : null,
            sourceTier: "db",
            payload,
          };
        });
      } catch (err) {
        if (!isDbSchemaMissingError(err)) throw err;
        sourceTier = "static_fallback";
        migrationRequired = true;
      }
    }
  } else {
    sourceTier = "static_fallback";
    migrationRequired = true;
  }

  if (sourceTier === "static_fallback") {
    const stat = loadCuratedPrograms();
    items = stat.programs.map((p) => ({
      id: p.id,
      institutionId: p.institutionId,
      schoolName: p.schoolName,
      collegeName: p.collegeName,
      level: p.level,
      title: p.title,
      programType: p.programType,
      admissionYear: p.admissionYear,
      activityYear: p.activityYear,
      cohort: p.cohort,
      applyEndDate: p.applyEndDate,
      applyEndTime: p.applyEndTime ?? null,
      contentVerification: p.contentVerification ?? "link_readable",
      status: "published",
      draftRevision: 1,
      publishedRevision: 1,
      rowVersion: 1,
      isManuallyManaged: false,
      updatedAt: stat.updatedAt || null,
      updatedBy: "static_json",
      sourceTier: "static_fallback",
      payload: p,
    }));
  }

  const stats = {
    total: items.length,
    draft: items.filter((x) => x.status === "draft").length,
    pendingReview: items.filter((x) => x.status === "pending_review").length,
    published: items.filter((x) => x.status === "published").length,
    unpublished: items.filter((x) => x.status === "unpublished").length,
    verifiedContent: items.filter((x) => x.contentVerification === "verified_content").length,
    linkReadable: items.filter((x) => x.contentVerification === "link_readable").length,
  };

  const searchSchools = loadSearchableSchools();
  const parsedQ = q ? parseDirectoryQuery(q, searchSchools) : null;

  const filtered = items.filter((row) => {
    if (statusFilter !== "all" && row.status !== statusFilter) return false;
    if (levelFilter !== "all" && row.level !== levelFilter) return false;
    if (yearFilter !== "all" && row.admissionYear !== yearFilter) return false;
    if (verifyFilter !== "all" && row.contentVerification !== verifyFilter) return false;
    if (parsedQ && parsedQ.normalized) {
      const hay = `${row.id} ${row.institutionId} ${row.schoolName} ${row.collegeName} ${row.title} ${row.programType}`;
      if (!matchesParsedDirectoryQuery(parsedQ, { institutionId: row.institutionId, haystack: hay })) {
        return false;
      }
    }
    return true;
  });

  const start = (page - 1) * limit;
  const pageData = filtered.slice(start, start + limit);

  return NextResponse.json(
    {
      data: pageData,
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
      stats,
      sourceTier,
      migrationRequired,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  const auth = authorizeAdminRole(request, "editor");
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

  let body: {
    program?: CuratedProgram;
    links?: LinkedAnnouncementInput[];
    reason?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const prog = body.program;
  if (!prog || !prog.id?.trim()) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "请提供完整的项目草稿数据与唯一项目 ID。" },
      { status: 400 },
    );
  }
  const links = Array.isArray(body.links) ? body.links : [];
  const issues = validateProgramDraft(prog, links);
  const errors = issues.filter((i) => i.severity === "error");
  if (errors.length > 0) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: errors[0].message, issues },
      { status: 400 },
    );
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  const id = prog.id.trim().slice(0, 100);
  const verId = crypto.randomBytes(16).toString("hex");
  const auditId = newAuditId();
  const reason = (body.reason ?? "后台新建项目草稿").trim().slice(0, 400);

  try {
    const exists = (await sql`SELECT id FROM curated_program WHERE id = ${id} LIMIT 1`) as Array<
      Record<string, unknown>
    >;
    if (exists.length > 0) {
      return NextResponse.json(
        { error: "DUPLICATE_ID", message: `项目 ID ${id} 已存在，请更换唯一 ID。` },
        { status: 409 },
      );
    }

    const payloadJson = JSON.stringify({ ...prog, id });
    const linksJson = JSON.stringify(links);
    const linkSync = prepareAnnouncementSyncPayload(links);
    const auditAfter = JSON.stringify(
      sanitizeAuditPayload({ id, status: "draft", versionNumber: 1 }),
    );

    const created = (await sql`
      WITH inserted_prog AS (
        INSERT INTO curated_program
          (id, institution_id, college_unit_id, parent_program_id, status,
           draft_version_id, published_version_id, draft_revision, published_revision,
           is_manually_managed, row_version, updated_by, created_at, updated_at)
        VALUES
          (${id}, ${prog.institutionId}, ${prog.collegeUnitId ?? null}, ${prog.schoolReferenceId ?? null},
           'draft', ${verId}, NULL, 1, 0, true, 1, ${auth.principal.id}, NOW(), NOW())
        ON CONFLICT (id) DO NOTHING
        RETURNING id
      ),
      inserted_ver AS (
        INSERT INTO curated_program_version
          (id, program_id, version_number, action, payload_json, linked_announcements_json,
           diff_summary_json, actor_id, reason, created_at)
        SELECT
          ${verId}, p.id, 1, 'create_draft', ${payloadJson}::json, ${linksJson}::json,
          NULL, ${auth.principal.id}, ${reason}, NOW()
        FROM inserted_prog p
        RETURNING id
      ),
      inserted_links AS (
        INSERT INTO program_announcement
          (id, program_id, feed_update_id, article_url, article_title, published_date,
           relation_kind, scope, created_by, created_at)
        SELECT
          l.id, p.id, l.feed_update_id, l.article_url, l.article_title, l.published_date,
          l.relation_kind, 'draft', ${auth.principal.id}, NOW()
        FROM inserted_prog p
        CROSS JOIN jsonb_to_recordset(${linkSync.rowsJson}::jsonb) AS l(
          id text, feed_update_id text, article_url text, article_title text,
          published_date text, relation_kind text
        )
        ON CONFLICT (program_id, article_url, scope) DO NOTHING
        RETURNING id
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'curated_program.create_draft',
          'curated_program', p.id, NULL, ${auditAfter}::json, ${reason}, NOW()
        FROM inserted_prog p
        RETURNING id
      )
      SELECT id FROM inserted_prog
    `) as Array<Record<string, unknown>>;

    if (created.length === 0) {
      return NextResponse.json(
        { error: "DUPLICATE_ID", message: `项目 ID ${id} 已存在，请更换唯一 ID。` },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { committed: true, id, status: "draft", versionId: verId, rowVersion: 1, warnings: issues, auditId },
      { status: 201 },
    );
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
