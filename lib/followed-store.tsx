"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { toBeijingDateKey } from "./domain";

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
  lastCheckedDate: string | null;
  savedAt: string;
};

const STORAGE_KEY = "baoyan-info.followed-colleges.v1";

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
    clearAll,
  };
}
