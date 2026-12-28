import type {
  CoverageDetailResponse,
  CoverageSourceItem,
  CoverageStats,
  CoverageUnitItem,
  Institution,
} from "./types";
import { getNeonSql } from "./neon";

const TUIMIAN_UNIT_NAME = "研究生院（推免专栏候选）";
const CANDIDATE_UNIT_TYPES = new Set([
  "college",
  "department",
  "institute",
  "medical_school",
  "affiliated_hospital",
]);

function asArray<T>(val: unknown): T[] {
  return Array.isArray(val) ? (val as T[]) : [];
}

function asNumber(val: unknown): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function queryCoverageFromNeon(params: {
  q?: string;
  tier?: string;
  province?: string;
}): Promise<{
  data: Institution[];
  total: number;
  provinces: string[];
  stats: CoverageStats;
  meta: { live: true; driver: "neon-serverless"; baselineSources: string[]; coverageDenominatorPending: true };
} | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  const [instRows, campusRows, unitAggRows, srcAggRows] = await Promise.all([
    sql`
      SELECT id, canonical_name, current_display_name, aliases_json, province, city,
             moe_211, moe_985, needs_multi_campus_check, rename_note, coverage_status,
             official_portal_url, last_checked_at
      FROM institution
      ORDER BY id
    `,
    sql`
      SELECT institution_id, name, city, scope_note
      FROM campus
      ORDER BY institution_id, name
    `,
    sql`
      SELECT c.institution_id,
             COUNT(u.id) AS total_units,
             SUM(CASE WHEN u.unit_type IN ('college','department','institute','medical_school','affiliated_hospital') THEN 1 ELSE 0 END) AS candidate_cnt
      FROM campus c
      JOIN academic_unit u ON u.campus_id = c.id
      GROUP BY c.institution_id
    `,
    sql`
      SELECT c.institution_id,
             COUNT(s.id) AS total_sources,
             SUM(CASE WHEN s.enabled IS TRUE THEN 1 ELSE 0 END) AS enabled_sources,
             SUM(CASE WHEN u.name = ${TUIMIAN_UNIT_NAME} THEN 1 ELSE 0 END) AS tuimian_cnt
      FROM campus c
      JOIN academic_unit u ON u.campus_id = c.id
      JOIN official_source s ON s.academic_unit_id = u.id
      GROUP BY c.institution_id
    `,
  ]);

  const campusesByInst = new Map<string, Array<{ name: string; city: string; note: string }>>();
  for (const row of campusRows as Array<Record<string, unknown>>) {
    const instId = String(row.institution_id);
    const list = campusesByInst.get(instId) ?? [];
    list.push({
      name: String(row.name),
      city: String(row.city),
      note: row.scope_note ? String(row.scope_note) : "",
    });
    campusesByInst.set(instId, list);
  }

  const unitTotalMap = new Map<string, number>();
  const candMap = new Map<string, number>();
  for (const row of unitAggRows as Array<Record<string, unknown>>) {
    const id = String(row.institution_id);
    unitTotalMap.set(id, asNumber(row.total_units));
    candMap.set(id, asNumber(row.candidate_cnt));
  }

  const srcMap = new Map<string, number>();
  const enabledMap = new Map<string, number>();
  const tuimianMap = new Map<string, number>();
  for (const row of srcAggRows as Array<Record<string, unknown>>) {
    const id = String(row.institution_id);
    srcMap.set(id, asNumber(row.total_sources));
    enabledMap.set(id, asNumber(row.enabled_sources));
    tuimianMap.set(id, asNumber(row.tuimian_cnt));
  }

  const tier = params.tier ?? "all";
  const province = params.province ?? "全部";
  const tokens = (params.q ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const provinceSet = new Set<string>();
  const filtered: Institution[] = [];
  let total985 = 0;
  let multiCampusFlagged = 0;
  let renameFlagged = 0;
  let ge1 = 0;
  let ge8 = 0;
  let withTuimian = 0;

  for (const row of instRows as Array<Record<string, unknown>>) {
    const id = String(row.id);
    const moe985 = Boolean(row.moe_985);
    const needsMulti = Boolean(row.needs_multi_campus_check);
    const renameNote = row.rename_note ? String(row.rename_note) : undefined;
    const prov = String(row.province);
    for (const part of prov.split("/")) {
      if (part.trim()) provinceSet.add(part.trim());
    }
    if (moe985) total985 += 1;
    if (needsMulti) multiCampusFlagged += 1;
    if (renameNote) renameFlagged += 1;

    const candCnt = candMap.get(id) ?? 0;
    const tmCnt = tuimianMap.get(id) ?? 0;
    if (candCnt >= 1) ge1 += 1;
    if (candCnt >= 8) ge8 += 1;
    if (tmCnt >= 1) withTuimian += 1;

    if (tier === "985" && !moe985) continue;
    if (tier === "only211" && moe985) continue;
    if (tier === "multiCampus" && !needsMulti) continue;
    if (tier === "renamed" && !renameNote) continue;
    if (tier === "manualReview" && candCnt >= 8) continue;
    if (tier === "withTuimian" && tmCnt === 0) continue;
    if (province !== "全部" && !prov.includes(province)) continue;

    const aliases = asArray<string>(row.aliases_json);
    const campusNotes = campusesByInst.get(id) ?? [];
    const hay = [
      id,
      String(row.canonical_name),
      row.current_display_name ? String(row.current_display_name) : "",
      prov,
      String(row.city),
      ...aliases,
      ...campusNotes.map((c) => c.name),
    ]
      .join(" ")
      .toLowerCase();
    if (tokens.length > 0 && !tokens.every((t) => hay.includes(t))) continue;

    const auditStatus =
      candCnt >= 8 ? "discovered" : candCnt >= 1 ? "partial" : "manual_review";
    const portalUrl = row.official_portal_url
      ? String(row.official_portal_url)
      : undefined;
    let rootDomain: string | null = null;
    if (portalUrl) {
      const m = portalUrl.toLowerCase().match(/([a-z0-9-]+\.edu\.cn)/);
      rootDomain = m ? m[1] : null;
    }

    filtered.push({
      id,
      canonicalName: String(row.canonical_name),
      currentDisplayName: row.current_display_name
        ? String(row.current_display_name)
        : undefined,
      aliases,
      province: prov,
      city: String(row.city),
      moe211: true,
      moe985,
      needsMultiCampusCheck: needsMulti,
      campusNotes,
      renameNote,
      coverageStatus: String(row.coverage_status) as Institution["coverageStatus"],
      unitCount: unitTotalMap.get(id) ?? 0,
      candidateCollegeCount: candCnt,
      tuimianCount: tmCnt,
      sourceCount: srcMap.get(id) ?? 0,
      verifiedSourceCount: enabledMap.get(id) ?? 0,
      auditStatus,
      rootDomain,
      auditErrors: [],
      lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
      officialPortalUrl: portalUrl,
    });
  }

  const total211 = (instRows as Array<unknown>).length;
  const totalUnits = Array.from(unitTotalMap.values()).reduce((a, b) => a + b, 0);
  const totalCandidates = Array.from(candMap.values()).reduce((a, b) => a + b, 0);
  const totalSources = Array.from(srcMap.values()).reduce((a, b) => a + b, 0);
  const totalEnabled = Array.from(enabledMap.values()).reduce((a, b) => a + b, 0);
  const totalTuimian = Array.from(tuimianMap.values()).reduce((a, b) => a + b, 0);

  return {
    data: filtered,
    total: filtered.length,
    provinces: Array.from(provinceSet).sort(),
    stats: {
      total211,
      total985,
      only211: total211 - total985,
      multiCampusFlagged,
      renameFlagged,
      totalCampuses: (campusRows as Array<unknown>).length,
      totalUnits,
      totalCandidateColleges: totalCandidates,
      totalSources,
      totalTuimianColumns: totalTuimian,
      institutionsWithGe1Unit: ge1,
      institutionsWithGe8Units: ge8,
      institutionsWithTuimian: withTuimian,
      institutionsNeedingManualReview: total211 - ge8,
      enabledSourceCount: totalEnabled,
      mappedUnitCount: null,
      verifiedSourceCount: totalEnabled,
      requiredSourceCount: null,
      pendingReviewCount: null,
      coverageDenominatorPending: true,
    },
    meta: {
      live: true,
      driver: "neon-serverless",
      baselineSources: [
        "https://www.moe.gov.cn/srcsite/A22/s7065/200512/t20051223_82762.html",
        "https://www.moe.gov.cn/srcsite/A22/s7065/200612/t20061206_128833.html",
      ],
      coverageDenominatorPending: true,
    },
  };
}

export async function queryCoverageDetailFromNeon(
  institutionId: string,
  params: { q?: string; unitType?: string },
): Promise<CoverageDetailResponse | "NOT_FOUND" | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  const instRows = (await sql`
    SELECT id, canonical_name, current_display_name, aliases_json, province, city,
           moe_211, moe_985, needs_multi_campus_check, rename_note, coverage_status,
           official_portal_url, last_checked_at
    FROM institution
    WHERE id = ${institutionId}
    LIMIT 1
  `) as Array<Record<string, unknown>>;

  const inst = instRows[0];
  if (!inst) return "NOT_FOUND";

  const [campusRows, unitRows, srcRows, assertionRows] = await Promise.all([
    sql`
      SELECT id, name, city, scope_note
      FROM campus
      WHERE institution_id = ${institutionId}
      ORDER BY name
    `,
    sql`
      SELECT u.id, u.campus_id, u.unit_type, u.name, u.code, u.coverage_status
      FROM academic_unit u
      JOIN campus c ON c.id = u.campus_id
      WHERE c.institution_id = ${institutionId}
      ORDER BY u.unit_type, u.code, u.name
    `,
    sql`
      SELECT s.id, s.academic_unit_id, s.url, s.source_kind, s.scope_note, s.check_policy, s.enabled
      FROM official_source s
      JOIN academic_unit u ON u.id = s.academic_unit_id
      JOIN campus c ON c.id = u.campus_id
      WHERE c.institution_id = ${institutionId}
      ORDER BY s.id
    `,
    sql`
      SELECT a.academic_unit_id, a.admission_year, a.assertion_type, a.note
      FROM coverage_assertion a
      JOIN academic_unit u ON u.id = a.academic_unit_id
      JOIN campus c ON c.id = u.campus_id
      WHERE c.institution_id = ${institutionId}
      ORDER BY a.admission_year DESC
    `,
  ]);

  const campusMap = new Map<string, string>();
  const campusNotes: Array<{ name: string; city: string; note: string }> = [];
  for (const c of campusRows as Array<Record<string, unknown>>) {
    campusMap.set(String(c.id), String(c.name));
    campusNotes.push({
      name: String(c.name),
      city: String(c.city),
      note: c.scope_note ? String(c.scope_note) : "",
    });
  }

  const sourcesByUnit = new Map<string, CoverageSourceItem[]>();
  let totalSources = 0;
  let enabledSources = 0;
  for (const s of srcRows as Array<Record<string, unknown>>) {
    const uid = String(s.academic_unit_id);
    const list = sourcesByUnit.get(uid) ?? [];
    const enabled = Boolean(s.enabled);
    totalSources += 1;
    if (enabled) enabledSources += 1;
    list.push({
      id: String(s.id),
      url: String(s.url),
      sourceKind: String(s.source_kind),
      scopeNote: s.scope_note ? String(s.scope_note) : null,
      checkPolicy: String(s.check_policy),
      enabled,
    });
    sourcesByUnit.set(uid, list);
  }

  const assertionByUnit = new Map<
    string,
    { admissionYear: string; assertionType: string; note: string | null }
  >();
  for (const a of assertionRows as Array<Record<string, unknown>>) {
    const uid = String(a.academic_unit_id);
    if (!assertionByUnit.has(uid)) {
      assertionByUnit.set(uid, {
        admissionYear: String(a.admission_year),
        assertionType: String(a.assertion_type),
        note: a.note ? String(a.note) : null,
      });
    }
  }

  const kw = (params.q ?? "").trim().toLowerCase();
  const unitType = params.unitType ?? "all";
  const tuimianColumns: CoverageSourceItem[] = [];
  const schoolPortals: CoverageUnitItem[] = [];
  const colleges: CoverageUnitItem[] = [];
  let candidateTotal = 0;
  let totalTuimian = 0;

  for (const u of unitRows as Array<Record<string, unknown>>) {
    const uid = String(u.id);
    const uname = String(u.name);
    const utype = String(u.unit_type);
    const sources = sourcesByUnit.get(uid) ?? [];
    const campusName = campusMap.get(String(u.campus_id)) ?? "校本部";
    if (CANDIDATE_UNIT_TYPES.has(utype)) candidateTotal += 1;

    if (uname === TUIMIAN_UNIT_NAME) {
      totalTuimian += sources.length;
      for (const s of sources) {
        const hay = `${s.scopeNote ?? ""} ${s.url}`.toLowerCase();
        if (kw && !hay.includes(kw)) continue;
        tuimianColumns.push(s);
      }
      continue;
    }

    if (unitType !== "all" && utype !== unitType) continue;
    const hay = [
      uname,
      u.code ? String(u.code) : "",
      campusName,
      ...sources.map((s) => s.url),
    ]
      .join(" ")
      .toLowerCase();
    if (kw && !hay.includes(kw)) continue;

    const assertion = assertionByUnit.get(uid);
    const item: CoverageUnitItem = {
      id: uid,
      name: uname,
      code: u.code ? String(u.code) : null,
      unitType: utype,
      campusName,
      coverageStatus: String(u.coverage_status),
      assertionType: assertion?.assertionType ?? "pending",
      admissionYear: assertion?.admissionYear ?? "2028",
      evidenceNote: assertion?.note ?? null,
      sources,
    };
    if (utype === "graduate_school" || utype === "campus_graduate_office") {
      schoolPortals.push(item);
    } else {
      colleges.push(item);
    }
  }

  const portalUrl = inst.official_portal_url
    ? String(inst.official_portal_url)
    : undefined;
  let rootDomain: string | null = null;
  if (portalUrl) {
    const m = portalUrl.toLowerCase().match(/([a-z0-9-]+\.edu\.cn)/);
    rootDomain = m ? m[1] : null;
  }

  return {
    institution: {
      id: String(inst.id),
      canonicalName: String(inst.canonical_name),
      currentDisplayName: inst.current_display_name
        ? String(inst.current_display_name)
        : undefined,
      aliases: asArray<string>(inst.aliases_json),
      province: String(inst.province),
      city: String(inst.city),
      moe211: true,
      moe985: Boolean(inst.moe_985),
      needsMultiCampusCheck: Boolean(inst.needs_multi_campus_check),
      campusNotes,
      renameNote: inst.rename_note ? String(inst.rename_note) : undefined,
      coverageStatus: String(inst.coverage_status) as Institution["coverageStatus"],
      unitCount: (unitRows as Array<unknown>).length,
      candidateCollegeCount: candidateTotal,
      tuimianCount: totalTuimian,
      sourceCount: totalSources,
      verifiedSourceCount: enabledSources,
      auditStatus:
        candidateTotal >= 8
          ? "discovered"
          : candidateTotal >= 1
            ? "partial"
            : "manual_review",
      rootDomain,
      auditErrors: [],
      lastCheckedAt: inst.last_checked_at ? String(inst.last_checked_at) : null,
      officialPortalUrl: portalUrl,
    },
    tuimianColumns,
    schoolPortals,
    colleges,
    filteredCollegeCount: colleges.length,
  };
}

export async function queryDirectorySearchFromNeon(
  rawQuery: string,
  limit = 12,
): Promise<{ data: Array<Record<string, unknown>>; total: number } | null> {
  const sql = getNeonSql();
  if (!sql) return null;
  const tokens = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { data: [], total: 0 };

  // 先读取轻量的院系索引行做多词 AND + 别名匹配（总行数 ~3,000，Neon Serverless 毫秒级返回）
  const rows = (await sql`
    SELECT u.id AS unit_id,
           u.name AS unit_name,
           u.code AS unit_code,
           u.unit_type,
           c.name AS campus_name,
           i.id AS inst_id,
           i.canonical_name,
           i.current_display_name,
           i.aliases_json,
           i.province,
           i.city,
           i.moe_985,
           i.official_portal_url,
           MIN(s.url) AS primary_url,
           COUNT(s.id) AS source_count,
           BOOL_OR(COALESCE(s.enabled, FALSE)) AS any_enabled
    FROM academic_unit u
    JOIN campus c ON c.id = u.campus_id
    JOIN institution i ON i.id = c.institution_id
    LEFT JOIN official_source s ON s.academic_unit_id = u.id
    GROUP BY u.id, u.name, u.code, u.unit_type, c.name,
             i.id, i.canonical_name, i.current_display_name, i.aliases_json,
             i.province, i.city, i.moe_985, i.official_portal_url
  `) as Array<Record<string, unknown>>;

  const matched = rows
    .filter((r) => {
      const hay = [
        String(r.inst_id),
        String(r.canonical_name),
        r.current_display_name ? String(r.current_display_name) : "",
        ...asArray<string>(r.aliases_json),
        String(r.province),
        String(r.city),
        String(r.campus_name),
        String(r.unit_name),
        r.unit_code ? String(r.unit_code) : "",
      ]
        .join(" ")
        .toLowerCase();
      return tokens.every((t) => hay.includes(t));
    })
    .sort((a, b) => {
      const rank = (r: Record<string, unknown>) =>
        String(r.unit_name) === TUIMIAN_UNIT_NAME
          ? 0
          : CANDIDATE_UNIT_TYPES.has(String(r.unit_type))
            ? 1
            : 2;
      const dr = rank(a) - rank(b);
      if (dr !== 0) return dr;
      const di = String(a.inst_id).localeCompare(String(b.inst_id));
      if (di !== 0) return di;
      return String(a.unit_name).localeCompare(String(b.unit_name), "zh-CN");
    });

  return {
    total: matched.length,
    data: matched.slice(0, Math.min(30, Math.max(1, limit))).map((r) => ({
      unitId: String(r.unit_id),
      institutionId: String(r.inst_id),
      schoolName: r.current_display_name
        ? String(r.current_display_name)
        : String(r.canonical_name),
      moe985: Boolean(r.moe_985),
      province: String(r.province),
      city: String(r.city),
      campusName: String(r.campus_name),
      unitName: String(r.unit_name),
      unitType: String(r.unit_type),
      isTuimianColumn: String(r.unit_name) === TUIMIAN_UNIT_NAME,
      sourceCount: asNumber(r.source_count),
      url: r.primary_url
        ? String(r.primary_url)
        : r.official_portal_url
          ? String(r.official_portal_url)
          : null,
      enabled: Boolean(r.any_enabled),
    })),
  };
}

export async function queryShadowCandidatesFromNeon(
  rawQuery: string,
  limit = 30,
): Promise<{
  data: Array<Record<string, unknown>>;
  total: number;
  meta: { shadowOnly: true; notice: string };
} | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  const pat = `%${rawQuery.trim()}%`;
  const hasQ = rawQuery.trim().length > 0;
  const rows = hasQ
    ? await sql`
        SELECT t.id, t.reason_code, t.priority,
               v.title_raw, v.published_at_raw, v.retrieved_at, v.evidence_json,
               d.canonical_url,
               u.name AS unit_name, c.name AS campus_name,
               i.id AS inst_id, i.canonical_name, i.current_display_name, i.moe_985, i.city
        FROM review_task t
        JOIN document_version v ON v.id = t.document_version_id
        JOIN source_document d ON d.id = v.document_id
        JOIN official_source s ON s.id = d.source_id
        JOIN academic_unit u ON u.id = s.academic_unit_id
        JOIN campus c ON c.id = u.campus_id
        JOIN institution i ON i.id = c.institution_id
        WHERE t.status = 'pending'
          AND t.reason_code <> 'suspected_pii'
          AND (
            v.title_raw ILIKE ${pat}
            OR i.canonical_name ILIKE ${pat}
            OR i.id ILIKE ${pat}
            OR d.canonical_url ILIKE ${pat}
          )
        ORDER BY t.priority ASC, t.created_at DESC
        LIMIT ${Math.min(100, Math.max(1, limit))}
      `
    : await sql`
        SELECT t.id, t.reason_code, t.priority,
               v.title_raw, v.published_at_raw, v.retrieved_at, v.evidence_json,
               d.canonical_url,
               u.name AS unit_name, c.name AS campus_name,
               i.id AS inst_id, i.canonical_name, i.current_display_name, i.moe_985, i.city
        FROM review_task t
        JOIN document_version v ON v.id = t.document_version_id
        JOIN source_document d ON d.id = v.document_id
        JOIN official_source s ON s.id = d.source_id
        JOIN academic_unit u ON u.id = s.academic_unit_id
        JOIN campus c ON c.id = u.campus_id
        JOIN institution i ON i.id = c.institution_id
        WHERE t.status = 'pending'
          AND t.reason_code <> 'suspected_pii'
        ORDER BY t.priority ASC, t.created_at DESC
        LIMIT ${Math.min(100, Math.max(1, limit))}
      `;

  const items = (rows as Array<Record<string, unknown>>).map((r) => {
    const ev =
      r.evidence_json && typeof r.evidence_json === "object"
        ? (r.evidence_json as Record<string, unknown>)
        : {};
    const dateCands = Array.isArray(ev.date_candidates) ? ev.date_candidates : [];
    return {
      id: String(r.id),
      institutionId: String(r.inst_id),
      schoolName: r.current_display_name
        ? String(r.current_display_name)
        : String(r.canonical_name),
      moe985: Boolean(r.moe_985),
      campusName: String(r.campus_name),
      unitName: String(r.unit_name),
      city: String(r.city),
      title: String(r.title_raw),
      sourceUrl: String(r.canonical_url),
      publishedAtRaw: r.published_at_raw ? String(r.published_at_raw) : null,
      retrievedAt: r.retrieved_at ? String(r.retrieved_at) : null,
      reasonCode: String(r.reason_code),
      dateCandidates: dateCands.slice(0, 3),
      status: "pending_review",
    };
  });

  return {
    data: items,
    total: items.length,
    meta: {
      shadowOnly: true,
      notice:
        "以下为官网公开推免专栏试跑抓取的候选标题与原文链接，尚未完成人工核验，不触发提醒或作为已确认截止依据。",
    },
  };
}

export async function queryAdminSourcesFromNeon(params: {
  q?: string;
  institutionId?: string;
  enabled?: string;
  page?: number;
  pageSize?: number;
}): Promise<{
  data: Array<Record<string, unknown>>;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  enabledCount: number;
} | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 30));
  const requestedPage = Math.max(1, params.page ?? 1);
  const instFilter = params.institutionId?.trim() ?? "";
  const enabledFilter = params.enabled ?? "all";
  const kw = params.q?.trim().toLowerCase() ?? "";

  const rows = (await sql`
    SELECT s.id, s.academic_unit_id, s.url, s.source_kind, s.scope_note, s.check_policy, s.enabled,
           u.name AS unit_name, u.unit_type,
           c.name AS campus_name,
           i.id AS inst_id, i.canonical_name, i.current_display_name
    FROM official_source s
    JOIN academic_unit u ON u.id = s.academic_unit_id
    JOIN campus c ON c.id = u.campus_id
    JOIN institution i ON i.id = c.institution_id
    ORDER BY i.id, u.name, s.id
  `) as Array<Record<string, unknown>>;

  let enabledCount = 0;
  const filtered = rows.filter((r) => {
    const isEnabled = Boolean(r.enabled);
    if (isEnabled) enabledCount += 1;
    if (instFilter && String(r.inst_id) !== instFilter) return false;
    if (enabledFilter === "true" && !isEnabled) return false;
    if (enabledFilter === "false" && isEnabled) return false;
    if (kw) {
      const hay = [
        String(r.inst_id),
        String(r.canonical_name),
        r.current_display_name ? String(r.current_display_name) : "",
        String(r.unit_name),
        String(r.url),
        r.scope_note ? String(r.scope_note) : "",
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(requestedPage, totalPages);
  const slice = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  return {
    data: slice.map((r) => ({
      id: String(r.id),
      academicUnitId: String(r.academic_unit_id),
      institutionId: String(r.inst_id),
      schoolName: r.current_display_name
        ? String(r.current_display_name)
        : String(r.canonical_name),
      campusName: String(r.campus_name),
      unitName: String(r.unit_name),
      unitType: String(r.unit_type),
      url: String(r.url),
      sourceKind: String(r.source_kind),
      scopeNote: r.scope_note ? String(r.scope_note) : null,
      checkPolicy: String(r.check_policy),
      enabled: Boolean(r.enabled),
    })),
    total,
    page: safePage,
    pageSize,
    totalPages,
    enabledCount,
  };
}

export async function queryAdminReviewTasksFromNeon(): Promise<{
  data: Array<Record<string, unknown>>;
} | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  const rows = (await sql`
    SELECT t.id, t.task_kind, t.opportunity_id, t.reason_code, t.priority, t.status,
           v.title_raw, v.published_at_raw, v.evidence_json,
           d.canonical_url,
           u.name AS unit_name, c.name AS campus_name,
           i.id AS inst_id, i.canonical_name, i.current_display_name
    FROM review_task t
    LEFT JOIN document_version v ON v.id = t.document_version_id
    LEFT JOIN source_document d ON d.id = v.document_id
    LEFT JOIN official_source s ON s.id = d.source_id
    LEFT JOIN academic_unit u ON u.id = s.academic_unit_id
    LEFT JOIN campus c ON c.id = u.campus_id
    LEFT JOIN institution i ON i.id = c.institution_id
    ORDER BY t.priority ASC, t.created_at DESC
    LIMIT 200
  `) as Array<Record<string, unknown>>;

  return {
    data: rows.map((r) => {
      const ev =
        r.evidence_json && typeof r.evidence_json === "object"
          ? (r.evidence_json as Record<string, unknown>)
          : {};
      return {
        id: String(r.id),
        taskKind: String(r.task_kind),
        opportunityId: r.opportunity_id ? String(r.opportunity_id) : null,
        reasonCode: String(r.reason_code),
        priority: asNumber(r.priority),
        status: String(r.status),
        titleRaw: r.title_raw ? String(r.title_raw) : null,
        sourceUrl: r.canonical_url ? String(r.canonical_url) : null,
        publishedAtRaw: r.published_at_raw ? String(r.published_at_raw) : null,
        schoolName: r.current_display_name
          ? String(r.current_display_name)
          : r.canonical_name
            ? String(r.canonical_name)
            : null,
        institutionId: r.inst_id ? String(r.inst_id) : null,
        campusName: r.campus_name ? String(r.campus_name) : null,
        unitName: r.unit_name ? String(r.unit_name) : null,
        dateCandidates: Array.isArray(ev.date_candidates) ? ev.date_candidates : [],
      };
    }),
  };
}
