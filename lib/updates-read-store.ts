"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

const READ_STORAGE_KEY = "baoyan-info.read-updates.v1";
const MAX_STORED = 600;
const EMPTY_IDS: string[] = [];

let cachedRaw: string | null = null;
let cachedArr: string[] = EMPTY_IDS;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

function readSnapshot(): string[] {
  if (typeof window === "undefined") return EMPTY_IDS;
  try {
    const raw = window.localStorage.getItem(READ_STORAGE_KEY);
    if (raw === cachedRaw) return cachedArr;
    cachedRaw = raw;
    if (!raw) {
      cachedArr = EMPTY_IDS;
      return cachedArr;
    }
    const parsed = JSON.parse(raw);
    cachedArr = Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : EMPTY_IDS;
    return cachedArr;
  } catch {
    return EMPTY_IDS;
  }
}

function writeIds(next: string[]) {
  if (typeof window === "undefined") return;
  const trimmed = next.slice(0, MAX_STORED);
  const serialized = JSON.stringify(trimmed);
  cachedRaw = serialized;
  cachedArr = trimmed;
  try {
    window.localStorage.setItem(READ_STORAGE_KEY, serialized);
  } catch {
    // 忽略隐私模式配额限制
  }
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === READ_STORAGE_KEY || e.key === null) {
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

export function useReadUpdates() {
  const arr = useSyncExternalStore(subscribe, readSnapshot, () => EMPTY_IDS);
  const readSet = useMemo(() => new Set(arr), [arr]);

  const markRead = useCallback((id: string) => {
    const cur = readSnapshot();
    if (cur.includes(id)) return;
    writeIds([id, ...cur]);
  }, []);

  const markAllRead = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const cur = readSnapshot();
    const seen = new Set(cur);
    const additions = ids.filter((id) => !seen.has(id));
    if (additions.length === 0) return;
    writeIds([...additions, ...cur]);
  }, []);

  return {
    readIds: readSet,
    markRead,
    markAllRead,
  };
}
