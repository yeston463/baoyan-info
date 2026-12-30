"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  type ChangeEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { generateApplicationsCsv } from "@/lib/csv-export";
import {
  matchesParsedDirectoryQuery,
  parseDirectoryQuery,
  resolveAmbiguousMatches,
  type SearchableSchool,
} from "@/lib/directory-search";
import { toBeijingDateKey } from "@/lib/domain";
import { buildScopedUpdatesHref, classifyFollowScope } from "@/lib/follow-scope";
import {
  type FollowTierTag,
  type FollowedCollegeItem,
  readStoredSyncBase,
  readStoredSyncCode,
  readStoredSyncVersion,
  readStoredViewMode,
  useFollowedColleges,
  writeStoredSyncBase,
  writeStoredSyncCode,
  writeStoredSyncVersion,
  writeStoredViewMode,
} from "@/lib/followed-store";
import { generateIcsCalendar } from "@/lib/ics-export";
import { readMentorContactsRaw } from "@/lib/mentor-contacts-store";
import { REQUIREMENT_LEVEL_META } from "@/lib/program-materials";
import {
  analyzeThreeWaySync,
  applyThreeWaySyncMerge,
  detectCatalogDiffDetails,
  getUnresolvedSyncConflicts,
  type ProgramCatalogSnapshot,
  type SyncDeleteDecision,
  type SyncMergeDecision,
} from "@/lib/sync-merge";
import { useUserStore } from "@/lib/user-store";
import {
  ALLOWED_APP_STATUSES,
  type AppStatus,
  MATERIAL_KEYS,
  MATERIAL_LABELS,
  normalizeSyncCode,
  SYNC_CODE_REGEX,
} from "@/lib/validation";
import {
  computeWorkbenchCounts,
  detectInterviewConflicts,
  diffDaysBeijing,
  getEffectiveMaterials,
  isIntentStatus,
  MATERIAL_TEMPLATES,
} from "@/lib/workbench";
import { SchoolEmblem } from "./SchoolEmblem";
import { SearchDisambigHint } from "./SearchDisambigHint";
import { CalendarPanel } from "./workbench/CalendarPanel";
import { CompareModal } from "./workbench/CompareModal";
import { CustomAppModal } from "./workbench/CustomAppModal";
import { KanbanPanel } from "./workbench/KanbanPanel";
import { MentorContactsSection } from "./workbench/MentorContactsSection";
import { OverviewPanel } from "./workbench/OverviewPanel";
import { SharedMaterialsDrawer } from "./workbench/SharedMaterialsDrawer";
import { TablePanel } from "./workbench/TablePanel";

type WorkbenchView = "overview" | "table" | "kanban" | "calendar" | "cards";
const VALID_VIEWS: WorkbenchView[] = [
  "overview",
  "table",
  "kanban",
  "calendar",
  "cards",
];

const VIEW_TABS: Array<{ key: WorkbenchView; label: string }> = [
  { key: "overview", label: "总览" },
  { key: "table", label: "表格" },
  { key: "kanban", label: "看板" },
  { key: "calendar", label: "月历" },
  { key: "cards", label: "卡片详情" },
];

const TIER_TAGS: Array<{ value: FollowTierTag; label: string }> = [
  { value: "", label: "未分级" },
  { value: "冲刺", label: "冲刺" },
  { value: "稳妥", label: "稳妥" },
  { value: "保底", label: "保底" },
];

const BATCH_QUICK_OPTIONS = ["", "夏令营", "预推免", "九推", "直博", "补录", "导师联系"];

const UNIT_TYPE_LABELS_UNUSED_CHECK = true;
void UNIT_TYPE_LABELS_UNUSED_CHECK;

type SyncConflictState = {
  remoteVersion: number;
  remoteUpdatedAt: string;
  remoteItems: FollowedCollegeItem[];
  message: string;
};

function daysSinceDateKey(dateKey: string | null, todayKey: string): number | null {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const a = Date.parse(`${dateKey}T00:00:00+08:00`);
  const b = Date.parse(`${todayKey}T00:00:00+08:00`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

function downloadBlob(content: string, mime: string, filename: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function SavedCollegesWorkspace({
  catalogSnapshots,
  searchSchools = [],
}: {
  catalogSnapshots?: Record<string, ProgramCatalogSnapshot>;
  searchSchools?: SearchableSchool[];
}) {
  const searchParams = useSearchParams();
  const focusParam = searchParams.get("focus") ?? "";
  const {
    items,
    addApplication,
    startApplication,
    duplicateAsBatch,
    toggleCheckedToday,
    updateNote,
    updateTierTag,
    updateTracker,
    batchUpdateStatus,
    toggleMaterial,
    toggleMaterialSkipped,
    enableGeneralTemplate,
    toggleCustomMaterialApplicable,
    toggleCustomMaterialSkipped,
    applyCatalogFieldUpdates,
    addCustomMaterial,
    toggleCustomMaterial,
    removeCustomMaterial,
    applyMaterialTemplate,
    replaceItems,
    importItems,
    removeFollow,
    removeMany,
    clearAll,
  } = useFollowedColleges();
  const { notify } = useUserStore();

  // URL ?view=calendar 优先级高于 localStorage 视图记忆（/calendar 重定向过来直达日历）
  const urlViewParam = searchParams.get("view") ?? "";
  const storedViewRaw = useSyncExternalStore(
    () => () => undefined,
    () => readStoredViewMode(),
    () => "overview",
  );
  const [viewOverride, setViewOverride] = useState<WorkbenchView | null>(null);
  const viewMode: WorkbenchView =
    viewOverride ??
    (VALID_VIEWS.includes(urlViewParam as WorkbenchView)
      ? (urlViewParam as WorkbenchView)
      : VALID_VIEWS.includes(storedViewRaw as WorkbenchView)
        ? (storedViewRaw as WorkbenchView)
        : "overview");
  const setViewMode = (next: WorkbenchView) => {
    setViewOverride(next);
    writeStoredViewMode(next);
  };
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [syncPanelOpen, setSyncPanelOpen] = useState(false);
  const [includeMentorsInBackup, setIncludeMentorsInBackup] = useState(false);

  // 免注册跨端同步码与版本号状态
  const storedCode = useSyncExternalStore(
    () => () => undefined,
    () => readStoredSyncCode(),
    () => "",
  );
  const storedVersion = useSyncExternalStore(
    () => () => undefined,
    () => readStoredSyncVersion(),
    () => null,
  );
  const [localSyncOverride, setLocalSyncOverride] = useState<string | null>(null);
  const [localVersionOverride, setLocalVersionOverride] = useState<number | null | undefined>(
    undefined,
  );
  const syncCode = localSyncOverride !== null ? localSyncOverride : storedCode;
  const syncVersion =
    localVersionOverride !== undefined ? localVersionOverride : storedVersion;

  const setSyncCode = (next: string) => {
    setLocalSyncOverride(next);
    writeStoredSyncCode(next);
  };
  const setSyncVersion = (next: number | null) => {
    setLocalVersionOverride(next);
    writeStoredSyncVersion(next);
  };

  const [syncInput, setSyncInput] = useState("");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncUpdatedAt, setSyncUpdatedAt] = useState<string | null>(null);
  const [syncConflict, setSyncConflict] = useState<SyncConflictState | null>(null);
  const [syncDecisions, setSyncDecisions] = useState<Record<string, SyncMergeDecision>>({});
  const [syncDeleteDecisions, setSyncDeleteDecisions] = useState<
    Record<string, SyncDeleteDecision>
  >({});
  const [catalogDiffChecks, setCatalogDiffChecks] = useState<
    Record<string, Record<string, boolean>>
  >({});
  const [confirmDeleteCloud, setConfirmDeleteCloud] = useState(false);

  // 筛选、多选、弹窗状态
  const [filterMode, setFilterMode] = useState<"all" | "unchecked" | "stale" | "urgent">(
    "all",
  );
  const [tierFilter, setTierFilter] = useState<"all" | FollowTierTag>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | AppStatus>("all");
  const [admissionYearFilter, setAdmissionYearFilter] = useState<string>("all");
  const [groupBySchool, setGroupBySchool] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [customMatDrafts, setCustomMatDrafts] = useState<Record<string, string>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [openCardMenuId, setOpenCardMenuId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!openCardMenuId) return;
    const onDocClick = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(".saved-card-more-wrap")) {
        setOpenCardMenuId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenCardMenuId(null);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [openCardMenuId]);

  const todayKey = useMemo(() => toBeijingDateKey(new Date()), []);

  // 面试冲突检测（区分同日与精确时段重叠）
  const conflicts = useMemo(() => detectInterviewConflicts(items), [items]);

  // 阶段与统计 KPI（严格区分「意向关注」与「正式申请/进行中」，不再把关注直接计为进行中）
  const stats = useMemo(() => {
    const base = computeWorkbenchCounts(items, todayKey);
    let checked = 0;
    let stale = 0;
    for (const item of items) {
      if (item.lastCheckedDate === todayKey) checked += 1;
      const diff = daysSinceDateKey(item.lastCheckedDate, todayKey);
      if (diff === null || diff >= 3) stale += 1;
    }
    return {
      ...base,
      checked,
      stale,
      conflicts: conflicts.size,
    };
  }, [items, todayKey, conflicts]);

  // 支持从 /updates 「已加入 · 查看申请」直达并高亮指定申请记录
  useEffect(() => {
    if (!focusParam) return;
    if (!items.some((i) => i.id === focusParam)) return;
    window.setTimeout(() => {
      setViewMode("cards");
      setExpandedIds((prev) => ({ ...prev, [focusParam]: true }));
      window.setTimeout(() => {
        document
          .getElementById(`app-card-${focusParam}`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 80);
    }, 0);
  }, [focusParam, items]);

  const parsedKeyword = useMemo(
    () => (keyword.trim() ? parseDirectoryQuery(keyword, searchSchools) : null),
    [keyword, searchSchools],
  );
  const ambiguousMatches = useMemo(
    () =>
      parsedKeyword ? resolveAmbiguousMatches(parsedKeyword, searchSchools) : [],
    [parsedKeyword, searchSchools],
  );

  const visible = useMemo(() => {
    return items.filter((item) => {
      if (filterMode === "unchecked" && item.lastCheckedDate === todayKey) {
        return false;
      }
      if (filterMode === "stale") {
        const diff = daysSinceDateKey(item.lastCheckedDate, todayKey);
        if (diff !== null && diff < 3) return false;
      }
      if (filterMode === "urgent") {
        const d = item.personalDeadline
          ? diffDaysBeijing(item.personalDeadline, todayKey)
          : null;
        if (d === null || d < 0 || d > 7) return false;
      }
      if (tierFilter !== "all" && (item.tierTag ?? "") !== tierFilter) {
        return false;
      }
      if (statusFilter !== "all" && (item.appStatus ?? "") !== statusFilter) {
        return false;
      }
      if (
        admissionYearFilter !== "all" &&
        (item.admissionYear ?? "") !== admissionYearFilter
      ) {
        return false;
      }
      if (parsedKeyword && parsedKeyword.normalized) {
        const haystack = [
          item.institutionId,
          item.schoolName,
          item.unitName,
          item.campusName,
          item.batchLabel ?? "",
          item.url,
          item.note,
          item.portalNote ?? "",
          item.tierTag ?? "",
          item.appStatus ?? "",
        ].join(" ");
        if (
          !matchesParsedDirectoryQuery(parsedKeyword, {
            institutionId: item.institutionId,
            haystack,
          })
        ) {
          return false;
        }
      }
      return true;
    });
  }, [items, filterMode, tierFilter, statusFilter, admissionYearFilter, parsedKeyword, todayKey]);

  const groupedVisible = useMemo(() => {
    if (!groupBySchool) return null;
    const map = new Map<
      string,
      { institutionId: string; schoolName: string; rows: FollowedCollegeItem[] }
    >();
    for (const item of visible) {
      const existing = map.get(item.institutionId);
      if (existing) existing.rows.push(item);
      else
        map.set(item.institutionId, {
          institutionId: item.institutionId,
          schoolName: item.schoolName,
          rows: [item],
        });
    }
    return Array.from(map.values()).sort((a, b) =>
      a.institutionId.localeCompare(b.institutionId),
    );
  }, [groupBySchool, visible]);

  // 有效多选集合（自动过滤已删除项）
  const activeSelectedIds = useMemo(() => {
    const existing = new Set(items.map((i) => i.id));
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (existing.has(id)) next.add(id);
    }
    return next;
  }, [items, selectedIds]);

  const compareItems = useMemo(() => {
    if (activeSelectedIds.size >= 2 && activeSelectedIds.size <= 5) {
      return items.filter((i) => activeSelectedIds.has(i.id));
    }
    return visible.slice(0, 4);
  }, [activeSelectedIds, items, visible]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = (ids: string[]) => {
    setSelectedIds((prev) => {
      const allIn = ids.length > 0 && ids.every((id) => prev.has(id));
      const next = new Set(prev);
      if (allIn) {
        for (const id of ids) next.delete(id);
      } else {
        for (const id of ids) next.add(id);
      }
      return next;
    });
  };

  const jumpToCardEdit = (id: string) => {
    setViewMode("cards");
    setFilterMode("all");
    setTierFilter("all");
    setStatusFilter("all");
    setKeyword("");
    setExpandedIds((prev) => ({ ...prev, [id]: true }));
    window.setTimeout(() => {
      document
        .getElementById(`app-card-${id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  };

  const handleDuplicateBatch = (sourceId: string) => {
    const src = items.find((i) => i.id === sourceId);
    if (!src) return;
    const nextLabel =
      src.batchLabel === "夏令营"
        ? "预推免"
        : src.batchLabel === "预推免"
          ? "九推"
          : "预推免";
    duplicateAsBatch(sourceId, nextLabel);
    notify(`已为「${src.schoolName}·${src.unitName}」新增「${nextLabel}」批次`);
  };

  // --- 云同步操作（含乐观锁冲突检测、轮换码与彻底删除） ---
  const createCloudSync = async () => {
    setSyncBusy(true);
    setSyncConflict(null);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const payload = (await res.json()) as {
        code?: string;
        version?: number;
        updatedAt?: string;
        message?: string;
      };
      if (!res.ok || !payload.code) {
        notify(payload.message ?? "开启云同步失败，请稍后重试");
        return;
      }
      setSyncCode(payload.code);
      setSyncVersion(payload.version ?? 1);
      writeStoredSyncBase(items);
      setSyncUpdatedAt(payload.updatedAt ?? new Date().toISOString());
      notify(`已生成同步码 ${payload.code}（v${payload.version ?? 1}），请妥善保存`);
    } catch {
      notify("网络异常，无法连接云同步服务");
    } finally {
      setSyncBusy(false);
    }
  };

  const pushToCloud = async (opts: {
    force?: boolean;
    overrideItems?: FollowedCollegeItem[];
    overrideExpectedVersion?: number | null;
  } = {}) => {
    if (!syncCode) return;
    const payloadItems = opts.overrideItems ?? items;
    const expVer =
      opts.overrideExpectedVersion !== undefined
        ? opts.overrideExpectedVersion
        : syncVersion;
    setSyncBusy(true);
    try {
      const res = await fetch(`/api/sync/${encodeURIComponent(syncCode)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: payloadItems,
          expectedVersion: opts.force ? undefined : expVer ?? undefined,
          force: Boolean(opts.force),
        }),
      });
      const payload = (await res.json()) as {
        error?: string;
        version?: number;
        itemCount?: number;
        updatedAt?: string;
        message?: string;
        remoteVersion?: number;
        remoteUpdatedAt?: string;
        remoteItems?: FollowedCollegeItem[];
      };
      if (res.status === 409 && payload.error === "VERSION_CONFLICT") {
        setSyncDecisions({});
        setSyncDeleteDecisions({});
        setSyncConflict({
          remoteVersion: payload.remoteVersion ?? 1,
          remoteUpdatedAt: payload.remoteUpdatedAt ?? "",
          remoteItems: Array.isArray(payload.remoteItems) ? payload.remoteItems : [],
          message: payload.message ?? "云端存在更新版本，请核对差异并确认合并。",
        });
        notify("检测到云端版本更新（409），已重新拉取最新差异，请确认后再提交");
        return;
      }
      if (!res.ok) {
        notify(payload.message ?? "上传同步失败");
        return;
      }
      setSyncConflict(null);
      setSyncDecisions({});
      setSyncDeleteDecisions({});
      if (opts.overrideItems) {
        replaceItems(opts.overrideItems);
      }
      writeStoredSyncBase(payloadItems);
      if (payload.version) setSyncVersion(payload.version);
      setSyncUpdatedAt(payload.updatedAt ?? new Date().toISOString());
      notify(
        `已上传 ${payload.itemCount ?? payloadItems.length} 项到云端（v${payload.version ?? "?"}）`,
      );
    } catch {
      notify("网络异常，上传失败");
    } finally {
      setSyncBusy(false);
    }
  };

  const pullFromCloud = async (rawCode: string, bind = false) => {
    const code = normalizeSyncCode(rawCode);
    if (!SYNC_CODE_REGEX.test(code)) {
      notify("同步码格式应为 BY-XXXX-XXXX");
      return;
    }
    setSyncBusy(true);
    try {
      const res = await fetch(`/api/sync/${encodeURIComponent(code)}`, {
        cache: "no-store",
      });
      const payload = (await res.json()) as {
        items?: FollowedCollegeItem[];
        version?: number;
        updatedAt?: string;
        message?: string;
      };
      if (!res.ok || !Array.isArray(payload.items)) {
        notify(payload.message ?? "未找到该同步码");
        return;
      }
      replaceItems(payload.items);
      writeStoredSyncBase(payload.items);
      if (bind) {
        setSyncCode(code);
        setSyncInput("");
      }
      setSyncVersion(payload.version ?? 1);
      setSyncConflict(null);
      setSyncDecisions({});
      setSyncDeleteDecisions({});
      setSyncUpdatedAt(payload.updatedAt ?? new Date().toISOString());
      notify(
        `已从云端拉取 ${payload.items.length} 项（${code} · v${payload.version ?? 1}）`,
      );
    } catch {
      notify("网络异常，拉取失败");
    } finally {
      setSyncBusy(false);
    }
  };

  const rotateCloudCode = async () => {
    if (!syncCode) return;
    setSyncBusy(true);
    try {
      const res = await fetch(`/api/sync/${encodeURIComponent(syncCode)}`, {
        method: "POST",
      });
      const payload = (await res.json()) as {
        code?: string;
        version?: number;
        updatedAt?: string;
        message?: string;
      };
      if (!res.ok || !payload.code) {
        notify(payload.message ?? "轮换同步码失败");
        return;
      }
      setSyncCode(payload.code);
      if (payload.version) setSyncVersion(payload.version);
      setSyncUpdatedAt(payload.updatedAt ?? new Date().toISOString());
      setSyncConflict(null);
      notify(`已生成新同步码 ${payload.code}，旧同步码已立即吊销`);
    } catch {
      notify("网络异常，轮换失败");
    } finally {
      setSyncBusy(false);
    }
  };

  const deleteCloudSpace = async () => {
    if (!syncCode) return;
    setSyncBusy(true);
    try {
      const res = await fetch(`/api/sync/${encodeURIComponent(syncCode)}`, {
        method: "DELETE",
      });
      const payload = (await res.json()) as { deleted?: boolean; message?: string };
      if (!res.ok) {
        notify(payload.message ?? "删除云端数据失败");
        return;
      }
      setSyncCode("");
      setSyncVersion(null);
      writeStoredSyncBase(null);
      setSyncUpdatedAt(null);
      setSyncConflict(null);
      setConfirmDeleteCloud(false);
      notify("已彻底删除云端同步数据（本机本地数据仍保留）");
    } catch {
      notify("网络异常，删除失败");
    } finally {
      setSyncBusy(false);
    }
  };

  const copySyncCode = async () => {
    if (!syncCode) return;
    try {
      await navigator.clipboard.writeText(syncCode);
      notify(`已复制同步码 ${syncCode}`);
    } catch {
      notify(`同步码：${syncCode}`);
    }
  };

  // --- 导出工具（ICS / CSV / Markdown / JSON） ---
  const handleExportIcs = (opts: {
    onlySelected: boolean;
    hideEnded: boolean;
    reminderDays: number[];
  }) => {
    const source = opts.onlySelected
      ? items.filter((i) => activeSelectedIds.has(i.id))
      : items;
    const { content, eventCount } = generateIcsCalendar(source, todayKey, {
      hideEnded: opts.hideEnded,
      reminderDaysBefore: opts.reminderDays,
    });
    if (eventCount === 0) {
      notify("当前范围暂无已填日期的日程可导出（请先填写截止/笔试/面试日期）");
      return;
    }
    downloadBlob(
      content,
      "text/calendar;charset=utf-8",
      `baoyan-calendar-${todayKey}.ics`,
    );
    notify(
      `已导出静态日历文件（含 ${eventCount} 条日程，Asia/Shanghai 时区）；修改日期后请重新导出`,
    );
  };

  const handleExportCsv = (onlyFiltered: boolean) => {
    const source = onlyFiltered ? visible : items;
    if (source.length === 0) {
      notify("当前没有可导出的记录");
      return;
    }
    const csv = generateApplicationsCsv(source);
    downloadBlob(
      csv,
      "text/csv;charset=utf-8",
      `baoyan-applications-${onlyFiltered ? "filtered-" : ""}${todayKey}.csv`,
    );
    notify(`已导出 ${source.length} 条记录为 UTF-8 BOM CSV（可直接用 Excel/WPS 打开）`);
  };

  const exportMarkdown = async () => {
    const lines = [
      `# 我的保研申请台账（导出日期：${todayKey}）`,
      "",
      ...items.map((item) => {
        const mat = getEffectiveMaterials(item);
        const extras = [
          item.tierTag ? `[${item.tierTag}]` : "",
          item.batchLabel ? `[${item.batchLabel}]` : "",
          item.appStatus ? `[${item.appStatus}]` : "",
          item.personalDeadline ? `自填截止:${item.personalDeadline}` : "",
          item.examDate ? `笔试:${item.examDate}` : "",
          item.interviewDate
            ? `面试:${item.interviewDate}${item.interviewTime ? ` ${item.interviewTime}` : ""}`
            : "",
          mat.total > 0 ? `材料:${mat.done}/${mat.total}` : "",
        ]
          .filter(Boolean)
          .join(" ");
        return `- [${item.lastCheckedDate === todayKey ? "x" : " "}] ${extras ? `${extras} ` : ""}**${item.institutionId === "custom" ? "自定义" : item.institutionId} ${item.schoolName} · ${item.unitName}**（${item.campusName}） — ${item.url}${item.note ? `\n  - 备注：${item.note}` : ""}`;
      }),
      "",
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      notify("已复制 Markdown 清单到剪贴板");
    } catch {
      notify("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const copyUncheckedUrls = async () => {
    const urls = items
      .filter((item) => item.lastCheckedDate !== todayKey)
      .map((item) => item.url);
    if (urls.length === 0) {
      notify("今日待巡检已全部完成");
      return;
    }
    try {
      await navigator.clipboard.writeText(urls.join("\n"));
      notify(`已复制 ${urls.length} 条今日待巡检官网链接`);
    } catch {
      notify("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const exportJsonBackup = (includeMentors = includeMentorsInBackup) => {
    const mentorList = includeMentors ? readMentorContactsRaw() : [];
    const payload = includeMentors
      ? {
          version: 4,
          exportedAt: new Date().toISOString(),
          items,
          mentorContacts: mentorList,
        }
      : {
          version: 3,
          exportedAt: new Date().toISOString(),
          items,
        };
    downloadBlob(
      JSON.stringify(payload, null, 2),
      "application/json;charset=utf-8",
      `baoyan-followed-${todayKey}.json`,
    );
    notify(
      includeMentors
        ? `已导出 JSON 备份（${items.length} 项 + ${mentorList.length} 条导师记录）`
        : `已导出 JSON 备份（${items.length} 项，不含导师联系记录）`,
    );
  };

  const handleImportJson = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed as { items?: unknown }).items;
      const res = importItems(list);
      notify(`导入完成：新增 ${res.added} 项，跳过重复或无效 ${res.skipped} 项`);
    } catch {
      notify("JSON 文件格式无效，请选择本网站导出的备份文件");
    }
  };

  const renderCard = (item: FollowedCollegeItem) => {
    const checkedToday = item.lastCheckedDate === todayKey;
    const diff = daysSinceDateKey(item.lastCheckedDate, todayKey);
    const isStale = diff === null || diff >= 3;
    const cf = conflicts.get(item.id);
    const expanded = Boolean(expandedIds[item.id]);
    const mat = getEffectiveMaterials(item);
    const skippedSet = new Set(item.skippedMaterials ?? []);
    const customDraft = customMatDrafts[item.id] ?? "";
    const scopeInfo = item.institutionId !== "custom" ? classifyFollowScope(item) : null;
    const cardMenuOpen = openCardMenuId === item.id;
    const showCampusSeparately =
      item.campusName &&
      item.campusName !== item.unitName &&
      !/^(校本部|官方公告)$/.test(item.campusName);

    return (
      <article
        key={item.id}
        id={`app-card-${item.id}`}
        className={`app-card followed-card followed-card-v2 ${!checkedToday && isStale ? "followed-card-stale" : ""} ${cf ? "followed-card-conflict" : ""}`}
      >
        <div className="app-card-head">
          <div className="saved-card-identity-col">
            {/* 学校与学院名称置顶 */}
            <div className="saved-card-title-row">
              <label className="card-select-check" title="勾选以参与横向对比或定向导出">
                <input
                  type="checkbox"
                  checked={activeSelectedIds.has(item.id)}
                  onChange={() => toggleSelect(item.id)}
                  aria-label={`勾选 ${item.schoolName} ${item.unitName}`}
                />
              </label>
              <SchoolEmblem
                institutionId={item.institutionId}
                name={item.schoolName}
                size={30}
                priority
              />
              <div className="saved-card-heading-text">
                <h3>
                  {item.institutionId !== "custom" ? (
                    <Link href={`/schools/${item.institutionId}`}>
                      {item.schoolName}
                    </Link>
                  ) : (
                    item.schoolName
                  )}{" "}
                  <span className="saved-card-unit-sep">·</span> {item.unitName}
                </h3>
                {showCampusSeparately && (
                  <span className="subtle-meta">{item.campusName}</span>
                )}
              </div>
            </div>

            {/* 去重精简标签行 */}
            <div className="detail-tags saved-card-tags-compact">
              {item.institutionId === "custom" ? (
                <span className="tag">自定义</span>
              ) : item.moe985 ? (
                <span className="tag tag-accent">985</span>
              ) : item.doubleFirstClass ? (
                <span className="tag tag-accent">双一流</span>
              ) : null}
              {scopeInfo && (
                <span className={`tag ${scopeInfo.kind === "school" ? "" : "tag-accent"}`}>
                  {scopeInfo.label}
                </span>
              )}
              {item.batchLabel && <span className="tag">{item.batchLabel}</span>}
              {item.isReferenceOnly && (
                <span className="tag tag-status-ref">参考收藏</span>
              )}
              {item.isTemplate && (
                <span className="tag tag-status-ref">
                  模板{item.templateSourceYear ? `(${item.templateSourceYear})` : ""}
                </span>
              )}
              {item.tierTag && (
                <span className={`tag tier-badge tier-badge-${item.tierTag}`}>
                  {item.tierTag}
                </span>
              )}
              {item.appStatus && (
                <span className="tag tag-status-upcoming">{item.appStatus}</span>
              )}
              {!item.isReferenceOnly && (
                <span className="tag" title={mat.displayText}>
                  材料 {mat.shortText}
                </span>
              )}
              {cf && (
                <span className="tag conflict-badge">
                  ⚠ {cf.date} {cf.exactTimeOverlap ? "重叠" : "撞车"}
                </span>
              )}
            </div>

            <div className="saved-card-links-row">
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer"
                className="subtle-link program-primary-link"
              >
                查看官方原文 ↗
              </a>
              {scopeInfo && (
                <Link href={buildScopedUpdatesHref(item)} className="subtle-link">
                  查看{scopeInfo.kind === "institute" ? "院所" : scopeInfo.kind === "college" ? "学院" : "该校"}动态 →
                </Link>
              )}
              {checkedToday ? (
                <span className="subtle-meta">今日已巡检</span>
              ) : diff !== null && diff >= 3 ? (
                <span className="subtle-meta saved-stale-text">已 {diff} 天未巡检</span>
              ) : null}
            </div>
          </div>

          <div className="app-head-actions saved-card-actions-compact">
            <button
              type="button"
              className="secondary-button compact-btn"
              onClick={() =>
                setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
              }
            >
              {expanded ? "收起 ▲" : "详情 / 材料 ▼"}
            </button>
            {isIntentStatus(item.appStatus) && !item.isReferenceOnly && (
              <button
                type="button"
                className="primary-button compact-btn"
                onClick={() => {
                  startApplication(item.id);
                  notify(`已开始申请：${item.schoolName} · ${item.unitName}`);
                }}
              >
                开始申请
              </button>
            )}
            <div className="saved-card-more-wrap program-more-wrap">
              <button
                type="button"
                className="subtle-link program-more-trigger"
                aria-expanded={cardMenuOpen}
                aria-haspopup="menu"
                onClick={() => setOpenCardMenuId(cardMenuOpen ? null : item.id)}
              >
                更多 ▾
              </button>
              {cardMenuOpen && (
                <div className="program-more-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      toggleCheckedToday(item.id);
                      setOpenCardMenuId(null);
                    }}
                  >
                    {checkedToday ? "取消今日已巡检" : "标为今日已巡检"}
                  </button>
                  <div className="saved-menu-tier-row">
                    <span className="subtle-meta">梯队：</span>
                    {TIER_TAGS.map((t) => (
                      <button
                        key={t.value || "none"}
                        type="button"
                        className={`toggle-chip ${item.tierTag === t.value ? "active" : ""}`}
                        onClick={() => {
                          updateTierTag(item.id, t.value);
                          setOpenCardMenuId(null);
                        }}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenCardMenuId(null);
                      handleDuplicateBatch(item.id);
                    }}
                  >
                    + 新增申请批次
                  </button>
                  {item.sourceProgramId && (
                    <Link
                      href={`/programs/${item.sourceProgramId}`}
                      role="menuitem"
                      onClick={() => setOpenCardMenuId(null)}
                    >
                      查看关联项目 →
                    </Link>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="saved-menu-danger"
                    onClick={() => {
                      setOpenCardMenuId(null);
                      removeFollow(item.id);
                      notify(`已取消关注：${item.schoolName} · ${item.unitName}`);
                    }}
                  >
                    取消关注
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {cf && (
          <p className="conflict-note">
            {cf.exactTimeOverlap ? "面试时段重叠" : "同日面试冲突"}（{cf.date}）：与{" "}
            {cf.peers.join("、")}
          </p>
        )}

        {expanded && (
          <div className="tracker-panel">
            {item.sourceProgramId && (() => {
              const catDiffDetails = detectCatalogDiffDetails(item, catalogSnapshots);
              const checks = catalogDiffChecks[item.id] ?? {};
              const pickedDiffs = catDiffDetails.filter((d) => checks[d.field]);
              return (
                <div className="provenance-panel">
                  <div className="provenance-row">
                    <strong>来源回看：</strong>
                    <Link
                      href={`/programs/${item.sourceProgramId}`}
                      className="update-school-link"
                    >
                      {item.sourceProgramTitle ?? item.sourceProgramId} →
                    </Link>
                    {item.sourceAnnouncementUrl ? (
                      <a
                        href={item.sourceAnnouncementUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="subtle-link"
                      >
                        官方原文 ↗
                      </a>
                    ) : (
                      <span className="tag tag-status-warn">原文待补</span>
                    )}
                    {item.sourceBatchLabel && (
                      <span className="tag">批次：{item.sourceBatchLabel}</span>
                    )}
                    {item.importedAt && (
                      <span className="subtle-meta nowrap-date">
                        导入于 {item.importedAt.slice(0, 10)}
                      </span>
                    )}
                    {item.isReferenceOnly && (
                      <button
                        type="button"
                        className="subtle-link"
                        onClick={() => {
                          updateTracker(item.id, { isReferenceOnly: undefined });
                          notify("已转为普通跟踪记录，填入有效日期后将纳入提醒与日历");
                        }}
                      >
                        转为正常跟踪
                      </button>
                    )}
                  </div>
                  {catDiffDetails.length > 0 && (
                    <div className="provenance-diff-alert" role="status">
                      <strong>项目库有 {catDiffDetails.length} 项更新（勾选后才会更新，绝不静默覆盖）：</strong>
                      <ul className="catalog-diff-list">
                        {catDiffDetails.map((d) => (
                          <li key={d.field}>
                            <label className="catalog-diff-check">
                              <input
                                type="checkbox"
                                checked={Boolean(checks[d.field])}
                                onChange={() =>
                                  setCatalogDiffChecks((prev) => ({
                                    ...prev,
                                    [item.id]: {
                                      ...(prev[item.id] ?? {}),
                                      [d.field]: !checks[d.field],
                                    },
                                  }))
                                }
                              />
                              <span>
                                <strong>{d.label}：</strong>
                                <span>{d.before}</span> → <span>{d.after}</span>
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                      <div className="catalog-diff-actions">
                        <button
                          type="button"
                          className="secondary-button compact-btn"
                          disabled={pickedDiffs.length === 0}
                          onClick={() => {
                            const mergedPatch: Partial<FollowedCollegeItem> = {};
                            const mergedSnap: Partial<
                              NonNullable<FollowedCollegeItem["importedSnapshot"]>
                            > = {};
                            const addMats: string[] = [];
                            for (const d of pickedDiffs) {
                              if (d.itemPatch) Object.assign(mergedPatch, d.itemPatch);
                              Object.assign(mergedSnap, d.snapshotPatch);
                              if (d.addRequiredMaterials) addMats.push(...d.addRequiredMaterials);
                            }
                            applyCatalogFieldUpdates(item.id, mergedPatch, mergedSnap, addMats);
                            setCatalogDiffChecks((prev) => ({ ...prev, [item.id]: {} }));
                            notify(`已按勾选更新 ${pickedDiffs.length} 项项目库变更`);
                          }}
                        >
                          确认更新所选 ({pickedDiffs.length})
                        </button>
                      </div>
                    </div>
                  )}
                  {item.importedNote && (
                    <div className="provenance-imported-note subtle-meta">
                      <strong>导入备注（只读参考，与私人备注分开）：</strong>
                      {item.importedNote}
                    </div>
                  )}
                </div>
              );
            })()}
            <div className="tracker-grid tracker-grid-6">
              <label className="field-block">
                <span>申请进度</span>
                <select
                  value={item.appStatus ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      appStatus: event.target.value as AppStatus,
                    })
                  }
                >
                  {ALLOWED_APP_STATUSES.map((st) => (
                    <option key={st || "empty"} value={st}>
                      {st || "未设置"}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field-block">
                <span>申请批次</span>
                <select
                  value={item.batchLabel ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      batchLabel: event.target.value || undefined,
                    })
                  }
                >
                  {BATCH_QUICK_OPTIONS.map((b) => (
                    <option key={b || "none"} value={b}>
                      {b || "未指定"}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field-block">
                <span>
                  报名截止
                  {item.fieldSources?.personalDeadline && (
                    <em className="field-source-chip">
                      {item.fieldSources.personalDeadline === "imported" ? "导入" : "手填"}
                    </em>
                  )}
                </span>
                <input
                  type="date"
                  value={item.personalDeadline ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      personalDeadline: event.target.value || undefined,
                    })
                  }
                />
              </label>

              <label className="field-block">
                <span>
                  材料截止（分开记录）
                  {item.fieldSources?.materialDeadlineDate && (
                    <em className="field-source-chip">
                      {item.fieldSources.materialDeadlineDate === "imported" ? "导入" : "手填"}
                    </em>
                  )}
                </span>
                <input
                  type="date"
                  value={item.materialDeadlineDate ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      materialDeadlineDate: event.target.value || undefined,
                    })
                  }
                />
              </label>

              <label className="field-block">
                <span>
                  笔试日期
                  {item.fieldSources?.examDate && (
                    <em className="field-source-chip">
                      {item.fieldSources.examDate === "imported" ? "导入" : "手填"}
                    </em>
                  )}
                </span>
                <input
                  type="date"
                  value={item.examDate ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      examDate: event.target.value || undefined,
                    })
                  }
                />
              </label>

              <label className="field-block">
                <span>
                  面试日期（撞车检测）
                  {item.fieldSources?.interviewDate && (
                    <em className="field-source-chip">
                      {item.fieldSources.interviewDate === "imported" ? "导入" : "手填"}
                    </em>
                  )}
                </span>
                <input
                  type="date"
                  value={item.interviewDate ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      interviewDate: event.target.value || undefined,
                    })
                  }
                />
              </label>
            </div>

            <div className="tracker-grid tracker-grid-time">
              <label className="field-block">
                <span>截止具体时刻（可留空保留全天）</span>
                <input
                  type="time"
                  value={item.personalDeadlineTime ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      personalDeadlineTime: event.target.value || undefined,
                    })
                  }
                />
              </label>

              <label className="field-block">
                <span>面试时段（如 09:00-11:00，留空为全天）</span>
                <input
                  type="text"
                  placeholder="09:00-11:00"
                  value={item.interviewTime ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      interviewTime: event.target.value.trim() || undefined,
                    })
                  }
                />
              </label>

              <label className="field-block">
                <span>报名系统链接或账号提示（请勿填写真实密码）</span>
                <input
                  type="text"
                  placeholder="例如：用学校邮箱注册的预报名系统，需双面打印推荐信"
                  value={item.portalNote ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, { portalNote: event.target.value })
                  }
                />
              </label>
            </div>

            {/* 四个独立年份 / 届别维度 */}
            <div className="tracker-grid tracker-grid-4">
              <label className="field-block">
                <span>公告年份</span>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="如 2026"
                  value={item.announcementYear ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      announcementYear: event.target.value.trim() || undefined,
                    })
                  }
                />
              </label>
              <label className="field-block">
                <span>活动年份</span>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="如 2026"
                  value={item.activityYear ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      activityYear: event.target.value.trim() || undefined,
                    })
                  }
                />
              </label>
              <label className="field-block">
                <span>入学年份</span>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="如 2027"
                  value={item.admissionYear ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      admissionYear: event.target.value.trim() || undefined,
                    })
                  }
                />
              </label>
              <label className="field-block">
                <span>面向届别</span>
                <input
                  type="text"
                  placeholder="如 2027届"
                  value={item.graduationCohort ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      graduationCohort: event.target.value.trim() || undefined,
                    })
                  }
                />
              </label>
            </div>

            {item.relatedLinks && item.relatedLinks.length > 0 && (
              <div className="material-section">
                <span className="quick-search-label">关联的补充/更正公告（{item.relatedLinks.length}）：</span>
                <ul className="admin-mini-list">
                  {item.relatedLinks.map((rl) => (
                    <li key={rl.url}>
                      <a href={rl.url} target="_blank" rel="noreferrer" className="subtle-link">
                        {rl.title} ↗
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* 可自定义材料清单（区分官方必交 / 条件适用 / 通用建议 / 用户自建 / 提交状态） */}
            <div className="material-section">
              <div className="material-head-row">
                <div className="material-summary-block">
                  <span className="quick-search-label">
                    材料完成度：<strong>{mat.displayText}</strong>
                  </span>
                  <div className="material-status-badges">
                    {mat.officialRequired.total > 0 && (
                      <span className="tag tag-accent">
                        官方必交 {mat.officialRequired.done}/{mat.officialRequired.total}
                      </span>
                    )}
                    {mat.conditional.total > 0 && (
                      <span className="tag tag-status-ref">
                        条件性 {mat.conditional.applicable}/{mat.conditional.total} 适用
                      </span>
                    )}
                    {mat.verify.total > 0 && (
                      <span className="tag tag-status-warn">
                        待核对 {mat.verify.total}
                      </span>
                    )}
                    <span className="tag">
                      通用已备 {mat.generalPrepared.done}/{mat.generalPrepared.total}
                    </span>
                    <span className={`tag ${mat.isSubmitted ? "tag-status-open" : ""}`}>
                      {mat.isSubmitted ? "项目已标记提交" : "项目未提交"}
                    </span>
                  </div>
                </div>
                <div className="material-template-pills">
                  {!mat.usesGeneralTemplate ? (
                    <button
                      type="button"
                      className="toggle-chip"
                      onClick={() => {
                        enableGeneralTemplate(item.id, true);
                        notify("已主动采用 6 项通用建议材料模板（非官方必交）");
                      }}
                    >
                      +采用通用材料模板（6项）
                    </button>
                  ) : (
                    item.sourceProgramId && (
                      <button
                        type="button"
                        className="toggle-chip"
                        onClick={() => {
                          enableGeneralTemplate(item.id, false);
                          notify("已切换为仅计算官方明确要求与自定义材料");
                        }}
                      >
                        仅计官方要求
                      </button>
                    )
                  )}
                  {MATERIAL_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      className="toggle-chip"
                      onClick={() => {
                        applyMaterialTemplate(item.id, tpl.items);
                        notify(`已套用「${tpl.label}」自定义材料模板`);
                      }}
                    >
                      +{tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              {!mat.usesGeneralTemplate && (
                <p className="subtle-meta material-mode-hint">
                  当前仅统计官方明确必交、已标记「我适用」的条件性材料及你手动添加的材料；通用建议清单默认不作为官方必交项计入分母。
                </p>
              )}

              <div className="material-grid">
                {mat.usesGeneralTemplate &&
                  MATERIAL_KEYS.map((key) => {
                    const skipped = skippedSet.has(key);
                    const checked = Boolean(item.materials?.[key]);
                    return (
                      <span
                        key={key}
                        className={`material-chip ${checked && !skipped ? "done" : ""} ${skipped ? "skipped" : ""}`}
                      >
                        <label className="material-check-inner">
                          <input
                            type="checkbox"
                            disabled={skipped}
                            checked={!skipped && checked}
                            onChange={() => toggleMaterial(item.id, key)}
                          />
                          <span>
                            {MATERIAL_LABELS[key]}
                            {item.sourceProgramId && (
                              <em className="field-source-chip">通用</em>
                            )}
                          </span>
                        </label>
                        <button
                          type="button"
                          className="material-mini-btn"
                          title={skipped ? "恢复此项材料" : "该院校不需要此项"}
                          onClick={() => toggleMaterialSkipped(item.id, key)}
                        >
                          {skipped ? "恢复" : "免"}
                        </button>
                      </span>
                    );
                  })}

                {(item.customMaterials ?? []).map((cm) => {
                  const reqMeta = cm.requirement
                    ? REQUIREMENT_LEVEL_META[cm.requirement]
                    : null;
                  const isConditional =
                    cm.source === "imported" && cm.requirement === "conditional";
                  const condUnconfirmed = isConditional && cm.applicable !== true;
                  return (
                    <span
                      key={cm.id}
                      className={`material-chip ${cm.done && !cm.skipped ? "done" : ""} ${cm.skipped ? "skipped" : ""}`}
                      title={cm.originalText ?? cm.label}
                    >
                      <label className="material-check-inner">
                        <input
                          type="checkbox"
                          disabled={Boolean(cm.skipped) || condUnconfirmed}
                          checked={!cm.skipped && !condUnconfirmed && cm.done}
                          onChange={() => toggleCustomMaterial(item.id, cm.id)}
                        />
                        <span>
                          {reqMeta && (
                            <em className="mat-req-inline">{reqMeta.label}</em>
                          )}
                          {cm.label}
                          {cm.source && (
                            <em className="field-source-chip">
                              {cm.source === "imported" ? "导入" : "手填"}
                            </em>
                          )}
                        </span>
                      </label>
                      {isConditional && !cm.skipped && (
                        <button
                          type="button"
                          className="material-mini-btn"
                          title="切换该条件性材料是否适用于你"
                          onClick={() => toggleCustomMaterialApplicable(item.id, cm.id)}
                        >
                          {cm.applicable === true ? "不适用" : "我适用"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="material-mini-btn"
                        title={cm.skipped ? "恢复此项材料" : "标记免交"}
                        onClick={() => toggleCustomMaterialSkipped(item.id, cm.id)}
                      >
                        {cm.skipped ? "恢复" : "免"}
                      </button>
                      <button
                        type="button"
                        className="material-mini-btn"
                        title="删除自定义材料"
                        onClick={() => removeCustomMaterial(item.id, cm.id)}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>

              <div className="custom-material-add-row">
                <input
                  type="text"
                  className="sync-input"
                  placeholder="新增自定义材料（如：导师套磁邮件、研究计划书）"
                  value={customDraft}
                  onChange={(e) =>
                    setCustomMatDrafts((prev) => ({
                      ...prev,
                      [item.id]: e.target.value,
                    }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && customDraft.trim()) {
                      e.preventDefault();
                      addCustomMaterial(item.id, customDraft);
                      setCustomMatDrafts((prev) => ({ ...prev, [item.id]: "" }));
                    }
                  }}
                />
                <button
                  type="button"
                  className="secondary-button"
                  disabled={!customDraft.trim()}
                  onClick={() => {
                    addCustomMaterial(item.id, customDraft);
                    setCustomMatDrafts((prev) => ({ ...prev, [item.id]: "" }));
                  }}
                >
                  添加材料
                </button>
              </div>
            </div>

            {/* 仅本机保存的导师联系记录（默认不进云同步/ICS/CSV/公开页） */}
            <MentorContactsSection applicationId={item.id} />
          </div>
        )}

        <label className="field-block note-block">
          <span>个人备注</span>
          <input
            type="text"
            placeholder="例如：往年 6 月上旬发夏令营通知，重点看导师名单"
            value={item.note}
            onChange={(event) => updateNote(item.id, event.target.value)}
          />
        </label>
      </article>
    );
  };

  return (
    <section className="page-section saved-compact-page">
      {/* 精简头部：我的申请 + 添加申请 + 更多 */}
      <div className="saved-head-compact">
        <h1>我的申请</h1>
        <div className="saved-head-actions">
          <button
            type="button"
            className="primary-button compact-btn"
            onClick={() => setShowCustomModal(true)}
          >
            + 添加申请
          </button>
          <div className="more-menu-wrap">
            <button
              type="button"
              className="secondary-button compact-btn"
              aria-expanded={moreMenuOpen}
              onClick={() => setMoreMenuOpen((v) => !v)}
            >
              更多 ▾
            </button>
            {moreMenuOpen && (
              <div className="more-menu-popover" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    handleExportIcs({
                      onlySelected: activeSelectedIds.size > 0,
                      hideEnded: true,
                      reminderDays: [1, 3],
                    });
                    setMoreMenuOpen(false);
                  }}
                >
                  导出静态 .ics 日历{activeSelectedIds.size > 0 ? ` (${activeSelectedIds.size})` : ""}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    handleExportCsv(false);
                    setMoreMenuOpen(false);
                  }}
                >
                  导出 CSV（全部 {items.length} 条）
                </button>
                {visible.length !== items.length && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      handleExportCsv(true);
                      setMoreMenuOpen(false);
                    }}
                  >
                    导出 CSV（筛选 {visible.length} 条）
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    void exportMarkdown();
                    setMoreMenuOpen(false);
                  }}
                >
                  复制 Markdown 清单
                </button>
                <label className="menu-check-row">
                  <input
                    type="checkbox"
                    checked={includeMentorsInBackup}
                    onChange={(e) => setIncludeMentorsInBackup(e.target.checked)}
                  />
                  <span>备份含导师记录（默认不含）</span>
                </label>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    exportJsonBackup(includeMentorsInBackup);
                    setMoreMenuOpen(false);
                  }}
                >
                  导出 JSON 备份
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    fileInputRef.current?.click();
                    setMoreMenuOpen(false);
                  }}
                >
                  导入 JSON 恢复
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setSyncPanelOpen(true);
                    setMoreMenuOpen(false);
                  }}
                >
                  云同步设置…
                </button>
                {items.length > 0 && (
                  <>
                    <hr className="menu-divider" />
                    <button
                      type="button"
                      role="menuitem"
                      className="menu-danger-item"
                      onClick={() => {
                        setConfirmClear(true);
                        setMoreMenuOpen(false);
                      }}
                    >
                      清空全部记录…
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 紧凑单行状态统计 + 同步状态指示（替代 5 张大统计卡） */}
      <div className="saved-status-strip" aria-label="申请状态摘要">
        <span>
          全部 <strong>{items.length}</strong>
        </span>
        <span>
          意向 <strong>{stats.intent}</strong>
        </span>
        <span>
          进行中 <strong>{stats.inProgress}</strong>
        </span>
        <span>
          考核 <strong>{stats.assessment}</strong>
        </span>
        <span>
          录取/优营 <strong>{stats.admitted}</strong>
        </span>
        {stats.conflicts > 0 && (
          <span className="status-strip-danger">
            冲突 <strong>{stats.conflicts}</strong>
          </span>
        )}
        <button
          type="button"
          className="sync-status-pill-btn"
          onClick={() => setSyncPanelOpen((v) => !v)}
        >
          {syncCode
            ? `已同步${syncVersion ? ` v${syncVersion}` : ""} · 管理`
            : "仅本机保存 · 设置同步"}
        </button>
      </div>

      {confirmClear && (
        <div className="sync-conflict-box" role="alertdialog" aria-label="确认清空">
          <div>
            <strong>确认清空全部 {items.length} 条记录？</strong>
            <p>清空前建议先导出 JSON 备份，避免误删。</p>
          </div>
          <div className="sync-bar-controls">
            <button
              type="button"
              className="secondary-button compact-btn"
              onClick={() => exportJsonBackup()}
            >
              先导出备份
            </button>
            <button
              type="button"
              className="danger-btn outline compact-btn"
              onClick={() => {
                clearAll();
                setConfirmClear(false);
                setSelectedIds(new Set());
                notify("已清空全部记录");
              }}
            >
              确认清空
            </button>
            <button
              type="button"
              className="subtle-link"
              onClick={() => setConfirmClear(false)}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* 免注册跨端同步面板（默认折叠，点「仅本机保存 · 设置同步」或「更多」展开） */}
      {(syncPanelOpen || syncConflict) && (
      <section className="sync-bar-card" aria-label="跨端云同步">
        <div className="sync-bar-head">
          <div>
            <strong>
              免注册跨端云同步
              {syncCode && syncVersion ? `（云端基准 v${syncVersion}）` : ""}
            </strong>
            <p className="subtle-meta">
              同步码采用密码学随机数生成并仅在云端存哈希；支持版本冲突保护、轮换吊销旧码及彻底清除云端数据。请勿填写密码或证件号。
            </p>
          </div>
          {syncCode ? (
            <div className="sync-bar-controls">
              <code className="sync-code-pill">{syncCode}</code>
              <button
                type="button"
                className="secondary-button"
                onClick={() => void copySyncCode()}
              >
                复制码
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={syncBusy}
                onClick={() => void pushToCloud()}
              >
                {syncBusy ? "同步中…" : "上传至云端"}
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={syncBusy}
                onClick={() => void pullFromCloud(syncCode)}
              >
                从云端拉取
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={syncBusy}
                onClick={() => void rotateCloudCode()}
                title="生成新同步码并立即吊销旧码"
              >
                轮换新码
              </button>
              {confirmDeleteCloud ? (
                <button
                  type="button"
                  className="danger-btn outline"
                  disabled={syncBusy}
                  onClick={() => void deleteCloudSpace()}
                >
                  确认彻底删云端
                </button>
              ) : (
                <button
                  type="button"
                  className="subtle-link"
                  onClick={() => setConfirmDeleteCloud(true)}
                >
                  删云端数据
                </button>
              )}
              <button
                type="button"
                className="subtle-link"
                onClick={() => {
                  setSyncCode("");
                  setSyncVersion(null);
                  setSyncConflict(null);
                  setConfirmDeleteCloud(false);
                  notify("已解绑本机同步码（本地数据保留）");
                }}
              >
                解绑
              </button>
            </div>
          ) : (
            <div className="sync-bar-controls">
              <button
                type="button"
                className="primary-button"
                disabled={syncBusy}
                onClick={() => void createCloudSync()}
              >
                {syncBusy ? "生成中…" : "开启云同步（生成码）"}
              </button>
              <input
                type="text"
                className="sync-input"
                placeholder="输入 BY-XXXX-XXXX"
                value={syncInput}
                onChange={(event) => setSyncInput(event.target.value)}
                aria-label="输入跨端同步码"
              />
              <button
                type="button"
                className="secondary-button"
                disabled={syncBusy || !syncInput.trim()}
                onClick={() => void pullFromCloud(syncInput, true)}
              >
                绑定并拉取
              </button>
            </div>
          )}
        </div>

        {syncUpdatedAt && (
          <p className="subtle-meta" style={{ margin: "6px 0 0" }}>
            最近云同步时间：{syncUpdatedAt.slice(0, 19).replace("T", " ")} UTC
          </p>
        )}

        {syncConflict && (() => {
          const syncBase = readStoredSyncBase();
          const analysis = analyzeThreeWaySync(syncBase, items, syncConflict.remoteItems);
          const unresolved = getUnresolvedSyncConflicts(
            analysis,
            syncDecisions,
            syncDeleteDecisions,
          );
          const hasUnresolvedDeletes = unresolved.unresolvedDeleteIds.length > 0;
          const autoMergedCount = analysis.autoMergedItems.length;
          return (
            <div className="sync-conflict-box" role="alert">
              <div>
                <strong>
                  ⚠ 检测到多端版本冲突（{analysis.hasBaseline ? "字段级三方合并" : "无基线保守逐字段确认"}）
                </strong>
                <p>{syncConflict.message}</p>
                <p className="subtle-meta" style={{ margin: "4px 0 8px" }}>
                  自动合并 {autoMergedCount} 项 · 仅本机新增 {analysis.onlyLocal.length} 项 ·
                  仅云端新增 {analysis.onlyRemote.length} 项 · 已删除同步{" "}
                  {analysis.deletedLocally.length + analysis.deletedRemotely.length} 项 ·
                  待确认冲突{" "}
                  <strong>{analysis.conflicts.length + analysis.deleteConflicts.length}</strong>{" "}
                  项
                  {hasUnresolvedDeletes && (
                    <span className="tag tag-status-warn" style={{ marginLeft: 6 }}>
                      {unresolved.unresolvedDeleteIds.length} 项删除冲突未确认
                    </span>
                  )}
                  {unresolved.unresolvedFieldKeys.length > 0 && (
                    <span className="tag" style={{ marginLeft: 6 }}>
                      {unresolved.unresolvedFieldKeys.length} 处字段未显式选择（默认留本机）
                    </span>
                  )}
                </p>
              </div>

              {analysis.autoMergedItems.length > 0 && (
                <div className="sync-automerge-box">
                  <strong>已自动无损合并（不同字段改动均保留）：</strong>
                  <ul>
                    {analysis.autoMergedItems.map((entry) => (
                      <li key={entry.id}>
                        {entry.label}：{entry.autoMergedFields.join("、")}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {analysis.deleteConflicts.length > 0 && (
                <ul className="sync-conflict-list">
                  {analysis.deleteConflicts.map((dc) => {
                    const pick = syncDeleteDecisions[dc.id];
                    return (
                      <li key={`del-${dc.id}`} className="sync-conflict-item">
                        <div>
                          <strong>
                            删除冲突 · {dc.label}
                            {!pick && (
                              <span className="tag tag-status-warn" style={{ marginLeft: 6 }}>
                                待选择
                              </span>
                            )}
                          </strong>
                          <div className="subtle-meta">
                            {dc.deletedSide === "remote"
                              ? "云端已删除，本机有修改（必须手动选择）"
                              : "本机已删除，云端有修改（必须手动选择）"}
                          </div>
                        </div>
                        <div className="pill-filter-row">
                          <button
                            type="button"
                            className={`pill-btn ${pick === "keep" ? "active" : ""}`}
                            onClick={() =>
                              setSyncDeleteDecisions((prev) => ({ ...prev, [dc.id]: "keep" }))
                            }
                          >
                            保留记录
                          </button>
                          <button
                            type="button"
                            className={`pill-btn ${pick === "delete" ? "active" : ""}`}
                            onClick={() =>
                              setSyncDeleteDecisions((prev) => ({ ...prev, [dc.id]: "delete" }))
                            }
                          >
                            确认删除
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {analysis.conflicts.length > 0 && (
                <ul className="sync-conflict-list">
                  {analysis.conflicts.map((cf) => (
                    <li key={cf.id} className="sync-conflict-item sync-conflict-item-col">
                      <div>
                        <strong>{cf.label}</strong>
                        {cf.autoMergedFields.length > 0 && (
                          <div className="subtle-meta">
                            已自动保留：{cf.autoMergedFields.join("、")}
                          </div>
                        )}
                      </div>
                      <div className="sync-field-conflicts">
                        {cf.fieldConflicts.map((fc) => {
                          const dKey = `${cf.id}::${fc.key}`;
                          const explicitPick = syncDecisions[dKey];
                          const pick = explicitPick ?? "local";
                          return (
                            <div key={dKey} className="sync-field-row">
                              <div className="sync-field-values">
                                <strong>
                                  {fc.label}
                                  {!explicitPick && (
                                    <em className="field-source-chip">待确认·暂留本机</em>
                                  )}
                                </strong>
                                <span className="subtle-meta">
                                  本机：{fc.localDisplay} | 云端：{fc.remoteDisplay}
                                </span>
                              </div>
                              <div className="pill-filter-row">
                                <button
                                  type="button"
                                  className={`pill-btn ${pick === "local" ? "active" : ""}`}
                                  onClick={() =>
                                    setSyncDecisions((prev) => ({ ...prev, [dKey]: "local" }))
                                  }
                                >
                                  留本机
                                </button>
                                <button
                                  type="button"
                                  className={`pill-btn ${pick === "remote" ? "active" : ""}`}
                                  onClick={() =>
                                    setSyncDecisions((prev) => ({ ...prev, [dKey]: "remote" }))
                                  }
                                >
                                  用云端
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              <div className="sync-bar-controls">
                <button
                  type="button"
                  className="primary-button"
                  disabled={syncBusy || hasUnresolvedDeletes}
                  title={hasUnresolvedDeletes ? "请先确认所有删除冲突" : undefined}
                  onClick={() => {
                    if (hasUnresolvedDeletes) {
                      notify("请先逐项确认所有删除冲突后再提交合并");
                      return;
                    }
                    const merged = applyThreeWaySyncMerge(
                      analysis,
                      syncDecisions,
                      syncDeleteDecisions,
                    );
                    void pushToCloud({
                      overrideItems: merged,
                      overrideExpectedVersion: syncConflict.remoteVersion,
                    });
                  }}
                >
                  合并并提交到云端（乐观锁）
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={hasUnresolvedDeletes}
                  title={hasUnresolvedDeletes ? "请先确认所有删除冲突" : undefined}
                  onClick={() => {
                    if (hasUnresolvedDeletes) {
                      notify("请先逐项确认所有删除冲突后再应用到本地");
                      return;
                    }
                    const merged = applyThreeWaySyncMerge(
                      analysis,
                      syncDecisions,
                      syncDeleteDecisions,
                    );
                    replaceItems(merged);
                    // 关键修复：版本号与共同基线同步推进为云端 remoteItems（保留未上传本地改动）
                    writeStoredSyncBase(syncConflict.remoteItems);
                    setSyncVersion(syncConflict.remoteVersion);
                    setSyncConflict(null);
                    setSyncDecisions({});
                    setSyncDeleteDecisions({});
                    notify(
                      `仅在本地应用合并结果（共 ${merged.length} 项），基线已对齐至 v${syncConflict.remoteVersion}，稍后可再上传云端`,
                    );
                  }}
                >
                  仅应用到本地
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    replaceItems(syncConflict.remoteItems);
                    writeStoredSyncBase(syncConflict.remoteItems);
                    setSyncVersion(syncConflict.remoteVersion);
                    setSyncConflict(null);
                    setSyncDecisions({});
                    setSyncDeleteDecisions({});
                    notify(
                      `已拉取云端 v${syncConflict.remoteVersion} 覆盖本地（${syncConflict.remoteItems.length} 项）`,
                    );
                  }}
                >
                  全部用云端覆盖
                </button>
                <button
                  type="button"
                  className="danger-btn outline"
                  disabled={syncBusy}
                  onClick={() => void pushToCloud({ force: true })}
                >
                  强制上传覆盖云端
                </button>
              </div>
            </div>
          );
        })()}
      </section>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        onChange={(event) => void handleImportJson(event)}
      />

      {items.length === 0 ? (
        <div className="empty-state">
          <div className="empty-mark">☆</div>
          <h3>还没有关注任何院系或申请项目</h3>
          <p>
            前往首页「院校导航」收藏目标学院，或点击「+ 添加申请」录入自定义院校/课题组。也可以输入上方同步码拉取或导入 JSON 备份。
          </p>
          <div className="empty-actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => setShowCustomModal(true)}
            >
              + 自定义添加申请
            </button>
            <Link href="/" className="secondary-button">
              去院校导航收藏院系 →
            </Link>
            <button
              type="button"
              className="secondary-button"
              onClick={() => fileInputRef.current?.click()}
            >
              导入 JSON 备份
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 通用材料准备中心（独立于单项目提交状态，可展开核对） */}
          <SharedMaterialsDrawer
            items={items}
            onApplyTemplate={(itemId, labels) => applyMaterialTemplate(itemId, labels)}
          />

          {/* 视图切换 + 统一导出操作条 */}
          <div className="workbench-view-bar">
            <div className="pill-filter-row" role="tablist" aria-label="工作台视图切换">
              {VIEW_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={viewMode === tab.key}
                  className={`pill-btn ${viewMode === tab.key ? "active" : ""}`}
                  onClick={() => setViewMode(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="workbench-export-actions">
              {activeSelectedIds.size === 1 && (
                <span className="subtle-meta">再选 1 项可对比</span>
              )}
              {activeSelectedIds.size > 5 && (
                <span className="status-strip-danger" style={{ fontSize: "12.5px" }}>
                  最多同时对比 5 项（当前 {activeSelectedIds.size}）
                </span>
              )}
              {activeSelectedIds.size >= 2 && (
                <button
                  type="button"
                  className="primary-button compact-btn"
                  disabled={activeSelectedIds.size > 5}
                  onClick={() => setShowCompareModal(true)}
                  title="对比已勾选的 2–5 个院系（关闭弹窗保留选择）"
                >
                  对比选中 ({activeSelectedIds.size})
                </button>
              )}
            </div>
          </div>

          {/* 共享筛选条（表格 / 看板 / 卡片视图展示；总览与月历基于全量数据） */}
          {(viewMode === "table" || viewMode === "kanban" || viewMode === "cards") && (
            <div className="toolbar-card coverage-toolbar saved-toolbar-v2">
              <div className="toolbar-filters saved-actions-row">
                <input
                  type="search"
                  className="toolbar-search"
                  placeholder="搜学校、简称、学院或备注（如：中科大、清华计算机）"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  aria-label="筛选已关注院系"
                />
              </div>

              <SearchDisambigHint
                matches={ambiguousMatches}
                remainderTokens={parsedKeyword?.remainderTokens ?? []}
                onSelect={(next) => setKeyword(next)}
              />

              <div className="pill-filter-row" role="tablist" aria-label="状态筛选">
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterMode === "all"}
                  className={`pill-btn ${filterMode === "all" ? "active" : ""}`}
                  onClick={() => setFilterMode("all")}
                >
                  全部 ({items.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterMode === "urgent"}
                  className={`pill-btn ${filterMode === "urgent" ? "active" : ""}`}
                  onClick={() => setFilterMode("urgent")}
                >
                  7天内截止 ({stats.urgent})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterMode === "unchecked"}
                  className={`pill-btn ${filterMode === "unchecked" ? "active" : ""}`}
                  onClick={() => setFilterMode("unchecked")}
                >
                  今日待巡检 ({Math.max(0, items.length - stats.checked)})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterMode === "stale"}
                  className={`pill-btn ${filterMode === "stale" ? "active" : ""}`}
                  onClick={() => setFilterMode("stale")}
                >
                  超3天未巡检 ({stats.stale})
                </button>
              </div>

              <details className="saved-more-filters">
                <summary>
                  更多筛选与工具
                  {(tierFilter !== "all" ||
                  statusFilter !== "all" ||
                  admissionYearFilter !== "all" ||
                  groupBySchool
                    ? `（已选 ${
                        (tierFilter !== "all" ? 1 : 0) +
                        (statusFilter !== "all" ? 1 : 0) +
                        (admissionYearFilter !== "all" ? 1 : 0) +
                        (groupBySchool ? 1 : 0)
                      } 项）`
                    : "")}
                </summary>
                <div className="saved-more-filters-body">
                  <div className="pill-filter-row" aria-label="梯队与进度筛选">
                    <button
                      type="button"
                      className={`toggle-chip ${tierFilter === "all" ? "active" : ""}`}
                      onClick={() => setTierFilter("all")}
                    >
                      全部梯队
                    </button>
                    {TIER_TAGS.map((t) => (
                      <button
                        key={t.value || "none"}
                        type="button"
                        className={`toggle-chip ${tierFilter === t.value ? "active" : ""}`}
                        onClick={() => setTierFilter(t.value)}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <div className="saved-more-controls-row">
                    <select
                      className="tier-select"
                      value={statusFilter}
                      onChange={(event) =>
                        setStatusFilter(event.target.value as "all" | AppStatus)
                      }
                      aria-label="按申请进度筛选"
                    >
                      <option value="all">进度：全部</option>
                      {ALLOWED_APP_STATUSES.map((st) => (
                        <option key={st || "empty"} value={st}>
                          进度：{st || "未设置"}
                        </option>
                      ))}
                    </select>
                    <select
                      className="tier-select"
                      value={admissionYearFilter}
                      onChange={(event) => setAdmissionYearFilter(event.target.value)}
                      aria-label="按入学年份筛选"
                    >
                      <option value="all">入学年份：全部</option>
                      {Array.from(
                        new Set(items.map((i) => i.admissionYear).filter((y): y is string => Boolean(y))),
                      )
                        .sort()
                        .map((yr) => (
                          <option key={yr} value={yr}>
                            {yr} 入学
                          </option>
                        ))}
                    </select>
                    {viewMode === "cards" && (
                      <button
                        type="button"
                        className={`toggle-chip ${groupBySchool ? "active" : ""}`}
                        onClick={() => setGroupBySchool((v) => !v)}
                      >
                        按学校分组
                      </button>
                    )}
                    <button
                      type="button"
                      className="secondary-button compact-btn"
                      onClick={() => void copyUncheckedUrls()}
                    >
                      复制待查官网链接
                    </button>
                  </div>
                </div>
              </details>
            </div>
          )}

          {/* 五视图主体 */}
          {viewMode === "overview" ? (
            <OverviewPanel
              items={items}
              todayKey={todayKey}
              conflicts={conflicts}
              onJumpEdit={jumpToCardEdit}
              onSwitchView={(v) => setViewMode(v)}
              onStartApplication={(id) => {
                startApplication(id);
                notify("已转为正式申请（准备材料）");
              }}
            />
          ) : viewMode === "calendar" ? (
            <CalendarPanel
              items={items}
              todayKey={todayKey}
              conflicts={conflicts}
              selectedIds={activeSelectedIds}
              onUpdateDate={(id, patch) => {
                updateTracker(id, patch);
                notify("已更新日程日期");
              }}
              onExportIcs={handleExportIcs}
              onJumpEdit={jumpToCardEdit}
            />
          ) : visible.length === 0 ? (
            <div className="empty-state">
              <div className="empty-mark">✓</div>
              <h3>没有符合当前筛选条件的申请项</h3>
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setFilterMode("all");
                  setTierFilter("all");
                  setStatusFilter("all");
                  setKeyword("");
                }}
              >
                查看全部申请
              </button>
            </div>
          ) : viewMode === "table" ? (
            <TablePanel
              items={visible}
              todayKey={todayKey}
              conflicts={conflicts}
              selectedIds={activeSelectedIds}
              onToggleSelect={toggleSelect}
              onToggleSelectAll={toggleSelectAll}
              onUpdateTier={updateTierTag}
              onUpdateTracker={updateTracker}
              onDuplicateBatch={handleDuplicateBatch}
              onStartApplication={(id) => {
                startApplication(id);
                notify("已转为正式申请（准备材料）");
              }}
              onOpenDetail={jumpToCardEdit}
              onRemove={(id) => {
                removeFollow(id);
                notify("已移除该申请项");
              }}
              onBatchStatus={(ids, st) => {
                batchUpdateStatus(ids, st);
                notify(`已将 ${ids.length} 项批量更新为「${st}」`);
              }}
              onBatchRemove={(ids) => {
                removeMany(ids);
                setSelectedIds(new Set());
                notify(`已批量移除 ${ids.length} 项`);
              }}
              onOpenCompare={() => setShowCompareModal(true)}
            />
          ) : viewMode === "kanban" ? (
            <KanbanPanel
              items={visible}
              todayKey={todayKey}
              conflicts={conflicts}
              onChangeStatus={(id, st) => {
                updateTracker(id, { appStatus: st });
                notify(`状态已更新为「${st || "待关注"}」`);
              }}
              onJumpEdit={jumpToCardEdit}
            />
          ) : groupedVisible ? (
            <div className="grouped-schools-wrap">
              {groupedVisible.map((grp) => (
                <section key={grp.institutionId} className="group-school-block">
                  <div className="group-school-head">
                    <SchoolEmblem
                      institutionId={grp.institutionId}
                      name={grp.schoolName}
                      size={28}
                      priority
                    />
                    <strong>
                      {grp.institutionId === "custom"
                        ? "自定义"
                        : grp.institutionId}{" "}
                      {grp.schoolName}
                    </strong>
                    <span className="subtle-meta">{grp.rows.length} 项</span>
                  </div>
                  <div className="app-cards-list">{grp.rows.map(renderCard)}</div>
                </section>
              ))}
            </div>
          ) : (
            <div className="app-cards-list">{visible.map(renderCard)}</div>
          )}
        </>
      )}

      {showCustomModal && (
        <CustomAppModal
          onSubmit={(entry) => {
            const res = addApplication(entry);
            setExpandedIds((prev) => ({ ...prev, [res.id]: true }));
            notify(
              res.created
                ? `已添加申请：${entry.schoolName} · ${entry.unitName}`
                : `已存在相同记录，已为你展开：${entry.schoolName}`,
            );
          }}
          onClose={() => setShowCustomModal(false)}
        />
      )}

      {showCompareModal && compareItems.length >= 2 && (
        <CompareModal
          items={compareItems}
          todayKey={todayKey}
          conflicts={conflicts}
          onClose={() => setShowCompareModal(false)}
        />
      )}
    </section>
  );
}
