"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  buildAnnouncementSourceKey,
  findApplicationsByProgramId,
  matchApplicationBySource,
  normalizeSourceUrl,
} from "./application-match";
import { toBeijingDateKey } from "./domain";
import {
  type AppStatus,
  CUSTOM_MATERIAL_LABEL_MAX,
  CUSTOM_MATERIALS_MAX,
  type CustomMaterialItem,
  type FollowTierTag,
  type FollowedCollegeItem,
  type MaterialKey,
  sanitizeFollowedList,
} from "./validation";

export type { FollowTierTag, FollowedCollegeItem };
export { buildAnnouncementSourceKey, normalizeSourceUrl };

const STORAGE_KEY = "baoyan-info.followed-colleges.v1";
const SYNC_CODE_STORAGE_KEY = "baoyan-info.sync-code.v1";
const SYNC_VERSION_STORAGE_KEY = "baoyan-info.sync-version.v1";
const SYNC_BASE_STORAGE_KEY = "baoyan-info.sync-base.v1";
const VIEW_STORAGE_KEY = "baoyan-info.saved-view.v1";

let cachedRaw: string | null = null;
let cachedItems: FollowedCollegeItem[] = [];
const EMPTY_ITEMS: FollowedCollegeItem[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function readSnapshot(): FollowedCollegeItem[] {
  if (typeof window === "undefined") return EMPTY_ITEMS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedItems;
    cachedRaw = raw;
    if (!raw) {
      cachedItems = EMPTY_ITEMS;
      return cachedItems;
    }
    const parsed = JSON.parse(raw);
    cachedItems = Array.isArray(parsed) ? (parsed as FollowedCollegeItem[]) : EMPTY_ITEMS;
    return cachedItems;
  } catch {
    return EMPTY_ITEMS;
  }
}

function getServerSnapshot(): FollowedCollegeItem[] {
  return EMPTY_ITEMS;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      cachedRaw = null;
      emit();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function writeItems(next: FollowedCollegeItem[]) {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(next);
  cachedRaw = serialized;
  cachedItems = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // 忽略隐私模式配额限制
  }
  emit();
}

export function useFollowedColleges() {
  const items = useSyncExternalStore(subscribe, readSnapshot, getServerSnapshot);

  const idSet = useMemo(() => new Set(items.map((item) => item.id)), [items]);

  const isFollowed = useCallback((id: string) => idSet.has(id), [idSet]);

  const toggleFollow = useCallback(
    (
      entry: Omit<FollowedCollegeItem, "note" | "lastCheckedDate" | "savedAt">,
    ): boolean => {
      const current = readSnapshot();
      if (current.some((item) => item.id === entry.id)) {
        writeItems(current.filter((item) => item.id !== entry.id));
        return false;
      }
      writeItems([
        {
          ...entry,
          appStatus: entry.appStatus ?? "待关注",
          note: "",
          lastCheckedDate: null,
          savedAt: new Date().toISOString(),
        },
        ...current,
      ]);
      return true;
    },
    [],
  );

  const findBySource = useCallback(
    (
      institutionId: string,
      url: string,
      sourceKey?: string,
      entryId?: string,
    ): FollowedCollegeItem | undefined =>
      matchApplicationBySource(items, {
        entryId,
        institutionId,
        url,
        sourceKey,
      }),
    [items],
  );

  const findAllByProgramId = useCallback(
    (programId: string): FollowedCollegeItem[] =>
      findApplicationsByProgramId(items, programId),
    [items],
  );

  const upsertImportedApplication = useCallback(
    (nextItem: FollowedCollegeItem): { id: string; created: boolean } => {
      const current = readSnapshot();
      const idx = current.findIndex((i) => i.id === nextItem.id);
      if (idx >= 0) {
        const updated = [...current];
        updated[idx] = nextItem;
        writeItems(updated);
        return { id: nextItem.id, created: false };
      }
      writeItems([nextItem, ...current]);
      return { id: nextItem.id, created: true };
    },
    [],
  );

  const addApplication = useCallback(
    (
      entry: Omit<FollowedCollegeItem, "lastCheckedDate" | "savedAt">,
    ): { id: string; created: boolean } => {
      const current = readSnapshot();
      const existing = matchApplicationBySource(current, {
        entryId: entry.id,
        institutionId: entry.institutionId,
        url: entry.url,
        sourceKey: entry.sourceKey,
      });

      if (existing) {
        return { id: existing.id, created: false };
      }

      writeItems([
        {
          ...entry,
          appStatus: entry.appStatus ?? "待关注",
          lastCheckedDate: null,
          savedAt: new Date().toISOString(),
        },
        ...current,
      ]);
      return { id: entry.id, created: true };
    },
    [],
  );

  const attachRelatedAnnouncement = useCallback(
    (targetId: string, ref: { title: string; url: string }): boolean => {
      const normUrl = normalizeSourceUrl(ref.url);
      if (!normUrl) return false;
      let attached = false;
      writeItems(
        readSnapshot().map((item) => {
          if (item.id !== targetId) return item;
          const prev = item.relatedLinks ?? [];
          if (prev.some((l) => normalizeSourceUrl(l.url) === normUrl)) {
            return item;
          }
          attached = true;
          return {
            ...item,
            relatedLinks: [
              ...prev,
              {
                title: ref.title.trim().slice(0, 200) || "相关公告",
                url: ref.url.trim(),
                addedAt: new Date().toISOString(),
              },
            ],
          };
        }),
      );
      return attached;
    },
    [],
  );

  const startApplication = useCallback((id: string) => {
    writeItems(
      readSnapshot().map((item) =>
        item.id === id && (!item.appStatus || item.appStatus === "待关注")
          ? { ...item, appStatus: "准备材料" }
          : item,
      ),
    );
  }, []);

  const duplicateAsBatch = useCallback((sourceId: string, batchLabel: string): string | null => {
    const current = readSnapshot();
    const src = current.find((i) => i.id === sourceId);
    if (!src) return null;
    const baseId = src.id.split("::b-")[0];
    const newId = `${baseId}::b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const nowIso = new Date().toISOString();
    const clone: FollowedCollegeItem = {
      ...src,
      id: newId,
      sourceKey: src.sourceProgramId ? src.sourceKey : undefined,
      sourceBatchId: undefined,
      sourceBatchLabel: undefined,
      importedAt: undefined,
      importedFields: undefined,
      isReferenceOnly: undefined,
      isTemplate: undefined,
      fieldSources: undefined,
      relatedLinks: undefined,
      batchLabel: batchLabel.trim() || "新批次",
      appStatus: "待关注",
      personalDeadline: undefined,
      personalDeadlineTime: undefined,
      materialDeadlineDate: undefined,
      examDate: undefined,
      interviewDate: undefined,
      interviewTime: undefined,
      materials: {},
      skippedMaterials: [],
      customMaterials: (src.customMaterials ?? []).map((cm) => ({
        ...cm,
        done: false,
        skipped: false,
      })),
      lastCheckedDate: null,
      savedAt: nowIso,
      updatedAt: nowIso,
    };
    writeItems([clone, ...current]);
    return newId;
  }, []);

  const removeFollow = useCallback((id: string) => {
    writeItems(readSnapshot().filter((item) => item.id !== id));
  }, []);

  const removeMany = useCallback((ids: string[]) => {
    const rm = new Set(ids);
    writeItems(readSnapshot().filter((item) => !rm.has(item.id)));
  }, []);

  const toggleCheckedToday = useCallback((id: string) => {
    const todayKey = toBeijingDateKey(new Date());
    writeItems(
      readSnapshot().map((item) =>
        item.id === id
          ? {
              ...item,
              lastCheckedDate: item.lastCheckedDate === todayKey ? null : todayKey,
            }
          : item,
      ),
    );
  }, []);

  const updateNote = useCallback((id: string, note: string) => {
    const nowIso = new Date().toISOString();
    writeItems(
      readSnapshot().map((item) =>
        item.id === id ? { ...item, note, updatedAt: nowIso } : item,
      ),
    );
  }, []);

  const updateTierTag = useCallback((id: string, tierTag: FollowTierTag) => {
    const nowIso = new Date().toISOString();
    writeItems(
      readSnapshot().map((item) =>
        item.id === id ? { ...item, tierTag, updatedAt: nowIso } : item,
      ),
    );
  }, []);

  const updateTracker = useCallback(
    (
      id: string,
      patch: Partial<
        Pick<
          FollowedCollegeItem,
          | "appStatus"
          | "batchLabel"
          | "personalDeadline"
          | "personalDeadlineTime"
          | "materialDeadlineDate"
          | "announcementYear"
          | "activityYear"
          | "admissionYear"
          | "graduationCohort"
          | "examDate"
          | "interviewDate"
          | "interviewTime"
          | "portalNote"
          | "isReferenceOnly"
        >
      >,
    ) => {
      const nowIso = new Date().toISOString();
      writeItems(
        readSnapshot().map((item) => {
          if (item.id !== id) return item;
          const nextSources = { ...(item.fieldSources ?? {}) };
          if ("personalDeadline" in patch) nextSources.personalDeadline = "manual";
          if ("materialDeadlineDate" in patch) nextSources.materialDeadlineDate = "manual";
          if ("examDate" in patch) nextSources.examDate = "manual";
          if ("interviewDate" in patch) nextSources.interviewDate = "manual";
          return {
            ...item,
            ...patch,
            fieldSources: Object.keys(nextSources).length > 0 ? nextSources : item.fieldSources,
            updatedAt: nowIso,
          };
        }),
      );
    },
    [],
  );

  const batchUpdateStatus = useCallback((ids: string[], appStatus: AppStatus) => {
    const target = new Set(ids);
    writeItems(
      readSnapshot().map((item) =>
        target.has(item.id) ? { ...item, appStatus } : item,
      ),
    );
  }, []);

  const toggleMaterial = useCallback((id: string, key: MaterialKey) => {
    const nowIso = new Date().toISOString();
    writeItems(
      readSnapshot().map((item) => {
        if (item.id !== id) return item;
        const nextMat = { ...(item.materials ?? {}) };
        nextMat[key] = !nextMat[key];
        return { ...item, materials: nextMat, updatedAt: nowIso };
      }),
    );
  }, []);

  const toggleMaterialSkipped = useCallback((id: string, key: MaterialKey) => {
    const nowIso = new Date().toISOString();
    writeItems(
      readSnapshot().map((item) => {
        if (item.id !== id) return item;
        const prev = new Set<MaterialKey>(item.skippedMaterials ?? []);
        if (prev.has(key)) prev.delete(key);
        else prev.add(key);
        return { ...item, skippedMaterials: Array.from(prev), updatedAt: nowIso };
      }),
    );
  }, []);

  const enableGeneralTemplate = useCallback((id: string, enabled: boolean) => {
    const nowIso = new Date().toISOString();
    writeItems(
      readSnapshot().map((item) =>
        item.id === id
          ? {
              ...item,
              generalTemplateEnabled: enabled,
              materialMode: enabled ? "general_template" : "explicit_official",
              updatedAt: nowIso,
            }
          : item,
      ),
    );
  }, []);

  const toggleCustomMaterialApplicable = useCallback(
    (id: string, customId: string) => {
      const nowIso = new Date().toISOString();
      writeItems(
        readSnapshot().map((item) => {
          if (item.id !== id) return item;
          return {
            ...item,
            updatedAt: nowIso,
            customMaterials: (item.customMaterials ?? []).map((m) =>
              m.id === customId
                ? {
                    ...m,
                    applicable: m.applicable === true ? false : true,
                  }
                : m,
            ),
          };
        }),
      );
    },
    [],
  );

  const toggleCustomMaterialSkipped = useCallback(
    (id: string, customId: string) => {
      const nowIso = new Date().toISOString();
      writeItems(
        readSnapshot().map((item) => {
          if (item.id !== id) return item;
          return {
            ...item,
            updatedAt: nowIso,
            customMaterials: (item.customMaterials ?? []).map((m) =>
              m.id === customId ? { ...m, skipped: !m.skipped } : m,
            ),
          };
        }),
      );
    },
    [],
  );

  const applyCatalogFieldUpdates = useCallback(
    (
      id: string,
      patch: Partial<FollowedCollegeItem>,
      snapshotPatch: Partial<NonNullable<FollowedCollegeItem["importedSnapshot"]>>,
      addRequiredMaterials?: string[],
    ) => {
      const nowIso = new Date().toISOString();
      writeItems(
        readSnapshot().map((item) => {
          if (item.id !== id) return item;
          const prevCustom = [...(item.customMaterials ?? [])];
          const existingLabels = new Set(prevCustom.map((c) => c.label.trim().toLowerCase()));
          for (const rawLabel of addRequiredMaterials ?? []) {
            const clean = rawLabel.trim().slice(0, CUSTOM_MATERIAL_LABEL_MAX);
            if (!clean || existingLabels.has(clean.toLowerCase())) continue;
            if (prevCustom.length >= CUSTOM_MATERIALS_MAX) break;
            existingLabels.add(clean.toLowerCase());
            prevCustom.push({
              id: `cat-${Date.now().toString(36).slice(-4)}-${prevCustom.length}`,
              label: clean,
              done: false,
              skipped: false,
              requirement: "required",
              originalText: clean,
              source: "imported",
            });
          }
          const nextSources = { ...(item.fieldSources ?? {}) };
          if ("personalDeadline" in patch) nextSources.personalDeadline = "imported";
          if ("materialDeadlineDate" in patch) nextSources.materialDeadlineDate = "imported";
          if ("interviewDate" in patch) nextSources.interviewDate = "imported";
          return {
            ...item,
            ...patch,
            customMaterials: prevCustom,
            fieldSources: Object.keys(nextSources).length > 0 ? nextSources : item.fieldSources,
            importedSnapshot: {
              ...(item.importedSnapshot ?? {}),
              ...snapshotPatch,
            },
            updatedAt: nowIso,
          };
        }),
      );
    },
    [],
  );

  const addCustomMaterial = useCallback(
    (id: string, label: string): { added: boolean; reason?: string } => {
      const clean = label.trim();
      if (!clean) return { added: false, reason: "材料名称不能为空" };
      if (clean.length > CUSTOM_MATERIAL_LABEL_MAX) {
        return { added: false, reason: `材料名称不能超过 ${CUSTOM_MATERIAL_LABEL_MAX} 字` };
      }
      let result: { added: boolean; reason?: string } = { added: false };
      const nowIso = new Date().toISOString();
      writeItems(
        readSnapshot().map((item) => {
          if (item.id !== id) return item;
          const prev = item.customMaterials ?? [];
          if (prev.length >= CUSTOM_MATERIALS_MAX) {
            result = { added: false, reason: `已达 ${CUSTOM_MATERIALS_MAX} 项上限` };
            return item;
          }
          if (prev.some((m) => m.label === clean)) {
            result = { added: false, reason: "已存在同名材料" };
            return item;
          }
          result = { added: true };
          return {
            ...item,
            updatedAt: nowIso,
            customMaterials: [
              ...prev,
              {
                id: `cm-${Date.now().toString(36)}-${prev.length}`,
                label: clean,
                done: false,
                source: "manual",
              },
            ],
          };
        }),
      );
      return result;
    },
    [],
  );

  const toggleCustomMaterial = useCallback((id: string, customId: string) => {
    const nowIso = new Date().toISOString();
    writeItems(
      readSnapshot().map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          updatedAt: nowIso,
          customMaterials: (item.customMaterials ?? []).map((m) =>
            m.id === customId ? { ...m, done: !m.done } : m,
          ),
        };
      }),
    );
  }, []);

  const removeCustomMaterial = useCallback((id: string, customId: string) => {
    const nowIso = new Date().toISOString();
    writeItems(
      readSnapshot().map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          updatedAt: nowIso,
          customMaterials: (item.customMaterials ?? []).filter((m) => m.id !== customId),
        };
      }),
    );
  }, []);

  const applyMaterialTemplate = useCallback((id: string, labels: string[]) => {
    const nowIso = new Date().toISOString();
    writeItems(
      readSnapshot().map((item) => {
        if (item.id !== id) return item;
        const prev = item.customMaterials ?? [];
        const existing = new Set(prev.map((m) => m.label));
        const additions: CustomMaterialItem[] = labels
          .filter((l) => l.trim() && !existing.has(l.trim()))
          .map((l, idx) => ({
            id: `cm-${Date.now().toString(36)}-${idx}`,
            label: l.trim(),
            done: false,
            source: "manual",
          }));
        if (additions.length === 0) return item;
        return { ...item, updatedAt: nowIso, customMaterials: [...prev, ...additions] };
      }),
    );
  }, []);

  const replaceItems = useCallback((nextItems: FollowedCollegeItem[]) => {
    writeItems(nextItems);
  }, []);

  const importItems = useCallback((rawList: unknown): { added: number; skipped: number } => {
    if (!Array.isArray(rawList)) return { added: 0, skipped: 0 };
    const sanitized = sanitizeFollowedList(rawList) as unknown as FollowedCollegeItem[];
    const current = readSnapshot();
    const seen = new Set(current.map((item) => item.id));
    const additions = sanitized.filter((item) => !seen.has(item.id));
    const skipped = rawList.length - additions.length;
    if (additions.length > 0) {
      writeItems([...additions, ...current]);
    }
    return { added: additions.length, skipped: Math.max(0, skipped) };
  }, []);

  const clearAll = useCallback(() => {
    writeItems([]);
  }, []);

  return {
    items,
    count: items.length,
    isFollowed,
    findBySource,
    findAllByProgramId,
    upsertImportedApplication,
    toggleFollow,
    addApplication,
    attachRelatedAnnouncement,
    startApplication,
    duplicateAsBatch,
    removeFollow,
    removeMany,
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
    clearAll,
  };
}

export function readStoredSyncCode(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(SYNC_CODE_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function writeStoredSyncCode(code: string): void {
  if (typeof window === "undefined") return;
  try {
    if (code) window.localStorage.setItem(SYNC_CODE_STORAGE_KEY, code);
    else window.localStorage.removeItem(SYNC_CODE_STORAGE_KEY);
  } catch {
    // 忽略隐私模式配额限制
  }
}

export function readStoredSyncVersion(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SYNC_VERSION_STORAGE_KEY);
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function writeStoredSyncVersion(version: number | null): void {
  if (typeof window === "undefined") return;
  try {
    if (version && version > 0) {
      window.localStorage.setItem(SYNC_VERSION_STORAGE_KEY, String(version));
    } else {
      window.localStorage.removeItem(SYNC_VERSION_STORAGE_KEY);
    }
  } catch {
    // 忽略隐私模式配额限制
  }
}

export function readStoredSyncBase(): FollowedCollegeItem[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SYNC_BASE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FollowedCollegeItem[]) : null;
  } catch {
    return null;
  }
}

export function writeStoredSyncBase(items: FollowedCollegeItem[] | null): void {
  if (typeof window === "undefined") return;
  try {
    if (items === null) {
      window.localStorage.removeItem(SYNC_BASE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SYNC_BASE_STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    // 忽略隐私模式配额限制
  }
}

export function readStoredViewMode(): string {
  if (typeof window === "undefined") return "overview";
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) || "overview";
  } catch {
    return "overview";
  }
}

export function writeStoredViewMode(view: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, view);
  } catch {
    // 忽略隐私模式配额限制
  }
}
