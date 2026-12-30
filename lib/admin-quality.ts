import { escapeCsvCell } from "./csv-export";
import { parseOfficialDateKey } from "./updates-date";

export type QualityRuleCode =
  | "glued_date"
  | "year_conflict"
  | "end_before_start"
  | "duplicate_announcement"
  | "missing_source"
  | "suspected_column_page"
  | "unknown_attribution"
  | "attachment_pending_verify"
  | "stale_verification"
  | "crawl_failed";

export type QualitySeverity = "p0" | "p1" | "p2";
export type QualityStatus = "open" | "resolved" | "ignored";

export type QualityIssueItem = {
  dedupeKey: string;
  entityType: "feed_update" | "program" | "channel" | "source";
  entityId: string;
  ruleCode: QualityRuleCode;
  severity: QualitySeverity;
  title: string;
  evidence: string;
  suggestion: string;
  assignee: string | null;
  status: QualityStatus;
  resolutionReason?: string | null;
  reopenedCount: number;
  detectedAt: string;
  lastSeenAt: string;
  resolvedAt?: string | null;
};

export const QUALITY_RULE_META: Record<
  QualityRuleCode,
  { label: string; severity: QualitySeverity }
> = {
  glued_date: { label: "粘连日期", severity: "p0" },
  year_conflict: { label: "年份冲突", severity: "p0" },
  end_before_start: { label: "结束早于开始", severity: "p0" },
  duplicate_announcement: { label: "重复公告", severity: "p1" },
  missing_source: { label: "来源缺失", severity: "p0" },
  suspected_column_page: { label: "疑似栏目页", severity: "p1" },
  unknown_attribution: { label: "归属不明", severity: "p2" },
  attachment_pending_verify: { label: "附件/受限待核验", severity: "p1" },
  stale_verification: { label: "长期未核验", severity: "p2" },
  crawl_failed: { label: "采集失败", severity: "p1" },
};

const GLUED_RE = /^\s*(\d{1,2})\s*(20\d{2})[.\-/年](\d{1,2})/;
const COLUMN_URL_RE = /\/(column|list|category)\/|\/index\.(htm|html|jsp|php|aspx)?(\?.*)?$/i;

function daysBetween(olderIso: string, nowIso: string): number {
  const a = Date.parse(olderIso);
  const b = Date.parse(nowIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.floor((b - a) / 86_400_000);
}

export type QualityScanInput = {
  nowIso: string;
  updates: Array<{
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
  }>;
  programs: Array<{
    id: string;
    institutionId: string;
    title: string;
    admissionYear?: string | null;
    publishedAt?: string | null;
    applyStartDate?: string | null;
    applyEndDate?: string | null;
    announcementUrl?: string | null;
    officialUrl?: string | null;
    verifiedAt?: string | null;
    contentVerification?: string | null;
    sourceNote?: string | null;
  }>;
  channels: Array<{
    id: string;
    institutionId: string;
    label: string;
    value: string;
    sourceUrl?: string | null;
    verifiedAt?: string | null;
    availability?: string | null;
  }>;
  failedSources?: Array<{
    sourceId: string;
    institutionId: string;
    url: string;
    errorCode?: string | null;
  }>;
};

/**
 * 纯规则检测引擎（绝不自动改写招生要求；将访问受限/验证码与死链明确区分）。
 */
export function detectAllQualityIssues(input: QualityScanInput): QualityIssueItem[] {
  const out: QualityIssueItem[] = [];
  const push = (
    entityType: QualityIssueItem["entityType"],
    entityId: string,
    ruleCode: QualityRuleCode,
    title: string,
    evidence: string,
    suggestion: string,
  ) => {
    out.push({
      dedupeKey: `${entityType}:${entityId}:${ruleCode}`,
      entityType,
      entityId,
      ruleCode,
      severity: QUALITY_RULE_META[ruleCode].severity,
      title,
      evidence,
      suggestion,
      assignee: null,
      status: "open",
      resolutionReason: null,
      reopenedCount: 0,
      detectedAt: input.nowIso,
      lastSeenAt: input.nowIso,
      resolvedAt: null,
    });
  };

  // 1) 官网公告规则：粘连日期、重复公告、归属不明、年份冲突
  const seenKey = new Map<string, string>();
  for (const u of input.updates) {
    if (u.isHidden) continue;
    const effTitle = (u.correctedTitle ?? u.title).trim();
    if (!u.correctedTitle && GLUED_RE.test(u.title)) {
      push(
        "feed_update",
        u.id,
        "glued_date",
        `${u.institutionId} ${effTitle.slice(0, 60)}`,
        `原标题前缀疑似粘连日期：${u.title.slice(0, 40)}`,
        "在「官网公告管理」核对原文后校正标题与官方发布日期。",
      );
    }
    const pubDate =
      parseOfficialDateKey(u.correctedPublishedDate ?? null) ??
      parseOfficialDateKey(u.publishedDate ?? null) ??
      parseOfficialDateKey(u.publishedAtRaw ?? null);
    if (pubDate) {
      const m = effTitle.match(/(20\d{2})\s*年/);
      if (m) {
        const ty = Number(m[1]);
        const py = Number(pubDate.slice(0, 4));
        if (ty < py - 1 || ty > py + 2) {
          push(
            "feed_update",
            u.id,
            "year_conflict",
            `${u.institutionId} ${effTitle.slice(0, 60)}`,
            `发布日期年份 ${py} 与标题年份 ${ty} 跨度异常`,
            "人工核对正文年度与发布日期是否一致。",
          );
        }
      }
    }
    const dupSig = `${u.institutionId}|${effTitle.replace(/\s+/g, "")}`;
    if (seenKey.has(dupSig)) {
      push(
        "feed_update",
        u.id,
        "duplicate_announcement",
        `${u.institutionId} ${effTitle.slice(0, 60)}`,
        `与公告 ${seenKey.get(dupSig)} 同校标题完全重复`,
        "核对是否为不同 URL 转载；重复者建议软隐藏保留主记录。",
      );
    } else {
      seenKey.set(dupSig, u.id);
    }
    if (!u.attributionLevel || u.attributionLevel === "unknown") {
      push(
        "feed_update",
        u.id,
        "unknown_attribution",
        `${u.institutionId} ${effTitle.slice(0, 60)}`,
        "尚未确认校级 / 学院 / 研究所归属",
        "确认后在公告管理标注归属（未知不得强行归为校级）。",
      );
    }
  }

  // 2) 结构化项目规则：结束早于开始、来源缺失、疑似栏目页、附件待核验、年份冲突、长期未核验
  for (const p of input.programs) {
    if (p.applyStartDate && p.applyEndDate && p.applyEndDate < p.applyStartDate) {
      push(
        "program",
        p.id,
        "end_before_start",
        p.title.slice(0, 80),
        `截止日 ${p.applyEndDate} 早于开始日 ${p.applyStartDate}`,
        "打开原文重新核对起止时间，绝不猜测日期。",
      );
    }
    const annUrl = (p.announcementUrl ?? "").trim();
    if (!annUrl) {
      push(
        "program",
        p.id,
        "missing_source",
        p.title.slice(0, 80),
        "缺少 announcementUrl 官方公告原文直链",
        "补充具体通知正文页链接，保留官网首页仅作兜底。",
      );
    } else if (COLUMN_URL_RE.test(annUrl)) {
      push(
        "program",
        p.id,
        "suspected_column_page",
        p.title.slice(0, 80),
        `原文链接疑似栏目列表页：${annUrl}`,
        "确认是否存在单篇通知原文直链并替换。",
      );
    }
    if (p.contentVerification === "link_readable") {
      const restricted = /验证码|captcha|扫描|图片/i.test(p.sourceNote ?? "");
      push(
        "program",
        p.id,
        "attachment_pending_verify",
        p.title.slice(0, 80),
        restricted
          ? `受限/需人工查看（不绕过验证码）：${p.sourceNote ?? "附件待核"}`
          : "当前仅确认 URL 可读，正文尚未人工逐项核验",
        restricted
          ? "人工在浏览器中核对并更新结论；禁止使用脚本绕过验证码。"
          : "阅读附件 PDF 或正文后更新核验结论为 verified_content。",
      );
    }
    if (p.publishedAt && p.admissionYear && /^\d{4}$/.test(p.admissionYear)) {
      const py = Number(p.publishedAt.slice(0, 4));
      const ay = Number(p.admissionYear);
      if (ay < py || ay > py + 2) {
        push(
          "program",
          p.id,
          "year_conflict",
          p.title.slice(0, 80),
          `原文发布年 ${py} 与入学年 ${ay} 不匹配`,
          "核对活动年份、入学年份与毕业届别字段。",
        );
      }
    }
    if (p.verifiedAt && daysBetween(p.verifiedAt, input.nowIso) > 90) {
      push(
        "program",
        p.id,
        "stale_verification",
        p.title.slice(0, 80),
        `上次核验日期 ${p.verifiedAt}，已超过 90 天`,
        "复查官方原文是否延期、变更或下线。",
      );
    }
  }

  // 3) 官方渠道规则：来源缺失、长期未核验
  for (const c of input.channels) {
    if (!c.sourceUrl) {
      push(
        "channel",
        c.id,
        "missing_source",
        `${c.institutionId} ${c.label}`,
        "官方渠道缺少可追溯 sourceUrl 引用依据",
        "补充官网引用页面 URL。",
      );
    }
    if (c.verifiedAt && daysBetween(c.verifiedAt, input.nowIso) > 90) {
      push(
        "channel",
        c.id,
        "stale_verification",
        `${c.institutionId} ${c.label}`,
        `渠道核验于 ${c.verifiedAt}，已超过 90 天`,
        "复查链接有效性或公众号名称。",
      );
    }
  }

  // 4) 采集源失败（访问受限与死链明确区分）
  for (const s of input.failedSources ?? []) {
    const isRestricted = /403|412|waf|captcha|restricted/i.test(s.errorCode ?? "");
    push(
      "source",
      s.sourceId,
      isRestricted ? "attachment_pending_verify" : "crawl_failed",
      `${s.institutionId} ${s.url}`,
      isRestricted
        ? `访问受限（${s.errorCode}），不等于链接失效，不绕过防护`
        : `自动采集异常：${s.errorCode ?? "unknown_error"}`,
      isRestricted
        ? "保持跳过自动采集，必要时由运营人工访问核对。"
        : "检查目标页面结构是否变更或域名是否迁移。",
    );
  }

  return out;
}

/**
 * 幂等对账：
 * - 已存在且仍命中：不重复创建，仅刷新 lastSeenAt/evidence（ignored 保持 ignored）。
 * - 原 open 但本次不再命中：自动关闭为 resolved。
 * - 原 resolved 但本次再次命中：自动重新打开（status='open', reopenedCount + 1）。
 */
export function reconcileQualityIssues(
  existing: QualityIssueItem[],
  detected: QualityIssueItem[],
  nowIso: string,
): {
  merged: QualityIssueItem[];
  createdCount: number;
  resolvedCount: number;
  reopenedCount: number;
} {
  const existingMap = new Map(existing.map((i) => [i.dedupeKey, i]));
  const detectedMap = new Map(detected.map((i) => [i.dedupeKey, i]));
  const merged: QualityIssueItem[] = [];
  let createdCount = 0;
  let resolvedCount = 0;
  let reopenedCount = 0;

  for (const d of detectedMap.values()) {
    const prev = existingMap.get(d.dedupeKey);
    if (!prev) {
      merged.push(d);
      createdCount += 1;
    } else if (prev.status === "resolved") {
      merged.push({
        ...prev,
        evidence: d.evidence,
        suggestion: d.suggestion,
        status: "open",
        resolvedAt: null,
        lastSeenAt: nowIso,
        reopenedCount: prev.reopenedCount + 1,
      });
      reopenedCount += 1;
    } else {
      merged.push({
        ...prev,
        evidence: d.evidence,
        suggestion: d.suggestion,
        lastSeenAt: nowIso,
      });
    }
  }

  for (const prev of existingMap.values()) {
    if (detectedMap.has(prev.dedupeKey)) continue;
    if (prev.status === "open") {
      merged.push({
        ...prev,
        status: "resolved",
        resolvedAt: nowIso,
        resolutionReason: prev.resolutionReason || "巡检复查已不再触发异常",
      });
      resolvedCount += 1;
    } else {
      merged.push(prev);
    }
  }

  return { merged, createdCount, resolvedCount, reopenedCount };
}

/**
 * 导出质量异常 CSV（UTF-8 BOM + 公式注入防护，与表格筛选集合严格 1:1）。
 */
export function buildQualityExportCsv(items: QualityIssueItem[]): string {
  const header = [
    "异常ID",
    "对象类型",
    "对象ID",
    "规则代码",
    "规则名称",
    "优先级",
    "状态",
    "标题",
    "触发依据",
    "处理建议",
    "责任人",
    "重开次数",
    "最近检测时间",
  ];
  const lines = [header.map(escapeCsvCell).join(",")];
  for (const it of items) {
    lines.push(
      [
        it.dedupeKey,
        it.entityType,
        it.entityId,
        it.ruleCode,
        QUALITY_RULE_META[it.ruleCode]?.label ?? it.ruleCode,
        it.severity.toUpperCase(),
        it.status,
        it.title,
        it.evidence,
        it.suggestion,
        it.assignee ?? "",
        String(it.reopenedCount),
        it.lastSeenAt,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}`;
}
