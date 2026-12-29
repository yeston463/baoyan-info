"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { MaterialKey } from "./validation";

export type SharedMaterialDef = {
  id: string;
  label: string;
  note: string;
  linkedKey?: MaterialKey;
};

export const CORE_SHARED_MATERIALS: SharedMaterialDef[] = [
  { id: "cv", label: "个人简历（CV）", note: "建议 1 页 PDF，突出科研与核心课程" },
  {
    id: "transcript",
    label: "本科成绩单",
    note: "教务处红章扫描件，按学校要求合并",
    linkedKey: "transcript",
  },
  {
    id: "rankProof",
    label: "专业排名证明",
    note: "确认是否写明专业总人数与加权口径",
    linkedKey: "rankProof",
  },
  {
    id: "english",
    label: "四六级 / 外语证明",
    note: "CET-4/6 成绩单或雅思托福扫描件",
    linkedKey: "english",
  },
  {
    id: "recommendLetters",
    label: "专家推荐信",
    note: "通常需 2 位副教授及以上签字扫描或邮箱提交",
    linkedKey: "recommendLetters",
  },
  { id: "ps", label: "个人陈述（PS）", note: "研究兴趣、科研经历与未来规划" },
];

type SharedReadyMap = Record<string, boolean>;

const STORAGE_KEY = "baoyan-info.shared-materials.v1";
const EMPTY_MAP: SharedReadyMap = {};

let cachedRaw: string | null = null;
let cachedMap: SharedReadyMap = EMPTY_MAP;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

function readSnapshot(): SharedReadyMap {
  if (typeof window === "undefined") return EMPTY_MAP;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedMap;
    cachedRaw = raw;
    if (!raw) {
      cachedMap = EMPTY_MAP;
      return cachedMap;
    }
    const parsed = JSON.parse(raw);
    cachedMap = parsed && typeof parsed === "object" ? (parsed as SharedReadyMap) : EMPTY_MAP;
    return cachedMap;
  } catch {
    return EMPTY_MAP;
  }
}

function writeSnapshot(next: SharedReadyMap) {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(next);
  cachedRaw = serialized;
  cachedMap = next;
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

export function useSharedMaterials() {
  const readyMap = useSyncExternalStore(subscribe, readSnapshot, () => EMPTY_MAP);

  const toggleReady = useCallback((id: string) => {
    const cur = readSnapshot();
    writeSnapshot({ ...cur, [id]: !cur[id] });
  }, []);

  return { readyMap, toggleReady };
}
