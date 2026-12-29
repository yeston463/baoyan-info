"use client";

import { useCallback, useSyncExternalStore } from "react";

export type RecentSchoolEntry = {
  id: string;
  name: string;
  viewedAt: string;
};

const STORAGE_KEY = "baoyan-info.recent-schools.v1";
const MAX_RECENT = 8;
const EMPTY_LIST: RecentSchoolEntry[] = [];

let cachedRaw: string | null = null;
let cachedList: RecentSchoolEntry[] = EMPTY_LIST;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

function readSnapshot(): RecentSchoolEntry[] {
  if (typeof window === "undefined") return EMPTY_LIST;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedList;
    cachedRaw = raw;
    if (!raw) {
      cachedList = EMPTY_LIST;
      return cachedList;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedList = EMPTY_LIST;
      return cachedList;
    }
    cachedList = parsed.filter(
      (x): x is RecentSchoolEntry =>
        Boolean(x) &&
        typeof x === "object" &&
        typeof x.id === "string" &&
        typeof x.name === "string",
    );
    return cachedList;
  } catch {
    return EMPTY_LIST;
  }
}

function writeList(next: RecentSchoolEntry[]) {
  if (typeof window === "undefined") return;
  const trimmed = next.slice(0, MAX_RECENT);
  const serialized = JSON.stringify(trimmed);
  cachedRaw = serialized;
  cachedList = trimmed;
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // ignore storage quota errors
  }
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) {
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

export function recordRecentSchool(id: string, name: string): void {
  if (!id || !name || typeof window === "undefined") return;
  const cur = readSnapshot().filter((x) => x.id !== id);
  writeList([{ id, name, viewedAt: new Date().toISOString() }, ...cur]);
}

export function useRecentSchools() {
  const recent = useSyncExternalStore(subscribe, readSnapshot, () => EMPTY_LIST);

  const addRecent = useCallback((id: string, name: string) => {
    recordRecentSchool(id, name);
  }, []);

  const clearRecent = useCallback(() => {
    writeList([]);
  }, []);

  return { recent, addRecent, clearRecent };
}
