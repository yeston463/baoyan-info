import { NextRequest, NextResponse } from "next/server";
import { authorizeAdminRole } from "@/lib/admin-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon";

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

  if (!isNeonConfigured()) {
    return NextResponse.json(
      { error: "DB_UNCONFIGURED", message: "未配置 Neon DATABASE_URL。" },
      { status: 503 },
    );
  }

  const sql = getNeonSql();
  if (!sql) return NextResponse.json({ error: "DB_OFFLINE" }, { status: 503 });

  const [
    instSummary,
    unitCountRows,
    sourceCountRows,
    channelSummary,
    feedbackSummary,
    feedSummary,
    recentFeedRows,
    missingChannelSchools,
    auditRows,
  ] = await Promise.all([
    sql`
      SELECT
        COUNT(*)::int AS total_schools,
        COUNT(*) FILTER (WHERE moe_985 = true)::int AS total_985,
        COUNT(*) FILTER (WHERE moe_211 = true)::int AS total_211,
        COUNT(*) FILTER (WHERE COALESCE(data_source_mode, '') <> 'public_search_index')::int AS direct_schools,
        COUNT(*) FILTER (WHERE data_source_mode = 'public_search_index')::int AS portal_only_schools
      FROM institution
    `,
    sql`SELECT COUNT(*)::int AS total_units FROM academic_unit`,
    sql`
      SELECT
        COUNT(*)::int AS total_sources,
        COUNT(*) FILTER (WHERE source_kind = 'tuimian_column')::int AS tuimian_columns
      FROM official_source
    `,
    sql`
      SELECT
        COUNT(*)::int AS total_channels,
        COUNT(DISTINCT institution_id)::int AS schools_with_channel,
        COUNT(DISTINCT institution_id) FILTER (WHERE channel_kind = 'portal_system')::int AS schools_with_portal,
        COUNT(DISTINCT institution_id) FILTER (WHERE channel_kind = 'wechat_mp')::int AS schools_with_wechat
      FROM official_channel_meta
    `,
    sql`
      SELECT
        COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
        COUNT(*) FILTER (WHERE status = 'needs_verify')::int AS needs_verify,
        COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
        COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected,
        COUNT(*)::int AS total
      FROM link_feedback
    `,
    sql`
      SELECT
        COUNT(*)::int AS total_updates,
        COUNT(DISTINCT institution_id)::int AS monitored_schools,
        MAX(first_seen_at) AS latest_seen_at
      FROM source_feed_update
    `,
    sql`
      SELECT u.id, u.institution_id, i.canonical_name AS school_name,
             u.title, u.article_url, u.source_url, u.published_at_raw, u.first_seen_at
      FROM source_feed_update u
      LEFT JOIN institution i ON i.id = u.institution_id
      ORDER BY u.first_seen_at DESC
      LIMIT 20
    `,
    sql`
      SELECT i.id, i.canonical_name, i.province, i.moe_985, i.moe_211, i.double_first_class,
             i.official_portal_url,
             EXISTS (
               SELECT 1 FROM official_channel_meta c
               WHERE c.institution_id = i.id AND c.channel_kind = 'portal_system'
             ) AS has_portal,
             EXISTS (
               SELECT 1 FROM official_channel_meta c
               WHERE c.institution_id = i.id AND c.channel_kind = 'wechat_mp'
             ) AS has_wechat
      FROM institution i
      WHERE NOT (
        EXISTS (
          SELECT 1 FROM official_channel_meta c
          WHERE c.institution_id = i.id AND c.channel_kind = 'portal_system'
        )
        AND EXISTS (
          SELECT 1 FROM official_channel_meta c
          WHERE c.institution_id = i.id AND c.channel_kind = 'wechat_mp'
        )
      )
      ORDER BY i.moe_985 DESC, i.moe_211 DESC, i.double_first_class DESC, i.id ASC
      LIMIT 120
    `,
    sql`
      SELECT id, actor_type, actor_id, action, entity_type, entity_id,
             before_json, after_json, reason, created_at
      FROM audit_log
      ORDER BY created_at DESC
      LIMIT 30
    `,
  ]);

  const inst = (instSummary as Array<Record<string, unknown>>)[0] ?? {};
  const units = (unitCountRows as Array<Record<string, unknown>>)[0] ?? {};
  const sources = (sourceCountRows as Array<Record<string, unknown>>)[0] ?? {};
  const ch = (channelSummary as Array<Record<string, unknown>>)[0] ?? {};
  const fb = (feedbackSummary as Array<Record<string, unknown>>)[0] ?? {};
  const fd = (feedSummary as Array<Record<string, unknown>>)[0] ?? {};

  return NextResponse.json(
    {
      coverage: {
        totalSchools: Number(inst.total_schools ?? 0),
        total985: Number(inst.total_985 ?? 0),
        total211: Number(inst.total_211 ?? 0),
        directSchools: Number(inst.direct_schools ?? 0),
        portalOnlySchools: Number(inst.portal_only_schools ?? 0),
        totalUnits: Number(units.total_units ?? 0),
        totalSources: Number(sources.total_sources ?? 0),
        tuimianColumns: Number(sources.tuimian_columns ?? 0),
        totalChannels: Number(ch.total_channels ?? 0),
        schoolsWithChannel: Number(ch.schools_with_channel ?? 0),
        schoolsWithPortal: Number(ch.schools_with_portal ?? 0),
        schoolsWithWechat: Number(ch.schools_with_wechat ?? 0),
      },
      feedback: {
        pending: Number(fb.pending ?? 0),
        needsVerify: Number(fb.needs_verify ?? 0),
        approved: Number(fb.approved ?? 0),
        rejected: Number(fb.rejected ?? 0),
        total: Number(fb.total ?? 0),
      },
      feedWatch: {
        totalUpdates: Number(fd.total_updates ?? 0),
        monitoredSchools: Number(fd.monitored_schools ?? 0),
        latestSeenAt: fd.latest_seen_at ? String(fd.latest_seen_at) : null,
        recentUpdates: (recentFeedRows as Array<Record<string, unknown>>).map((r) => ({
          id: String(r.id),
          institutionId: String(r.institution_id),
          schoolName: String(r.school_name ?? r.institution_id),
          title: String(r.title),
          articleUrl: String(r.article_url),
          sourceUrl: String(r.source_url),
          publishedAtRaw: r.published_at_raw ? String(r.published_at_raw) : null,
          firstSeenAt: String(r.first_seen_at),
        })),
      },
      missingChannelSchools: (missingChannelSchools as Array<Record<string, unknown>>).map(
        (r) => ({
          id: String(r.id),
          schoolName: String(r.canonical_name),
          province: String(r.province ?? ""),
          moe985: Boolean(r.moe_985),
          moe211: Boolean(r.moe_211),
          doubleFirstClass: Boolean(r.double_first_class),
          officialPortalUrl: r.official_portal_url ? String(r.official_portal_url) : null,
          hasPortal: Boolean(r.has_portal),
          hasWechat: Boolean(r.has_wechat),
        }),
      ),
      auditLogs: (auditRows as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        actorType: String(r.actor_type),
        actorId: r.actor_id ? String(r.actor_id) : null,
        action: String(r.action),
        entityType: String(r.entity_type),
        entityId: String(r.entity_id),
        beforeJson: r.before_json ?? null,
        afterJson: r.after_json ?? null,
        reason: r.reason ? String(r.reason) : null,
        createdAt:
          r.created_at instanceof Date
            ? r.created_at.toISOString()
            : String(r.created_at),
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
