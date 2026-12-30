import { NextRequest, NextResponse } from "next/server";
import { authorizeAdminRole } from "@/lib/admin-auth";
import { isDbSchemaMissingError } from "@/lib/admin-tx";
import {
  queryAdminUpdates,
  type AdminUpdateRow,
  type UpdateAnomalyCode,
} from "@/lib/admin-updates";
import type { AttributionLevel } from "@/lib/college-attribution";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";
import { loadSearchableSchools } from "@/lib/school-search-server";
import { normalizeTimestampIso } from "@/lib/updates-date";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function asAttr(raw: unknown): AttributionLevel | null {
  if (raw === "school" || raw === "college" || raw === "institute" || raw === "unknown") {
    return raw;
  }
  return null;
}

const VALID_ANOMALIES = new Set<string>([
  "all",
  "any",
  "glued_date",
  "missing_date",
  "leading_bullet",
  "year_conflict",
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

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  let rawRows: Array<Record<string, unknown>> = [];
  let proposalCounts = new Map<string, number>();
  let schemaTier: "23a" | "b6" | "base" = "23a";

  try {
    rawRows = (await sql`
      SELECT u.id, u.institution_id,
             COALESCE(i.current_display_name, i.canonical_name, u.institution_id) AS school_name,
             u.source_url, u.title, u.article_url,
             u.published_at_raw, u.published_date, u.first_seen_at, u.last_checked_at,
             u.raw_title, u.raw_published_at_text, u.raw_article_url,
             u.corrected_title, u.corrected_published_date,
             u.attribution_level, u.attribution_unit_id, u.attribution_unit_name,
             u.is_hidden, u.hidden_reason, u.hidden_at, u.hidden_by,
             u.manual_verified_at, u.manual_verified_by,
             u.linked_program_id, u.row_version, u.updated_at
      FROM source_feed_update u
      LEFT JOIN institution i ON i.id = u.institution_id
    `) as Array<Record<string, unknown>>;

    try {
      const propRows = (await sql`
        SELECT feed_update_id, COUNT(*)::int AS cnt
        FROM source_feed_proposal
        WHERE status = 'pending'
        GROUP BY feed_update_id
      `) as Array<Record<string, unknown>>;
      proposalCounts = new Map(
        propRows.map((p) => [String(p.feed_update_id), Number(p.cnt ?? 0)]),
      );
    } catch {
      proposalCounts = new Map();
    }
  } catch (err) {
    if (!isDbSchemaMissingError(err)) throw err;
    try {
      schemaTier = "b6";
      rawRows = (await sql`
        SELECT u.id, u.institution_id,
               COALESCE(i.current_display_name, i.canonical_name, u.institution_id) AS school_name,
               u.source_url, u.title, u.article_url,
               u.published_at_raw, u.published_date, u.first_seen_at, u.last_checked_at
        FROM source_feed_update u
        LEFT JOIN institution i ON i.id = u.institution_id
      `) as Array<Record<string, unknown>>;
    } catch (err2) {
      if (!isDbSchemaMissingError(err2)) throw err2;
      schemaTier = "base";
      rawRows = (await sql`
        SELECT u.id, u.institution_id,
               COALESCE(i.current_display_name, i.canonical_name, u.institution_id) AS school_name,
               u.source_url, u.title, u.article_url,
               u.published_at_raw, u.first_seen_at
        FROM source_feed_update u
        LEFT JOIN institution i ON i.id = u.institution_id
      `) as Array<Record<string, unknown>>;
    }
  }

  const mapped: AdminUpdateRow[] = rawRows.map((r) => {
    const id = String(r.id);
    return {
      id,
      institutionId: String(r.institution_id),
      schoolName: String(r.school_name ?? r.institution_id),
      sourceUrl: String(r.source_url),
      title: String(r.title),
      rawTitle: r.raw_title !== undefined && r.raw_title !== null ? String(r.raw_title) : null,
      rawPublishedAtText:
        r.raw_published_at_text !== undefined && r.raw_published_at_text !== null
          ? String(r.raw_published_at_text)
          : null,
      rawArticleUrl:
        r.raw_article_url !== undefined && r.raw_article_url !== null
          ? String(r.raw_article_url)
          : null,
      articleUrl: String(r.article_url),
      correctedTitle: r.corrected_title ? String(r.corrected_title) : null,
      correctedPublishedDate: r.corrected_published_date
        ? String(r.corrected_published_date)
        : null,
      publishedAtRaw: r.published_at_raw ? String(r.published_at_raw) : null,
      publishedDate: r.published_date ? String(r.published_date) : null,
      attributionLevel: asAttr(r.attribution_level),
      attributionUnitId: r.attribution_unit_id ? String(r.attribution_unit_id) : null,
      attributionUnitName: r.attribution_unit_name ? String(r.attribution_unit_name) : null,
      isHidden: Boolean(r.is_hidden),
      hiddenReason: r.hidden_reason ? String(r.hidden_reason) : null,
      hiddenAt: r.hidden_at ? normalizeTimestampIso(r.hidden_at as string | Date) : null,
      hiddenBy: r.hidden_by ? String(r.hidden_by) : null,
      manualVerifiedAt: r.manual_verified_at
        ? normalizeTimestampIso(r.manual_verified_at as string | Date)
        : null,
      manualVerifiedBy: r.manual_verified_by ? String(r.manual_verified_by) : null,
      linkedProgramId: r.linked_program_id ? String(r.linked_program_id) : null,
      pendingProposalCount: proposalCounts.get(id) ?? 0,
      rowVersion: Number(r.row_version ?? 1),
      firstSeenAt: normalizeTimestampIso(r.first_seen_at as string | Date | null),
      lastCheckedAt: r.last_checked_at
        ? normalizeTimestampIso(r.last_checked_at as string | Date)
        : null,
      updatedAt: r.updated_at ? normalizeTimestampIso(r.updated_at as string | Date) : null,
    };
  });

  const sp = request.nextUrl.searchParams;
  const rawAnomaly = (sp.get("anomaly") ?? "all").trim();
  const anomaly = (
    VALID_ANOMALIES.has(rawAnomaly) ? rawAnomaly : "all"
  ) as "all" | "any" | UpdateAnomalyCode;
  const rawAttr = (sp.get("attribution") ?? "all").trim();
  const attribution = (
    ["all", "unset", "school", "college", "institute", "unknown"].includes(rawAttr)
      ? rawAttr
      : "all"
  ) as "all" | "unset" | AttributionLevel;
  const rawVerified = (sp.get("verified") ?? "all").trim();
  const verified = (
    rawVerified === "verified" || rawVerified === "unverified" ? rawVerified : "all"
  ) as "all" | "verified" | "unverified";
  const rawHidden = (sp.get("hidden") ?? "all").trim();
  const hidden = (
    rawHidden === "visible" || rawHidden === "hidden" ? rawHidden : "all"
  ) as "all" | "visible" | "hidden";
  const rawSort = (sp.get("sort") ?? "newest").trim();
  const sort = (
    ["newest", "published", "oldest", "version"].includes(rawSort) ? rawSort : "newest"
  ) as "newest" | "published" | "oldest" | "version";

  const result = queryAdminUpdates(mapped, {
    q: sp.get("q") ?? "",
    institutionId: sp.get("institutionId") ?? "",
    year: sp.get("year") ?? "all",
    attribution,
    verified,
    hidden,
    anomaly,
    sort,
    page: Number.parseInt(sp.get("page") ?? "1", 10) || 1,
    limit: Number.parseInt(sp.get("limit") ?? "25", 10) || 25,
    searchSchools: loadSearchableSchools(),
  });

  return NextResponse.json(
    {
      ...result,
      schemaTier,
      migrationRequired: schemaTier !== "23a",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
