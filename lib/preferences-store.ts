"use client";

import { useCallback, useSyncExternalStore } from "react";

export type UserPreferences = {
  reminderDaysBefore: number[];
  allDayReminderTime: string;
  hideEndedInCalendar: boolean;
  dismissedTaskKeys: string[];
};

const STORAGE_KEY = "baoyan-info.preferences.v1";

const DEFAULT_PREFS: UserPreferences = {
  reminderDaysBefore: [1, 3],
  allDayReminderTime: "09:00",
  hideEndedInCalendar: true,
  dismissedTaskKeys: [],
};

let cachedRaw: string | null = null;
let cachedPrefs: UserPreferences = DEFAULT_PREFS;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

function readSnapshot(): UserPreferences {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedPrefs;
    cachedRaw = raw;
    if (!raw) {
      cachedPrefs = DEFAULT_PREFS;
      return cachedPrefs;
    }
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    const days = Array.isArray(parsed.reminderDaysBefore)
      ? parsed.reminderDaysBefore
          .filter((d): d is number => typeof d === "number" && Number.isFinite(d) && d >= 1 && d <= 30)
          .sort((a, b) => a - b)
      : DEFAULT_PREFS.reminderDaysBefore;
    const hour =
      typeof parsed.allDayReminderTime === "string" &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(parsed.allDayReminderTime)
        ? parsed.allDayReminderTime
        : DEFAULT_PREFS.allDayReminderTime;
    const dismissed = Array.isArray(parsed.dismissedTaskKeys)
      ? parsed.dismissedTaskKeys.filter((k): k is string => typeof k === "string").slice(0, 400)
      : [];
    cachedPrefs = {
      reminderDaysBefore: days,
      allDayReminderTime: hour,
      hideEndedInCalendar:
        typeof parsed.hideEndedInCalendar === "boolean"
          ? parsed.hideEndedInCalendar
          : DEFAULT_PREFS.hideEndedInCalendar,
      dismissedTaskKeys: dismissed,
    };
    return cachedPrefs;
  } catch {
    return DEFAULT_PREFS;
  }
}

function writeSnapshot(next: UserPreferences) {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(next);
  cachedRaw = serialized;
  cachedPrefs = next;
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

export function useUserPreferences() {
  const prefs = useSyncExternalStore(subscribe, readSnapshot, () => DEFAULT_PREFS);

  const toggleReminderDay = useCallback((day: number) => {
    const cur = readSnapshot();
    const set = new Set(cur.reminderDaysBefore);
    if (set.has(day)) set.delete(day);
    else set.add(day);
    writeSnapshot({
      ...cur,
      reminderDaysBefore: Array.from(set).sort((a, b) => a - b),
    });
  }, []);

  const setAllDayReminderTime = useCallback((time: string) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return;
    const cur = readSnapshot();
    writeSnapshot({ ...cur, allDayReminderTime: time });
  }, []);

  const setHideEndedInCalendar = useCallback((hide: boolean) => {
    const cur = readSnapshot();
    writeSnapshot({ ...cur, hideEndedInCalendar: hide });
  }, []);

  const dismissTask = useCallback((taskKey: string) => {
    const cur = readSnapshot();
    if (cur.dismissedTaskKeys.includes(taskKey)) return;
    writeSnapshot({
      ...cur,
      dismissedTaskKeys: [taskKey, ...cur.dismissedTaskKeys].slice(0, 400),
    });
  }, []);

  const restoreDismissedTasks = useCallback(() => {
    const cur = readSnapshot();
    writeSnapshot({ ...cur, dismissedTaskKeys: [] });
  }, []);

  return {
    prefs,
    toggleReminderDay,
    setAllDayReminderTime,
    setHideEndedInCalendar,
    dismissTask,
    restoreDismissedTasks,
  };
}
