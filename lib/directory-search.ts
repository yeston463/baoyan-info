/**
 * 共享搜索归一化、最长校名/别名匹配与相关性排序引擎。
 * 同时供首页静态索引检索（CoverageWorkspace）与 Neon 实时检索（lib/neon-queries）复用。
 */

export type SearchableSchool = {
  id: string;
  canonicalName: string;
  currentDisplayName?: string;
  aliases?: string[];
};

export type SearchableDirectoryRow = {
  unitId: string;
  institutionId: string;
  schoolName: string;
  aliases?: string[];
  moe211?: boolean;
  moe985: boolean;
  doubleFirstClass?: boolean;
  added2025?: boolean;
  needsMultiCampusCheck?: boolean;
  tuimianReceiverOnly?: boolean;
  isSearchIndexOnly?: boolean;
  province: string;
  city: string;
  campusName: string;
  unitName: string;
  unitType: string;
  unitCode?: string;
  isTuimianColumn: boolean;
  isRootOnly?: boolean;
  url: string | null;
};

export const CAS_TOKEN_ALIASES: Record<string, string[]> = {
  计算所: ["计算技术研究所"],
  信工所: ["信息工程研究所"],
  空天院: ["空天信息创新研究院"],
  数学院: ["数学与系统科学研究院"],
  心理所: ["心理研究所"],
  地理所: ["地理", "研究所"],
  地质地球所: ["地质与地球物理研究所"],
  生态中心: ["生态环境研究中心"],
  半导体所: ["半导体研究所"],
  自动化所: ["自动化研究所"],
  微电子所: ["微电子研究所"],
  软件所: ["软件研究所"],
  物理所: ["物理研究所"],
  理论物理所: ["理论物理研究所"],
  高能所: ["高能物理研究所"],
  力学所: ["力学研究所"],
  化学所: ["化学研究所"],
  理化所: ["理化技术研究所"],
  过程所: ["过程工程研究所"],
  纳米中心: ["国家纳米科学中心"],
  纳米能源所: ["纳米能源与系统研究所"],
  水保中心: ["水土保持与生态环境研究中心"],
  青藏所: ["青藏高原研究所"],
  大气所: ["大气物理研究所"],
  植物所: ["植物研究所"],
  动物所: ["动物研究所"],
  微生物所: ["微生物研究所"],
  遗传所: ["遗传与发育生物学研究所"],
  基因组所: ["北京基因组研究所"],
  生物物理所: ["生物物理研究所"],
  化物所: ["大连化学物理研究所"],
  金属所: ["金属研究所"],
  上海光机所: ["上海光学精密机械研究所"],
  光机所: ["光学精密机械研究所"],
  微系统所: ["上海微系统与信息技术研究所"],
  有机所: ["上海有机化学研究所"],
  药物所: ["上海药物研究所"],
  宁波材料所: ["宁波材料技术与工程研究所"],
  沈阳自动化所: ["沈阳自动化研究所"],
  长光所: ["长春光学精密机械与物理研究所"],
  应化所: ["长春应用化学研究所"],
  近物所: ["近代物理研究所"],
  兰化所: ["兰州化学物理研究所"],
  西光所: ["西安光学精密机械研究所"],
  声学所: ["声学研究所"],
  电工所: ["电工研究所"],
  工程热物理所: ["工程热物理研究所"],
};

const ASCII_ONLY_RE = /^[a-z0-9]+$/;

/**
 * 统一全半角（NFKC）、转小写、合并多空白。
 */
export function normalizeSearchText(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

type TermEntry = {
  term: string;
  instIds: string[];
  asciiOnly: boolean;
};

export type AmbiguousMatch = {
  term: string;
  instIds: string[];
};

export type ResolvedAmbiguousMatch = {
  term: string;
  candidates: Array<{ id: string; name: string }>;
};

export function resolveAmbiguousMatches(
  parsed: ParsedDirectoryQuery,
  schools: SearchableSchool[],
): ResolvedAmbiguousMatch[] {
  if (parsed.ambiguousMatches.length === 0) return [];
  const byId = new Map(
    schools.map((s) => [s.id, s.currentDisplayName || s.canonicalName]),
  );
  return parsed.ambiguousMatches.map((amb) => ({
    term: amb.term,
    candidates: amb.instIds.map((id) => ({ id, name: byId.get(id) ?? id })),
  }));
}

/**
 * 统一跨页匹配函数（供院校库、招生项目库、官网动态与申请工作台共用）：
 * - 已识别出校名/简称/英文缩写时，按 institutionId 精准匹配，并要求剩余关键词全部命中；
 * - 未识别出校名时，退回全文 AND 匹配已归一化且展开中科院简称的关键词。
 */
export function matchesParsedDirectoryQuery(
  parsed: ParsedDirectoryQuery,
  item: { institutionId: string; haystack: string },
): boolean {
  if (!parsed.normalized) return true;
  const hay = normalizeSearchText(item.haystack);
  if (parsed.matchedSchoolIds.length > 0) {
    if (!parsed.matchedSchoolIds.includes(item.institutionId)) return false;
    if (parsed.remainderTokens.length === 0) return true;
    return parsed.remainderTokens.every((tok) => hay.includes(tok));
  }
  return parsed.fallbackTokens.every((tok) => hay.includes(tok));
}

export type ParsedDirectoryQuery = {
  raw: string;
  normalized: string;
  /** 从连写或空格查询中识别出的目标高校编号列表（含歧义候选） */
  matchedSchoolIds: string[];
  /** 命中的校名/别名词条 */
  matchedSchoolTerms: string[];
  /** 若某个别名对应多所高校（如 南大 / 东大 / 西大 / TJU），记录候选用于提示消歧 */
  ambiguousMatches: AmbiguousMatch[];
  /** 剥离校名后剩余的院系/专业/关键词（已展开中科院简称） */
  remainderTokens: string[];
  /** 原始空格分词（展开中科院简称），用于无校名命中时的兜底检索 */
  fallbackTokens: string[];
};

const schoolIndexCache = new WeakMap<SearchableSchool[], TermEntry[]>();

function buildTermEntries(schools: SearchableSchool[]): TermEntry[] {
  const cached = schoolIndexCache.get(schools);
  if (cached) return cached;

  const map = new Map<string, Set<string>>();
  const add = (rawTerm: string | undefined, id: string) => {
    if (!rawTerm) return;
    const norm = normalizeSearchText(rawTerm);
    if (!norm) return;
    // 移除括号说明如 "海军军医大学（原第二军医大学）" 中的双段名
    const candidates = [norm];
    const parenSplit = norm.match(/^([^(]+)\((?:原)?([^)]+)\)$/);
    if (parenSplit) {
      candidates.push(parenSplit[1].trim(), parenSplit[2].trim());
    }
    for (const c of candidates) {
      if (c.length < 2) continue;
      const set = map.get(c) ?? new Set<string>();
      set.add(id);
      map.set(c, set);
    }
  };

  for (const sc of schools) {
    add(sc.canonicalName, sc.id);
    add(sc.currentDisplayName, sc.id);
    for (const a of sc.aliases ?? []) {
      add(a, sc.id);
    }
  }

  // 按长度降序排列以实现最长优先匹配（避免“北京”或“华中”先吃掉更长校名）
  const entries: TermEntry[] = Array.from(map.entries())
    .map(([term, idSet]) => ({
      term,
      instIds: Array.from(idSet).sort(),
      asciiOnly: ASCII_ONLY_RE.test(term),
    }))
    .sort((a, b) => b.term.length - a.term.length || a.term.localeCompare(b.term));

  schoolIndexCache.set(schools, entries);
  return entries;
}

function expandTokenAliases(token: string): string[] {
  const direct = CAS_TOKEN_ALIASES[token];
  if (direct) return direct.map(normalizeSearchText);

  // 支持连写中带中科院简称，如 "中科院地理所" 剥离后的 "地理所" 或 "清华计算机"
  const sortedCas = Object.keys(CAS_TOKEN_ALIASES).sort((a, b) => b.length - a.length);
  for (const key of sortedCas) {
    const normKey = normalizeSearchText(key);
    if (token === normKey) {
      return CAS_TOKEN_ALIASES[key].map(normalizeSearchText);
    }
  }
  return [token];
}

function expandInlineCas(fragment: string): string[] {
  const clean = normalizeSearchText(fragment);
  if (!clean) return [];
  const exact = CAS_TOKEN_ALIASES[clean];
  if (exact) return exact.map(normalizeSearchText);

  const sortedKeys = Object.keys(CAS_TOKEN_ALIASES).sort((a, b) => b.length - a.length);
  for (const key of sortedKeys) {
    const nk = normalizeSearchText(key);
    const idx = clean.indexOf(nk);
    if (idx !== -1) {
      const before = clean.slice(0, idx).trim();
      const after = clean.slice(idx + nk.length).trim();
      const out: string[] = [];
      if (before) out.push(...before.split(/\s+/));
      out.push(...CAS_TOKEN_ALIASES[key].map(normalizeSearchText));
      if (after) out.push(...after.split(/\s+/));
      return out.filter(Boolean);
    }
  }
  return clean.split(/\s+/).filter(Boolean);
}

function isAsciiBoundaryMatch(text: string, idx: number, len: number): boolean {
  const prev = idx > 0 ? text[idx - 1] : "";
  const next = idx + len < text.length ? text[idx + len] : "";
  const isAsciiAlnum = (ch: string) => /[a-z0-9]/.test(ch);
  if (prev && isAsciiAlnum(prev)) return false;
  if (next && isAsciiAlnum(next)) return false;
  return true;
}

/**
 * 最长匹配拆分学校词与院系词（支持“浙大计算机”“浙大 计算机”“计算机 浙大”“ZJU 计算机”“国科大计算所”）。
 * 若匹配到存在歧义的简称（如“南大”“西大”“TJU”），保留全部候选学校并记录在 ambiguousMatches。
 */
export function parseDirectoryQuery(
  rawQuery: string,
  schools: SearchableSchool[],
): ParsedDirectoryQuery {
  const normalized = normalizeSearchText(rawQuery);
  if (!normalized) {
    return {
      raw: rawQuery,
      normalized: "",
      matchedSchoolIds: [],
      matchedSchoolTerms: [],
      ambiguousMatches: [],
      remainderTokens: [],
      fallbackTokens: [],
    };
  }

  const rawParts = normalized.split(" ").filter(Boolean);
  const fallbackTokens = rawParts.flatMap(expandTokenAliases);
  const entries = buildTermEntries(schools);

  const matchedIds = new Set<string>();
  const matchedTerms: string[] = [];
  const ambiguousMatches: AmbiguousMatch[] = [];
  const remainderTokens: string[] = [];

  for (const part of rawParts) {
    // 1. 三位数字编号直接匹配学校
    if (/^\d{3}$/.test(part) && schools.some((s) => s.id === part)) {
      matchedIds.add(part);
      matchedTerms.push(part);
      continue;
    }

    // 2. 尝试整段或内部最长匹配校名/别名
    let best: { entry: TermEntry; idx: number } | null = null;
    for (const entry of entries) {
      if (part === entry.term) {
        best = { entry, idx: 0 };
        break;
      }
      // 防止纯短词（如 "计算所" 被误当成校名，entries 里仅含学校名/别名）
      // 对纯英文/数字缩写要求词边界，防止 pku 命中 backupku
      const idx = part.indexOf(entry.term);
      if (idx === -1) continue;
      if (entry.asciiOnly && !isAsciiBoundaryMatch(part, idx, entry.term.length)) {
        continue;
      }
      // 优先更长的校名；等长时优先更靠前的匹配
      if (
        !best ||
        entry.term.length > best.entry.term.length ||
        (entry.term.length === best.entry.term.length && idx < best.idx)
      ) {
        best = { entry, idx };
      }
    }

    // 避免两个独立校名误合并：仅在单段已命中校名且还未切出过多校名时拆分
    if (best) {
      const { entry, idx } = best;
      const before = part.slice(0, idx).trim();
      const after = part.slice(idx + entry.term.length).trim();

      // 特殊保护：如果输入是某个精确的中科院所简称（如 "地理所"），不误拆校名
      if (CAS_TOKEN_ALIASES[part]) {
        remainderTokens.push(...expandTokenAliases(part));
        continue;
      }

      for (const id of entry.instIds) matchedIds.add(id);
      if (!matchedTerms.includes(entry.term)) matchedTerms.push(entry.term);
      if (entry.instIds.length > 1 && !ambiguousMatches.some((a) => a.term === entry.term)) {
        ambiguousMatches.push({ term: entry.term, instIds: entry.instIds });
      }
      if (before) remainderTokens.push(...expandInlineCas(before));
      if (after) remainderTokens.push(...expandInlineCas(after));
    } else {
      remainderTokens.push(...expandInlineCas(part));
    }
  }

  return {
    raw: rawQuery,
    normalized,
    matchedSchoolIds: Array.from(matchedIds),
    matchedSchoolTerms: matchedTerms,
    ambiguousMatches,
    remainderTokens: Array.from(new Set(remainderTokens.filter(Boolean))),
    fallbackTokens: Array.from(new Set(fallbackTokens.filter(Boolean))),
  };
}

function buildRowHaystack(row: SearchableDirectoryRow): string {
  return normalizeSearchText(
    [
      row.institutionId,
      row.schoolName,
      ...(row.aliases ?? []),
      row.province,
      row.city,
      row.campusName,
      row.unitName,
      row.unitCode ?? "",
    ].join(" "),
  );
}

const TUIMIAN_QUERY_RE = /推免|推荐免试|夏令营|预推免|直博|专栏/;

function scoreRowMatch(
  row: SearchableDirectoryRow,
  parsed: ParsedDirectoryQuery,
): number {
  let score = 0;
  const normUnit = normalizeSearchText(row.unitName);
  const queryWantsTuimian = TUIMIAN_QUERY_RE.test(parsed.normalized);

  if (parsed.matchedSchoolIds.includes(row.institutionId)) {
    score += 1000;
  }

  if (parsed.remainderTokens.length > 0) {
    let unitMatchCount = 0;
    let unitPrefixBoost = 0;
    for (const tok of parsed.remainderTokens) {
      if (normUnit.startsWith(tok)) {
        unitMatchCount += 1;
        unitPrefixBoost += 250;
      } else if (normUnit.includes(tok)) {
        unitMatchCount += 1;
        unitPrefixBoost += 120;
      }
    }
    score += unitMatchCount * 300 + unitPrefixBoost;
  }

  // 直接学院/系/研究所入口优先于仅校级根域名入口
  if (!row.isRootOnly) score += 200;

  // 若用户在搜推免/夏令营，专栏加权；否则精确匹配具体学院优先于泛化的“推免专栏”
  if (row.isTuimianColumn) {
    score += queryWantsTuimian ? 400 : 80;
  } else {
    score += 150;
  }

  // 中科院研究所加权
  if (row.institutionId === "113" && row.unitType === "institute") {
    score += 100;
  }

  // 更简洁精确的院系名（如“计算机科学与技术学院”“计算机科学与技术系”“计算技术研究所”）排在长子研究所前
  score -= Math.min(row.unitName.length, 60);
  return score;
}

export function matchAndRankDirectoryRows<T extends SearchableDirectoryRow>(
  rows: T[],
  parsed: ParsedDirectoryQuery,
  options?: {
    onlyTuimian?: boolean;
    onlyDirectLinks?: boolean;
    subjectMatch?: (row: T) => boolean;
    province?: string;
  },
): T[] {
  const schoolIdSet =
    parsed.matchedSchoolIds.length > 0 ? new Set(parsed.matchedSchoolIds) : null;
  const provFilter =
    options?.province && options.province !== "全部"
      ? normalizeSearchText(options.province)
      : "";

  const matched = rows.filter((row) => {
    if (options?.onlyTuimian && !row.isTuimianColumn) return false;
    if (options?.onlyDirectLinks && row.isRootOnly) return false;
    if (options?.subjectMatch && !options.subjectMatch(row)) return false;
    if (provFilter && !normalizeSearchText(row.province).includes(provFilter)) return false;

    if (!parsed.normalized) return true;

    const hay = buildRowHaystack(row);

    // 路径 A：已识别出目标高校（如“浙大计算机”-> school=062, remainder=["计算机"]）
    if (schoolIdSet && schoolIdSet.has(row.institutionId)) {
      if (parsed.remainderTokens.length === 0) return true;
      return parsed.remainderTokens.every((tok) => hay.includes(tok));
    }

    // 路径 B：普通关键词兜底（无校名命中，或全文均含所有原始词）
    if (!schoolIdSet && parsed.fallbackTokens.length > 0) {
      return parsed.fallbackTokens.every((tok) => hay.includes(tok));
    }

    return false;
  });

  matched.sort((a, b) => {
    const scoreDiff = scoreRowMatch(b, parsed) - scoreRowMatch(a, parsed);
    if (scoreDiff !== 0) return scoreDiff;
    const idDiff = a.institutionId.localeCompare(b.institutionId);
    if (idDiff !== 0) return idDiff;
    return a.unitName.localeCompare(b.unitName, "zh-CN");
  });

  return matched;
}
