"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { computeFutureReminderSchedule, DEMO_NOW, DEMO_NOW_ISO } from "./domain";
import { getNotice, getNoticeAndBatch } from "./notices";
import type {
  ApplicationItem,
  BugReport,
  InboxMessage,
  NotificationPreference,
  SavedItem,
} from "./types";

const STORAGE_KEY = "baoyan-info.demo-store.v1";

export type PendingAction =
  | { type: "save"; noticeId: string; batchId: string }
  | { type: "apply"; noticeId: string; batchId: string }
  | { type: "tab"; href: string }
  | null;

type PersistedState = {
  email: string | null;
  savedItems: SavedItem[];
  applications: ApplicationItem[];
  readMessageKeys: string[];
  preference: NotificationPreference;
  bugReports: BugReport[];
};

const DEFAULT_PERSISTED: PersistedState = {
  email: null,
  savedItems: [],
  applications: [],
  readMessageKeys: [],
  preference: {
    emailEnabled: false,
    daysBefore: [3, 1],
    timezone: "Asia/Shanghai",
  },
  bugReports: [],
};

// In-memory store synchronized with localStorage via useSyncExternalStore
let cachedRaw: string | null = null;
let cachedState: PersistedState = DEFAULT_PERSISTED;
const listeners = new Set<() => void>();

// Ephemeral UI state for login modal & pending action
type UiState = {
  loginOpen: boolean;
  loginReason: string | null;
  pendingAction: PendingAction;
  toast: string | null;
};

let uiState: UiState = {
  loginOpen: false,
  loginReason: null,
  pendingAction: null,
  toast: null,
};
const uiListeners = new Set<() => void>();
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function emitStore() {
  for (const listener of listeners) listener();
}

function emitUi() {
  for (const listener of uiListeners) listener();
}

function readSnapshot(): PersistedState {
  if (typeof window === "undefined") return DEFAULT_PERSISTED;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedState;
    cachedRaw = raw;
    if (!raw) {
      cachedState = DEFAULT_PERSISTED;
      return cachedState;
    }
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    cachedState = {
      email: typeof parsed.email === "string" ? parsed.email : null,
      savedItems: Array.isArray(parsed.savedItems) ? parsed.savedItems : [],
      applications: Array.isArray(parsed.applications) ? parsed.applications : [],
      readMessageKeys: Array.isArray(parsed.readMessageKeys) ? parsed.readMessageKeys : [],
      preference: {
        emailEnabled: Boolean(parsed.preference?.emailEnabled),
        daysBefore:
          Array.isArray(parsed.preference?.daysBefore) && parsed.preference.daysBefore.length > 0
            ? parsed.preference.daysBefore
            : [3, 1],
        timezone: "Asia/Shanghai",
      },
      bugReports: Array.isArray(parsed.bugReports) ? parsed.bugReports : [],
    };
    return cachedState;
  } catch {
    return DEFAULT_PERSISTED;
  }
}

function getServerSnapshot(): PersistedState {
  return DEFAULT_PERSISTED;
}

function subscribeStore(listener: () => void) {
  listeners.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      cachedRaw = null;
      listener();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", handleStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", handleStorage);
    }
  };
}

function writeState(updater: (prev: PersistedState) => PersistedState) {
  const prev = readSnapshot();
  const next = updater(prev);
  const raw = JSON.stringify(next);
  cachedRaw = raw;
  cachedState = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, raw);
    } catch {
      // Ignore quota errors in restricted browsing contexts
    }
  }
  emitStore();
}

function showToast(message: string) {
  uiState = { ...uiState, toast: message };
  emitUi();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    uiState = { ...uiState, toast: null };
    emitUi();
  }, 3200);
}

function subscribeUi(listener: () => void) {
  uiListeners.add(listener);
  return () => {
    uiListeners.delete(listener);
  };
}

function getUiSnapshot(): UiState {
  return uiState;
}

const SERVER_UI: UiState = {
  loginOpen: false,
  loginReason: null,
  pendingAction: null,
  toast: null,
};

function deriveMessages(
  applications: ApplicationItem[],
  readKeys: string[],
  preference: NotificationPreference,
): InboxMessage[] {
  const readSet = new Set(readKeys);
  const result: InboxMessage[] = [];
  const seen = new Set<string>();

  for (const app of applications) {
    const resolved = getNoticeAndBatch(app.noticeId, app.batchId);
    if (!resolved) continue;
    const { notice, batch } = resolved;

    // 1. 已变更 / 待核实 / 撤销消息（只要不是已放弃或已结束）
    if (app.progress !== "已放弃" && app.progress !== "已结束") {
      for (const record of notice.changeRecords) {
        if (record.batchId && record.batchId !== batch.id) continue;
        const eventKey = `change:${record.id}:${batch.id}`;
        if (seen.has(eventKey)) continue;
        seen.add(eventKey);
        const kind =
          record.kind === "撤销"
            ? "已撤销"
            : record.kind === "时间待核实"
              ? "时间待核实"
              : "已变更";
        result.push({
          eventKey,
          noticeId: notice.id,
          batchId: batch.id,
          kind,
          title: `${notice.school} · ${notice.title}`,
          body: `${batch.label}：${record.summary}`,
          oldValue: record.oldValue,
          newValue: record.newValue,
          sourceUrl: record.sourceUrl,
          createdAt: record.changedAt,
          readAt: readSet.has(eventKey) ? DEMO_NOW_ISO : null,
        });
      }
    }

    // 2. 临期提醒计划预览（仅“准备中”且开启单项提醒）
    const schedule = computeFutureReminderSchedule(
      batch,
      app.progress,
      app.remindEnabled,
      preference,
      DEMO_NOW,
    );
    for (const point of schedule) {
      if (seen.has(point.eventKey)) continue;
      seen.add(point.eventKey);
      result.push({
        eventKey: point.eventKey,
        noticeId: notice.id,
        batchId: batch.id,
        kind: "临期提醒",
        title: `待触发：${notice.school} · ${batch.label}`,
        body: `计划于北京时间 ${point.label} 发送站内提醒${preference.emailEnabled ? "（并同步邮件）" : "（邮件未开启）"}。`,
        sourceUrl: notice.sourceUrl,
        createdAt: point.dateKey,
        readAt: readSet.has(point.eventKey) ? DEMO_NOW_ISO : null,
      });
    }
  }

  return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

type UserStoreContextValue = {
  email: string | null;
  savedItems: SavedItem[];
  applications: ApplicationItem[];
  messages: InboxMessage[];
  unreadCount: number;
  preference: NotificationPreference;
  bugReports: BugReport[];
  loginOpen: boolean;
  loginReason: string | null;
  pendingAction: PendingAction;
  toast: string | null;
  openLogin: (reason?: string, pending?: PendingAction) => void;
  closeLogin: () => void;
  completeLogin: (email: string) => void;
  signOut: () => void;
  deleteAccountData: () => void;
  isSaved: (batchId: string) => boolean;
  getApplication: (batchId: string) => ApplicationItem | undefined;
  toggleSave: (noticeId: string, batchId: string) => boolean;
  addApplication: (noticeId: string, batchId: string) => boolean;
  updateApplication: (
    batchId: string,
    patch: Partial<Pick<ApplicationItem, "progress" | "result" | "note" | "remindEnabled">>,
  ) => void;
  removeApplication: (batchId: string) => void;
  markMessageRead: (eventKey: string) => void;
  markAllMessagesRead: () => void;
  updatePreference: (patch: Partial<NotificationPreference>) => void;
  submitBugReport: (noticeId: string, batchId: string | undefined, reason: string, detail: string) => void;
  seedDemoSampleIfEmpty: () => void;
  notify: (message: string) => void;
};

const UserStoreContext = createContext<UserStoreContextValue | null>(null);

export function UserStoreProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(subscribeStore, readSnapshot, getServerSnapshot);
  const ui = useSyncExternalStore(subscribeUi, getUiSnapshot, () => SERVER_UI);

  const messages = useMemo(
    () => (state.email ? deriveMessages(state.applications, state.readMessageKeys, state.preference) : []),
    [state.email, state.applications, state.readMessageKeys, state.preference],
  );

  const unreadCount = useMemo(
    () => messages.filter((m) => !m.readAt && m.kind !== "临期提醒").length,
    [messages],
  );

  const applySaveInternal = useCallback((noticeId: string, batchId: string) => {
    let added = false;
    writeState((prev) => {
      const exists = prev.savedItems.some((item) => item.batchId === batchId);
      if (exists) {
        return {
          ...prev,
          savedItems: prev.savedItems.filter((item) => item.batchId !== batchId),
        };
      }
      added = true;
      return {
        ...prev,
        savedItems: [{ noticeId, batchId, createdAt: DEMO_NOW_ISO }, ...prev.savedItems],
      };
    });
    showToast(added ? "已加入收藏（收藏不触发提醒）" : "已取消收藏");
    return added;
  }, []);

  const applyAddInternal = useCallback((noticeId: string, batchId: string) => {
    let created = false;
    writeState((prev) => {
      if (prev.applications.some((item) => item.batchId === batchId)) {
        return prev;
      }
      created = true;
      const newApp: ApplicationItem = {
        id: `app-${batchId}`,
        noticeId,
        batchId,
        progress: "准备中",
        result: "未出结果",
        note: "",
        remindEnabled: true,
        createdAt: DEMO_NOW_ISO,
        updatedAt: DEMO_NOW_ISO,
      };
      return {
        ...prev,
        applications: [newApp, ...prev.applications],
      };
    });
    showToast(created ? "已加入申请清单（演示账号本地保存）" : "该批次已在你的申请清单中");
    return created;
  }, []);

  const openLogin = useCallback((reason?: string, pending: PendingAction = null) => {
    uiState = {
      ...uiState,
      loginOpen: true,
      loginReason: reason ?? "使用邮箱验证码登录，体验跨页同步的收藏与申请清单。",
      pendingAction: pending,
    };
    emitUi();
  }, []);

  const closeLogin = useCallback(() => {
    uiState = { ...uiState, loginOpen: false, loginReason: null, pendingAction: null };
    emitUi();
  }, []);

  const completeLogin = useCallback(
    (email: string) => {
      const pending = uiState.pendingAction;
      writeState((prev) => ({ ...prev, email }));
      uiState = { ...uiState, loginOpen: false, loginReason: null, pendingAction: null };
      emitUi();

      if (pending?.type === "save") {
        applySaveInternal(pending.noticeId, pending.batchId);
      } else if (pending?.type === "apply") {
        applyAddInternal(pending.noticeId, pending.batchId);
      } else {
        showToast(`已登录演示账号：${email}`);
      }
    },
    [applyAddInternal, applySaveInternal],
  );

  const signOut = useCallback(() => {
    writeState((prev) => ({ ...prev, email: null }));
    showToast("已退出演示账号（本地记录仍保留，可在设置中清除）");
  }, []);

  const deleteAccountData = useCallback(() => {
    writeState(() => DEFAULT_PERSISTED);
    showToast("已注销演示账号并清空本地个人记录");
  }, []);

  const isSaved = useCallback(
    (batchId: string) => state.savedItems.some((item) => item.batchId === batchId),
    [state.savedItems],
  );

  const getApplication = useCallback(
    (batchId: string) => state.applications.find((item) => item.batchId === batchId),
    [state.applications],
  );

  const toggleSave = useCallback(
    (noticeId: string, batchId: string) => {
      if (!state.email) {
        openLogin("登录后即可收藏备选项目（收藏不会触发提醒）。", {
          type: "save",
          noticeId,
          batchId,
        });
        return false;
      }
      return applySaveInternal(noticeId, batchId);
    },
    [applySaveInternal, openLogin, state.email],
  );

  const addApplication = useCallback(
    (noticeId: string, batchId: string) => {
      if (!state.email) {
        openLogin("登录后即可加入申请清单，并在日历和消息中跟踪变更。", {
          type: "apply",
          noticeId,
          batchId,
        });
        return false;
      }
      return applyAddInternal(noticeId, batchId);
    },
    [applyAddInternal, openLogin, state.email],
  );

  const updateApplication = useCallback(
    (
      batchId: string,
      patch: Partial<Pick<ApplicationItem, "progress" | "result" | "note" | "remindEnabled">>,
    ) => {
      writeState((prev) => ({
        ...prev,
        applications: prev.applications.map((item) =>
          item.batchId === batchId ? { ...item, ...patch, updatedAt: DEMO_NOW_ISO } : item,
        ),
      }));
      showToast("已更新申请记录");
    },
    [],
  );

  const removeApplication = useCallback((batchId: string) => {
    writeState((prev) => ({
      ...prev,
      applications: prev.applications.filter((item) => item.batchId !== batchId),
    }));
    showToast("已移出申请清单（收藏已保留）");
  }, []);

  const markMessageRead = useCallback((eventKey: string) => {
    writeState((prev) =>
      prev.readMessageKeys.includes(eventKey)
        ? prev
        : { ...prev, readMessageKeys: [...prev.readMessageKeys, eventKey] },
    );
  }, []);

  const markAllMessagesRead = useCallback(() => {
    const keys = messages.map((m) => m.eventKey);
    writeState((prev) => ({
      ...prev,
      readMessageKeys: Array.from(new Set([...prev.readMessageKeys, ...keys])),
    }));
    showToast("已全部标为已读");
  }, [messages]);

  const updatePreference = useCallback((patch: Partial<NotificationPreference>) => {
    writeState((prev) => ({
      ...prev,
      preference: { ...prev.preference, ...patch },
    }));
    showToast("已保存提醒偏好");
  }, []);

  const submitBugReport = useCallback(
    (noticeId: string, batchId: string | undefined, reason: string, detail: string) => {
      const notice = getNotice(noticeId);
      if (!notice) return;
      writeState((prev) => ({
        ...prev,
        bugReports: [
          {
            id: `rpt-${Date.now()}`,
            noticeId,
            batchId,
            reason,
            detail,
            createdAt: DEMO_NOW_ISO,
          },
          ...prev.bugReports,
        ],
      }));
      showToast("报错已记录到本地演示列表，感谢反馈");
    },
    [],
  );

  const seedDemoSampleIfEmpty = useCallback(() => {
    writeState((prev) => {
      if (prev.applications.length > 0) return prev;
      return {
        ...prev,
        applications: [
          {
            id: "app-yunxiu-cs-summer-2027-b2",
            noticeId: "yunxiu-cs-summer-2027",
            batchId: "yunxiu-cs-summer-2027-b2",
            progress: "准备中",
            result: "未出结果",
            note: "演示备注：关注人工智能专项延期至 6 月 11 日，需补交研究计划。",
            remindEnabled: true,
            createdAt: DEMO_NOW_ISO,
            updatedAt: DEMO_NOW_ISO,
          },
          {
            id: "app-qinghe-software-formal-2027-b1",
            noticeId: "qinghe-software-formal-2027",
            batchId: "qinghe-software-formal-2027-b1",
            progress: "准备中",
            result: "未出结果",
            note: "演示备注：附件时间冲突，等待核实后再排期。",
            remindEnabled: true,
            createdAt: DEMO_NOW_ISO,
            updatedAt: DEMO_NOW_ISO,
          },
        ],
        savedItems: [
          {
            noticeId: "beiyuan-ai-pre-2027",
            batchId: "beiyuan-ai-pre-2027-b1",
            createdAt: DEMO_NOW_ISO,
          },
        ],
      };
    });
    showToast("已载入演示申请样例（含延期变更与待核实消息）");
  }, []);

  const value = useMemo<UserStoreContextValue>(
    () => ({
      email: state.email,
      savedItems: state.savedItems,
      applications: state.applications,
      messages,
      unreadCount,
      preference: state.preference,
      bugReports: state.bugReports,
      loginOpen: ui.loginOpen,
      loginReason: ui.loginReason,
      pendingAction: ui.pendingAction,
      toast: ui.toast,
      openLogin,
      closeLogin,
      completeLogin,
      signOut,
      deleteAccountData,
      isSaved,
      getApplication,
      toggleSave,
      addApplication,
      updateApplication,
      removeApplication,
      markMessageRead,
      markAllMessagesRead,
      updatePreference,
      submitBugReport,
      seedDemoSampleIfEmpty,
      notify: showToast,
    }),
    [
      state.email,
      state.savedItems,
      state.applications,
      state.preference,
      state.bugReports,
      messages,
      unreadCount,
      ui.loginOpen,
      ui.loginReason,
      ui.pendingAction,
      ui.toast,
      openLogin,
      closeLogin,
      completeLogin,
      signOut,
      deleteAccountData,
      isSaved,
      getApplication,
      toggleSave,
      addApplication,
      updateApplication,
      removeApplication,
      markMessageRead,
      markAllMessagesRead,
      updatePreference,
      submitBugReport,
      seedDemoSampleIfEmpty,
    ],
  );

  return <UserStoreContext.Provider value={value}>{children}</UserStoreContext.Provider>;
}

export function useUserStore() {
  const ctx = useContext(UserStoreContext);
  if (!ctx) {
    throw new Error("useUserStore must be used inside UserStoreProvider");
  }
  return ctx;
}
