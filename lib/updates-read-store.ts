"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

const READ_STORAGE_KEY = "baoyan-info.read-updates.v1";
const BASELINE_STORAGE_KEY = "baoyan-info.updates-baseline.v1";
const LAST_VISIT_STORAGE_KEY = "baoyan-info.updates-last-visit.v1";
const MAX_STORED = 800;

type BaselineState = {
  initializedAt: string;
  baselineIds: string[];
};

const EMPTY_IDS: string[] = [];
const EMPTY_BASELINE: BaselineState = { initializedAt: "", baselineIds: [] };

let cachedReadRaw: string | null = null;
let cachedReadArr: string[] = EMPTY_IDS;
let cachedBaseRaw: string | null = null;
let cachedBase: BaselineState = EMPTY_BASELINE;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

function readIdsSnapshot(): string[] {
  if (typeof window === "undefined") return EMPTY_IDS;
  try {
    const raw = window.localStorage.getItem(READ_STORAGE_KEY);
    if (raw === cachedReadRaw) return cachedReadArr;
    cachedReadRaw = raw;
    if (!raw) {
      cachedReadArr = EMPTY_IDS;
      return cachedReadArr;
    }
    const parsed = JSON.parse(raw);
    cachedReadArr = Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : EMPTY_IDS;
    return cachedReadArr;
  } catch {
    return EMPTY_IDS;
  }
}

function readBaselineSnapshot(): BaselineState {
  if (typeof window === "undefined") return EMPTY_BASELINE;
  try {
    const raw = window.localStorage.getItem(BASELINE_STORAGE_KEY);
    if (raw === cachedBaseRaw) return cachedBase;
    cachedBaseRaw = raw;
    if (!raw) {
      cachedBase = EMPTY_BASELINE;
      return cachedBase;
    }
    const parsed = JSON.parse(raw) as Partial<BaselineState>;
    if (parsed && typeof parsed.initializedAt === "string" && Array.isArray(parsed.baselineIds)) {
      cachedBase = {
        initializedAt: parsed.initializedAt,
        baselineIds: parsed.baselineIds.filter((x): x is string => typeof x === "string"),
      };
      return cachedBase;
    }
    cachedBase = EMPTY_BASELINE;
    return cachedBase;
  } catch {
    return EMPTY_BASELINE;
  }
}

function readLastVisitSnapshot(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(LAST_VISIT_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeReadIds(next: string[]) {
  if (typeof window === "undefined") return;
  const trimmed = next.slice(0, MAX_STORED);
  const serialized = JSON.stringify(trimmed);
  cachedReadRaw = serialized;
  cachedReadArr = trimmed;
  try {
    window.localStorage.setItem(READ_STORAGE_KEY, serialized);
  } catch {
    // ignore
  }
  emit();
}

function writeBaseline(next: BaselineState) {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify({
    initializedAt: next.initializedAt,
    baselineIds: next.baselineIds.slice(0, MAX_STORED),
  });
  cachedBaseRaw = serialized;
  cachedBase = next;
  try {
    window.localStorage.setItem(BASELINE_STORAGE_KEY, serialized);
  } catch {
    // ignore
  }
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (
      e.key === READ_STORAGE_KEY ||
      e.key === BASELINE_STORAGE_KEY ||
      e.key === LAST_VISIT_STORAGE_KEY ||
      e.key === null
    ) {
      cachedReadRaw = null;
      cachedBaseRaw = null;
      emit();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useReadUpdates() {
  const readArr = useSyncExternalStore(subscribe, readIdsSnapshot, () => EMPTY_IDS);
  const baseline = useSyncExternalStore(subscribe, readBaselineSnapshot, () => EMPTY_BASELINE);
  const lastVisitAt = useSyncExternalStore(subscribe, readLastVisitSnapshot, () => "");

  const readIds = useMemo(() => new Set(readArr), [readArr]);
  const baselineIds = useMemo(() => new Set(baseline.baselineIds), [baseline.baselineIds]);

  const initBaselineIfNeeded = useCallback((currentIds: string[]) => {
    if (typeof window === "undefined" || currentIds.length === 0) return;
    const cur = readBaselineSnapshot();
    if (cur.initializedAt) return;
    // 首次访问自动建立历史库存基线，避免新用户一打开就收到 115 条历史未读与全站红点
    writeBaseline({
      initializedAt: new Date().toISOString(),
      baselineIds: currentIds,
    });
  }, []);

  const touchLastVisit = useCallback((iso?: string) => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(LAST_VISIT_STORAGE_KEY, iso ?? new Date().toISOString());
    } catch {
      // ignore
    }
  }, []);

  const isUnread = useCallback(
    (id: string): boolean => {
      if (readIds.has(id)) return false;
      // 历史库存基线中的公告默认不标为未读红点
      if (baseline.initializedAt && baselineIds.has(id)) return false;
      return true;
    },
    [readIds, baseline.initializedAt, baselineIds],
  );

  const isPostBaseline = useCallback(
    (id: string): boolean => {
      if (!baseline.initializedAt) return false;
      return !baselineIds.has(id) && !readIds.has(id);
    },
    [baseline.initializedAt, baselineIds, readIds],
  );

  const markRead = useCallback((id: string) => {
    const cur = readIdsSnapshot();
    if (cur.includes(id)) return;
    writeReadIds([id, ...cur]);
  }, []);

  const markAllRead = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const cur = readIdsSnapshot();
    const seen = new Set(cur);
    const additions = ids.filter((id) => !seen.has(id));
    if (additions.length === 0) return;
    writeReadIds([...additions, ...cur]);
  }, []);

  return {
    readIds,
    baselineInitialized: Boolean(baseline.initializedAt),
    baselineIds,
    lastVisitAt,
    initBaselineIfNeeded,
    touchLastVisit,
    isUnread,
    isPostBaseline,
    markRead,
    markAllRead,
  };
}
