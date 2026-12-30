import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { newAuditId } from "@/lib/admin-audit";
import { authorizeAdminRole } from "@/lib/admin-auth";
import {
  detectAllQualityIssues,
  reconcileQualityIssues,
  type QualityIssueItem,
  type QualityRuleCode,
  type QualityScanInput,
  type QualityStatus,
} from "@/lib/admin-quality";
import { isDbSchemaMissingError } from "@/lib/admin-tx";
import { loadCuratedPrograms } from "@/lib/curated-programs";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function loadStaticChannels(): Array<{
  id: string;
  institutionId: string;
  label: string;
  value: string;
  sourceUrl?: string | null;
  verifiedAt?: string | null;
}> {
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "public", "data", "official-channels.json"), "utf8"),
    ) as { data?: Record<string, Array<Record<string, unknown>>> };
    const out: Array<{
      id: string;
      institutionId: string;
      label: string;
      value: string;
      sourceUrl?: string | null;
      verifiedAt?: string | null;
    }> = [];
    for (const [iid, list] of Object.entries(raw.data ?? {})) {
      list.forEach((c, idx) => {
        out.push({
          id: `${iid}-${idx}`,
          institutionId: iid,
          label: String(c.label ?? ""),
          value: String(c.value ?? ""),
          sourceUrl: c.sourceUrl ? String(c.sourceUrl) : null,
          verifiedAt: c.verifiedAt ? String(c.verifiedAt) : null,
        });
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function runLiveDetection() {
  const nowIso = new Date().toISOString();
  const staticPrograms = loadCuratedPrograms().programs;
  const staticChannels = loadStaticChannels();

  let updates: Array<{
    id: string;
    institutionId: string;
    title: string;
    correctedTitle?: string | null;
    articleUrl: string;
    publishedDate?: string | null;
    correctedPublishedDate?: string | null;
    publishedAtRaw?: string | null;
    attributionLevel?: string | null;
    isHidden?: boolean;
  }> = [];
  let programs: QualityScanInput["programs"] = staticPrograms.map((p) => ({
    id: p.id,
    institutionId: p.institutionId,
    title: p.title,
    admissionYear: p.admissionYear,
    publishedAt: p.publishedAt,
    applyStartDate: p.applyStartDate,
    applyEndDate: p.applyEndDate,
    announcementUrl: p.announcementUrl,
    officialUrl: p.officialUrl,
    verifiedAt: p.verifiedAt,
    contentVerification: p.contentVerification,
    sourceNote: p.sourceNote,
  }));
  let persisted: QualityIssueItem[] = [];
  let hasDbTable = false;

  const sql = getNeonSql();
  if (sql && isNeonConfigured()) {
    try {
      const uRows = (await sql`
        SELECT id, institution_id, title, article_url, published_at_raw,
               corrected_title, corrected_published_date, published_date,
               attribution_level, is_hidden
        FROM source_feed_update
      `) as Array<Record<string, unknown>>;
      updates = uRows.map((r) => ({
        id: String(r.id),
        institutionId: String(r.institution_id),
        title: String(r.title),
        correctedTitle: r.corrected_title ? String(r.corrected_title) : null,
        articleUrl: String(r.article_url),
        publishedDate: r.published_date ? String(r.published_date) : null,
        correctedPublishedDate: r.corrected_published_date
          ? String(r.corrected_published_date)
          : null,
        publishedAtRaw: r.published_at_raw ? String(r.published_at_raw) : null,
        attributionLevel: r.attribution_level ? String(r.attribution_level) : null,
        isHidden: Boolean(r.is_hidden),
      }));
    } catch {
      updates = [];
    }

    try {
      const pRows = (await sql`
        SELECT p.id, p.institution_id, dv.payload_json AS payload
        FROM curated_program p
        LEFT JOIN curated_program_version dv ON dv.id = p.draft_version_id
        WHERE p.status <> 'archived'
      `) as Array<Record<string, unknown>>;
      if (pRows.length > 0) {
        programs = pRows.map((r) => {
          const pl = (r.payload ?? {}) as Record<string, unknown>;
          return {
            id: String(r.id),
            institutionId: String(r.institution_id),
            title: String(pl.title ?? r.id),
            admissionYear: pl.admissionYear ? String(pl.admissionYear) : null,
            publishedAt: pl.publishedAt ? String(pl.publishedAt) : null,
            applyStartDate: pl.applyStartDate ? String(pl.applyStartDate) : null,
            applyEndDate: pl.applyEndDate ? String(pl.applyEndDate) : null,
            announcementUrl: pl.announcementUrl ? String(pl.announcementUrl) : null,
            officialUrl: pl.officialUrl ? String(pl.officialUrl) : null,
            verifiedAt: pl.verifiedAt ? String(pl.verifiedAt) : null,
            contentVerification: pl.contentVerification ? String(pl.contentVerification) : null,
            sourceNote: pl.sourceNote ? String(pl.sourceNote) : null,
          };
        });
      }
    } catch {
      // 保留静态项目基线
    }

    try {
      const qRows = (await sql`SELECT * FROM data_quality_issue`) as Array<Record<string, unknown>>;
      hasDbTable = true;
      persisted = qRows.map((r) => ({
        dedupeKey: String(r.dedupe_key),
        entityType: String(r.entity_type) as QualityIssueItem["entityType"],
        entityId: String(r.entity_id),
        ruleCode: String(r.rule_code) as QualityRuleCode,
        severity: String(r.severity) as QualityIssueItem["severity"],
        title: String(r.title),
        evidence: String(r.evidence ?? ""),
        suggestion: String(r.suggestion ?? ""),
        assignee: r.assignee ? String(r.assignee) : null,
        status: String(r.status) as QualityStatus,
        resolutionReason: r.resolution_reason ? String(r.resolution_reason) : null,
        reopenedCount: Number(r.reopened_count ?? 0),
        detectedAt: String(r.detected_at),
        lastSeenAt: String(r.last_seen_at),
        resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      }));
    } catch (err) {
      if (!isDbSchemaMissingError(err)) throw err;
    }
  }

  const detected = detectAllQualityIssues({
    nowIso,
    updates,
    programs,
    channels: staticChannels,
  });

  const recon = reconcileQualityIssues(persisted, detected, nowIso);
  return { nowIso, hasDbTable, ...recon };
}

export async function GET(request: NextRequest) {
  const auth = authorizeAdminRole(request, "viewer");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.code, message: auth.message }, { status: auth.status });
  }
  const sp = request.nextUrl.searchParams;
  const rule = (sp.get("rule") ?? "all").trim();
  const status = (sp.get("status") ?? "open").trim();
  const { merged, hasDbTable, nowIso } = await runLiveDetection();

  const countsByRule: Record<string, number> = {};
  const countsByStatus: Record<string, number> = { open: 0, resolved: 0, ignored: 0 };
  for (const it of merged) {
    countsByStatus[it.status] = (countsByStatus[it.status] ?? 0) + 1;
    if (it.status === "open") {
      countsByRule[it.ruleCode] = (countsByRule[it.ruleCode] ?? 0) + 1;
    }
  }

  const filtered = merged.filter((it) => {
    if (status !== "all" && it.status !== status) return false;
    if (rule !== "all" && it.ruleCode !== rule) return false;
    return true;
  });

  return NextResponse.json(
    {
      data: filtered,
      total: filtered.length,
      countsByRule,
      countsByStatus,
      checkedAt: nowIso,
      persisted: hasDbTable,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * 幂等扫描并持久化对账 data_quality_issue（连续运行不重复建单）。
 */
export async function POST(request: NextRequest) {
  const auth = authorizeAdminRole(request, "editor");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.code, message: auth.message }, { status: auth.status });
  }
  const sql = getNeonSql();
  if (!sql || !isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }
  const { merged, createdCount, resolvedCount, reopenedCount, hasDbTable, nowIso } =
    await runLiveDetection();
  if (!hasDbTable) {
    return NextResponse.json(
      { error: "MIGRATION_REQUIRED", message: "请先执行 d3batch23c 迁移。" },
      { status: 503 },
    );
  }
  const batchPayload = merged.map((it) => ({
    id: crypto.randomBytes(16).toString("hex"),
    dedupe_key: it.dedupeKey,
    entity_type: it.entityType,
    entity_id: it.entityId,
    rule_code: it.ruleCode,
    severity: it.severity,
    title: it.title.slice(0, 320),
    evidence: it.evidence,
    suggestion: it.suggestion,
    assignee: it.assignee,
    status: it.status,
    resolution_reason: it.resolutionReason ?? null,
    reopened_count: it.reopenedCount,
    detected_at: it.detectedAt,
    last_seen_at: it.lastSeenAt,
    resolved_at: it.resolvedAt ?? null,
  }));
  const auditId = newAuditId();
  await sql`
    WITH upserted AS (
      INSERT INTO data_quality_issue
        (id, dedupe_key, entity_type, entity_id, rule_code, severity, title,
         evidence, suggestion, assignee, status, resolution_reason, reopened_count,
         row_version, detected_at, last_seen_at, resolved_at)
      SELECT
        x.id, x.dedupe_key, x.entity_type, x.entity_id, x.rule_code, x.severity, x.title,
        x.evidence, x.suggestion, x.assignee, x.status, x.resolution_reason, x.reopened_count,
        1, x.detected_at::timestamptz, x.last_seen_at::timestamptz, x.resolved_at::timestamptz
      FROM jsonb_to_recordset(${JSON.stringify(batchPayload)}::jsonb) AS x(
        id text, dedupe_key text, entity_type text, entity_id text, rule_code text,
        severity text, title text, evidence text, suggestion text, assignee text,
        status text, resolution_reason text, reopened_count int,
        detected_at text, last_seen_at text, resolved_at text
      )
      ON CONFLICT (dedupe_key) DO UPDATE SET
        evidence = EXCLUDED.evidence,
        suggestion = EXCLUDED.suggestion,
        status = EXCLUDED.status,
        resolution_reason = EXCLUDED.resolution_reason,
        reopened_count = EXCLUDED.reopened_count,
        last_seen_at = EXCLUDED.last_seen_at,
        resolved_at = EXCLUDED.resolved_at,
        row_version = data_quality_issue.row_version + 1
      RETURNING id
    ),
    audit AS (
      INSERT INTO audit_log
        (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
      VALUES
        (${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'quality_issue.reconcile',
         'data_quality_issue', 'batch', NULL,
         ${JSON.stringify({ total: merged.length, createdCount, resolvedCount, reopenedCount })}::json,
         '后台幂等巡检对账', NOW())
      RETURNING id
    )
    SELECT COUNT(*)::int AS affected FROM upserted
  `;
  return NextResponse.json({
    checkedAt: nowIso,
    total: merged.length,
    createdCount,
    resolvedCount,
    reopenedCount,
  });
}

/**
 * 标记异常待办状态（resolved / ignored / open 复查）+ 同事务审计日志。
 */
export async function PATCH(request: NextRequest) {
  const auth = authorizeAdminRole(request, "editor");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.code, message: auth.message }, { status: auth.status });
  }
  const sql = getNeonSql();
  if (!sql || !isNeonConfigured()) {
    return NextResponse.json({ error: "DB_UNCONFIGURED" }, { status: 503 });
  }
  let body: { dedupeKey?: unknown; status?: unknown; reason?: unknown; assignee?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  const dedupeKey = typeof body.dedupeKey === "string" ? body.dedupeKey.trim() : "";
  const status =
    body.status === "open" || body.status === "resolved" || body.status === "ignored"
      ? body.status
      : null;
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 400) : "";
  const assignee = typeof body.assignee === "string" ? body.assignee.trim().slice(0, 64) || null : null;
  if (!dedupeKey || !status || !reason) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "请提供 dedupeKey、目标状态与理由。" },
      { status: 400 },
    );
  }
  const auditId = newAuditId();
  try {
    const rows = (await sql`
      WITH updated AS (
        UPDATE data_quality_issue
        SET status = ${status},
            resolution_reason = ${reason},
            assignee = COALESCE(${assignee}, assignee),
            resolved_at = CASE WHEN ${status} = 'resolved' THEN NOW() ELSE NULL END,
            row_version = row_version + 1
        WHERE dedupe_key = ${dedupeKey}
        RETURNING dedupe_key, status, row_version
      ),
      audit AS (
        INSERT INTO audit_log
          (id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json, reason, created_at)
        SELECT
          ${auditId}, ${auth.principal.role}, ${auth.principal.id}, 'quality_issue.update',
          'data_quality_issue', u.dedupe_key, NULL,
          ${JSON.stringify({ status, assignee })}::json, ${reason}, NOW()
        FROM updated u
        RETURNING id
      )
      SELECT * FROM updated
    `) as Array<Record<string, unknown>>;
    if (rows.length === 0) {
      return NextResponse.json({ error: "NOT_FOUND", message: "请先执行一次扫描落库。" }, { status: 404 });
    }
    return NextResponse.json({ data: rows[0], auditId });
  } catch (err) {
    if (isDbSchemaMissingError(err)) {
      return NextResponse.json({ error: "MIGRATION_REQUIRED" }, { status: 503 });
    }
    throw err;
  }
}
