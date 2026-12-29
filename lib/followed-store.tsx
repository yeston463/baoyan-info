"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { toBeijingDateKey } from "./domain";
import type { AppStatus, MaterialKey } from "./validation";

export type FollowTierTag = "" | "冲刺" | "稳妥" | "保底";

export type FollowedCollegeItem = {
  id: string;
  institutionId: string;
  schoolName: string;
  moe211?: boolean;
  moe985: boolean;
  doubleFirstClass?: boolean;
  added2025?: boolean;
  campusName: string;
  unitName: string;
  unitType: string;
  isTuimianColumn: boolean;
  url: string;
  note: string;
  tierTag?: FollowTierTag;
  appStatus?: AppStatus;
  personalDeadline?: string;
  interviewDate?: string;
  portalNote?: string;
  materials?: Partial<Record<MaterialKey, boolean>>;
  lastCheckedDate: string | null;
  savedAt: string;
};

const STORAGE_KEY = "baoyan-info.followed-colleges.v1";
const SYNC_CODE_STORAGE_KEY = "baoyan-info.sync-code.v1";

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

  const removeFollow = useCallback((id: string) => {
    writeItems(readSnapshot().filter((item) => item.id !== id));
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
    writeItems(
      readSnapshot().map((item) => (item.id === id ? { ...item, note } : item)),
    );
  }, []);

  const updateTierTag = useCallback((id: string, tierTag: FollowTierTag) => {
    writeItems(
      readSnapshot().map((item) => (item.id === id ? { ...item, tierTag } : item)),
    );
  }, []);

  const updateTracker = useCallback(
    (
      id: string,
      patch: Partial<
        Pick<
          FollowedCollegeItem,
          "appStatus" | "personalDeadline" | "interviewDate" | "portalNote"
        >
      >,
    ) => {
      writeItems(
        readSnapshot().map((item) =>
          item.id === id ? { ...item, ...patch } : item,
        ),
      );
    },
    [],
  );

  const toggleMaterial = useCallback((id: string, key: MaterialKey) => {
    writeItems(
      readSnapshot().map((item) => {
        if (item.id !== id) return item;
        const nextMat = { ...(item.materials ?? {}) };
        nextMat[key] = !nextMat[key];
        return { ...item, materials: nextMat };
      }),
    );
  }, []);

  const replaceItems = useCallback((nextItems: FollowedCollegeItem[]) => {
    writeItems(nextItems);
  }, []);

  const importItems = useCallback((rawList: unknown): { added: number; skipped: number } => {
    if (!Array.isArray(rawList)) return { added: 0, skipped: 0 };
    const current = readSnapshot();
    const seen = new Set(current.map((item) => item.id));
    const validAdditions: FollowedCollegeItem[] = [];
    let skipped = 0;

    for (const candidate of rawList) {
      if (!candidate || typeof candidate !== "object") {
        skipped += 1;
        continue;
      }
      const c = candidate as Partial<FollowedCollegeItem>;
      if (
        typeof c.id !== "string" ||
        !c.id ||
        typeof c.institutionId !== "string" ||
        typeof c.schoolName !== "string" ||
        typeof c.unitName !== "string" ||
        typeof c.url !== "string" ||
        !/^https?:\/\//.test(c.url) ||
        seen.has(c.id)
      ) {
        skipped += 1;
        continue;
      }
      seen.add(c.id);
      const tierTag: FollowTierTag =
        c.tierTag === "冲刺" || c.tierTag === "稳妥" || c.tierTag === "保底"
          ? c.tierTag
          : "";
      validAdditions.push({
        id: c.id,
        institutionId: c.institutionId,
        schoolName: c.schoolName,
        moe211: typeof c.moe211 === "boolean" ? c.moe211 : undefined,
        moe985: Boolean(c.moe985),
        doubleFirstClass:
          typeof c.doubleFirstClass === "boolean" ? c.doubleFirstClass : undefined,
        added2025: typeof c.added2025 === "boolean" ? c.added2025 : undefined,
        campusName: typeof c.campusName === "string" ? c.campusName : "校本部",
        unitName: c.unitName,
        unitType: typeof c.unitType === "string" ? c.unitType : "college",
        isTuimianColumn: Boolean(c.isTuimianColumn),
        url: c.url,
        note: typeof c.note === "string" ? c.note : "",
        tierTag,
        appStatus: typeof c.appStatus === "string" ? (c.appStatus as AppStatus) : "",
        personalDeadline:
          typeof c.personalDeadline === "string" ? c.personalDeadline : undefined,
        interviewDate:
          typeof c.interviewDate === "string" ? c.interviewDate : undefined,
        portalNote: typeof c.portalNote === "string" ? c.portalNote : "",
        materials:
          c.materials && typeof c.materials === "object" ? c.materials : {},
        lastCheckedDate: typeof c.lastCheckedDate === "string" ? c.lastCheckedDate : null,
        savedAt:
          typeof c.savedAt === "string" ? c.savedAt : new Date().toISOString(),
      });
    }

    if (validAdditions.length > 0) {
      writeItems([...validAdditions, ...current]);
    }
    return { added: validAdditions.length, skipped };
  }, []);

  const clearAll = useCallback(() => {
    writeItems([]);
  }, []);

  return {
    items,
    count: items.length,
    isFollowed,
    toggleFollow,
    removeFollow,
    toggleCheckedToday,
    updateNote,
    updateTierTag,
    updateTracker,
    toggleMaterial,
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
