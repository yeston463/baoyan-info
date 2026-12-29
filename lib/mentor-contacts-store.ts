"use client";

import { useCallback, useSyncExternalStore } from "react";
import { isValidHttpUrl } from "./validation";

export const MENTOR_REPLY_STATUSES = [
  "未联系",
  "已发邮件",
  "已回复",
  "约面谈",
  "暂无名额",
] as const;

export type MentorReplyStatus = (typeof MENTOR_REPLY_STATUSES)[number];

export type MentorContactRecord = {
  id: string;
  applicationId: string;
  name: string;
  researchArea: string;
  homepageUrl: string;
  contactedAt: string;
  replyStatus: MentorReplyStatus;
  nextFollowUpDate: string;
  note: string;
  updatedAt: string;
};

const STORAGE_KEY = "baoyan-info.mentor-contacts.v1";
const EMPTY_LIST: MentorContactRecord[] = [];

let cachedRaw: string | null = null;
let cachedList: MentorContactRecord[] = EMPTY_LIST;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

export function sanitizeMentorRecord(raw: unknown): MentorContactRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim().slice(0, 80) : "";
  const applicationId =
    typeof r.applicationId === "string" ? r.applicationId.trim().slice(0, 120) : "";
  const name = typeof r.name === "string" ? r.name.trim().slice(0, 80) : "";
  if (!id || !applicationId || !name) return null;

  const rawUrl = typeof r.homepageUrl === "string" ? r.homepageUrl.trim() : "";
  const homepageUrl = rawUrl && isValidHttpUrl(rawUrl) ? rawUrl : "";
  const rawDate = (v: unknown) =>
    typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : "";
  const status = MENTOR_REPLY_STATUSES.includes(r.replyStatus as MentorReplyStatus)
    ? (r.replyStatus as MentorReplyStatus)
    : "未联系";

  return {
    id,
    applicationId,
    name,
    researchArea:
      typeof r.researchArea === "string" ? r.researchArea.trim().slice(0, 160) : "",
    homepageUrl,
    contactedAt: rawDate(r.contactedAt),
    replyStatus: status,
    nextFollowUpDate: rawDate(r.nextFollowUpDate),
    note: typeof r.note === "string" ? r.note.trim().slice(0, 400) : "",
    updatedAt:
      typeof r.updatedAt === "string" ? r.updatedAt.slice(0, 64) : new Date().toISOString(),
  };
}

function readSnapshot(): MentorContactRecord[] {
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
    cachedList = parsed
      .map(sanitizeMentorRecord)
      .filter((x): x is MentorContactRecord => x !== null);
    return cachedList;
  } catch {
    return EMPTY_LIST;
  }
}

function writeSnapshot(next: MentorContactRecord[]) {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(next);
  cachedRaw = serialized;
  cachedList = next;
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

export function readMentorContactsRaw(): MentorContactRecord[] {
  return readSnapshot();
}

export function useMentorContacts() {
  const allContacts = useSyncExternalStore(subscribe, readSnapshot, () => EMPTY_LIST);

  const addContact = useCallback(
    (
      applicationId: string,
      input: Omit<MentorContactRecord, "id" | "applicationId" | "updatedAt">,
    ): boolean => {
      const sanitized = sanitizeMentorRecord({
        ...input,
        id: `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        applicationId,
        updatedAt: new Date().toISOString(),
      });
      if (!sanitized) return false;
      writeSnapshot([sanitized, ...readSnapshot()]);
      return true;
    },
    [],
  );

  const updateContact = useCallback(
    (
      id: string,
      patch: Partial<Omit<MentorContactRecord, "id" | "applicationId" | "updatedAt">>,
    ) => {
      writeSnapshot(
        readSnapshot().map((c) => {
          if (c.id !== id) return c;
          const next = sanitizeMentorRecord({
            ...c,
            ...patch,
            id: c.id,
            applicationId: c.applicationId,
            updatedAt: new Date().toISOString(),
          });
          return next ?? c;
        }),
      );
    },
    [],
  );

  const removeContact = useCallback((id: string) => {
    writeSnapshot(readSnapshot().filter((c) => c.id !== id));
  }, []);

  const clearAllContacts = useCallback(() => {
    writeSnapshot([]);
  }, []);

  return {
    allContacts,
    addContact,
    updateContact,
    removeContact,
    clearAllContacts,
  };
}
