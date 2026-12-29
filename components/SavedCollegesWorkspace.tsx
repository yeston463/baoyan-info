"use client";

import Link from "next/link";
import { type ChangeEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toBeijingDateKey } from "@/lib/domain";
import {
  type FollowTierTag,
  type FollowedCollegeItem,
  readStoredSyncCode,
  useFollowedColleges,
  writeStoredSyncCode,
} from "@/lib/followed-store";
import { useUserStore } from "@/lib/user-store";
import {
  ALLOWED_APP_STATUSES,
  type AppStatus,
  MATERIAL_KEYS,
  MATERIAL_LABELS,
  normalizeSyncCode,
  SYNC_CODE_REGEX,
} from "@/lib/validation";
import { SchoolEmblem } from "./SchoolEmblem";

const TIER_TAGS: Array<{ value: FollowTierTag; label: string }> = [
  { value: "", label: "未分级" },
  { value: "冲刺", label: "冲刺" },
  { value: "稳妥", label: "稳妥" },
  { value: "保底", label: "保底" },
];

function daysSinceDateKey(dateKey: string | null, todayKey: string): number | null {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const a = Date.parse(`${dateKey}T00:00:00+08:00`);
  const b = Date.parse(`${todayKey}T00:00:00+08:00`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

const UNIT_TYPE_LABELS: Record<string, string> = {
  tuimian_column: "推免专栏",
  college: "学院",
  department: "系",
  institute: "研究院/所",
  medical_school: "医学院/部",
  affiliated_hospital: "附属医院",
  graduate_school: "研究生院",
  campus_graduate_office: "分校区研办",
};

export function SavedCollegesWorkspace() {
  const {
    items,
    toggleCheckedToday,
    updateNote,
    updateTierTag,
    updateTracker,
    toggleMaterial,
    replaceItems,
    importItems,
    removeFollow,
    clearAll,
  } = useFollowedColleges();
  const { notify } = useUserStore();

  const [filterMode, setFilterMode] = useState<"all" | "unchecked" | "stale">("all");
  const [tierFilter, setTierFilter] = useState<"all" | FollowTierTag>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | AppStatus>("all");
  const [groupBySchool, setGroupBySchool] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 免注册跨端同步码状态（使用 useSyncExternalStore 避免水合冲突）
  const storedCode = useSyncExternalStore(
    () => () => undefined,
    () => readStoredSyncCode(),
    () => "",
  );
  const [localSyncOverride, setLocalSyncOverride] = useState<string | null>(null);
  const syncCode = localSyncOverride !== null ? localSyncOverride : storedCode;
  const setSyncCode = (next: string) => {
    setLocalSyncOverride(next);
    writeStoredSyncCode(next);
  };
  const [syncInput, setSyncInput] = useState("");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncUpdatedAt, setSyncUpdatedAt] = useState<string | null>(null);

  const todayKey = useMemo(() => toBeijingDateKey(new Date()), []);

  const checkedCount = useMemo(
    () => items.filter((item) => item.lastCheckedDate === todayKey).length,
    [items, todayKey],
  );
  const staleCount = useMemo(
    () =>
      items.filter((item) => {
        const diff = daysSinceDateKey(item.lastCheckedDate, todayKey);
        return diff === null || diff >= 3;
      }).length,
    [items, todayKey],
  );
  const schoolCount = useMemo(
    () => new Set(items.map((item) => item.institutionId)).size,
    [items],
  );

  // 自动检测同日面试冲突
  const interviewConflicts = useMemo(() => {
    const byDate = new Map<string, FollowedCollegeItem[]>();
    for (const item of items) {
      if (!item.interviewDate) continue;
      const list = byDate.get(item.interviewDate) ?? [];
      list.push(item);
      byDate.set(item.interviewDate, list);
    }
    const conflicts = new Map<string, string[]>();
    for (const [, list] of byDate) {
      if (list.length < 2) continue;
      for (const item of list) {
        conflicts.set(
          item.id,
          list
            .filter((other) => other.id !== item.id)
            .map((other) => `${other.schoolName}·${other.unitName}`),
        );
      }
    }
    return conflicts;
  }, [items]);

  const conflictItemCount = interviewConflicts.size;

  const visible = useMemo(() => {
    const tokens = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      if (filterMode === "unchecked" && item.lastCheckedDate === todayKey) {
        return false;
      }
      if (filterMode === "stale") {
        const diff = daysSinceDateKey(item.lastCheckedDate, todayKey);
        if (diff !== null && diff < 3) return false;
      }
      if (tierFilter !== "all" && (item.tierTag ?? "") !== tierFilter) {
        return false;
      }
      if (statusFilter !== "all" && (item.appStatus ?? "") !== statusFilter) {
        return false;
      }
      if (tokens.length > 0) {
        const hay = [
          item.institutionId,
          item.schoolName,
          item.unitName,
          item.campusName,
          item.url,
          item.note,
          item.portalNote ?? "",
          item.tierTag ?? "",
          item.appStatus ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [items, filterMode, tierFilter, statusFilter, keyword, todayKey]);

  const groupedVisible = useMemo(() => {
    if (!groupBySchool) return null;
    const map = new Map<
      string,
      { institutionId: string; schoolName: string; rows: FollowedCollegeItem[] }
    >();
    for (const item of visible) {
      const existing = map.get(item.institutionId);
      if (existing) existing.rows.push(item);
      else
        map.set(item.institutionId, {
          institutionId: item.institutionId,
          schoolName: item.schoolName,
          rows: [item],
        });
    }
    return Array.from(map.values()).sort((a, b) =>
      a.institutionId.localeCompare(b.institutionId),
    );
  }, [groupBySchool, visible]);

  const createCloudSync = async () => {
    setSyncBusy(true);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const payload = (await res.json()) as {
        code?: string;
        updatedAt?: string;
        message?: string;
      };
      if (!res.ok || !payload.code) {
        notify(payload.message ?? "开启云同步失败，请稍后重试");
        return;
      }
      setSyncCode(payload.code);
      setSyncUpdatedAt(payload.updatedAt ?? new Date().toISOString());
      writeStoredSyncCode(payload.code);
      notify(`已生成同步码 ${payload.code}，请妥善保存用于另一端同步`);
    } catch {
      notify("网络异常，无法连接云同步服务");
    } finally {
      setSyncBusy(false);
    }
  };

  const pushToCloud = async (targetCode = syncCode) => {
    if (!targetCode) return;
    setSyncBusy(true);
    try {
      const res = await fetch(`/api/sync/${encodeURIComponent(targetCode)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const payload = (await res.json()) as {
        itemCount?: number;
        updatedAt?: string;
        message?: string;
      };
      if (!res.ok) {
        notify(payload.message ?? "上传同步失败");
        return;
      }
      setSyncUpdatedAt(payload.updatedAt ?? new Date().toISOString());
      notify(`已上传 ${payload.itemCount ?? items.length} 项到云端`);
    } catch {
      notify("网络异常，上传失败");
    } finally {
      setSyncBusy(false);
    }
  };

  const pullFromCloud = async (rawCode: string, bind = false) => {
    const code = normalizeSyncCode(rawCode);
    if (!SYNC_CODE_REGEX.test(code)) {
      notify("同步码格式应为 BY-XXXX-XXXX");
      return;
    }
    setSyncBusy(true);
    try {
      const res = await fetch(`/api/sync/${encodeURIComponent(code)}`, {
        cache: "no-store",
      });
      const payload = (await res.json()) as {
        items?: FollowedCollegeItem[];
        updatedAt?: string;
        message?: string;
      };
      if (!res.ok || !Array.isArray(payload.items)) {
        notify(payload.message ?? "未找到该同步码");
        return;
      }
      replaceItems(payload.items);
      if (bind) {
        setSyncCode(code);
        writeStoredSyncCode(code);
        setSyncInput("");
      }
      setSyncUpdatedAt(payload.updatedAt ?? new Date().toISOString());
      notify(`已从云端拉取 ${payload.items.length} 项（同步码 ${code}）`);
    } catch {
      notify("网络异常，拉取失败");
    } finally {
      setSyncBusy(false);
    }
  };

  const copySyncCode = async () => {
    if (!syncCode) return;
    try {
      await navigator.clipboard.writeText(syncCode);
      notify(`已复制同步码 ${syncCode}`);
    } catch {
      notify(`同步码：${syncCode}`);
    }
  };

  const exportMarkdown = async () => {
    const lines = [
      `# 我的关注院系与申请台账（导出日期：${todayKey}）`,
      "",
      ...items.map((item) => {
        const matDone = MATERIAL_KEYS.filter((k) => item.materials?.[k]).length;
        const extras = [
          item.tierTag ? `[${item.tierTag}]` : "",
          item.appStatus ? `[${item.appStatus}]` : "",
          item.personalDeadline ? `自填截止:${item.personalDeadline}` : "",
          item.interviewDate ? `面试:${item.interviewDate}` : "",
          matDone > 0 ? `材料:${matDone}/${MATERIAL_KEYS.length}` : "",
        ]
          .filter(Boolean)
          .join(" ");
        return `- [${item.lastCheckedDate === todayKey ? "x" : " "}] ${extras ? `${extras} ` : ""}**${item.institutionId} ${item.schoolName} · ${item.unitName}**（${item.campusName}） — ${item.url}${item.note ? `\n  - 备注：${item.note}` : ""}`;
      }),
      "",
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      notify("已复制 Markdown 清单到剪贴板");
    } catch {
      notify("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const copyUncheckedUrls = async () => {
    const urls = items
      .filter((item) => item.lastCheckedDate !== todayKey)
      .map((item) => item.url);
    if (urls.length === 0) {
      notify("今日待巡检已全部完成");
      return;
    }
    try {
      await navigator.clipboard.writeText(urls.join("\n"));
      notify(`已复制 ${urls.length} 条今日待巡检官网链接`);
    } catch {
      notify("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const exportJsonBackup = () => {
    const payload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      items,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `baoyan-followed-${todayKey}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify(`已导出 JSON 备份（${items.length} 项）`);
  };

  const handleImportJson = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed as { items?: unknown }).items;
      const res = importItems(list);
      notify(`导入完成：新增 ${res.added} 项，跳过重复或无效 ${res.skipped} 项`);
    } catch {
      notify("JSON 文件格式无效，请选择本网站导出的备份文件");
    }
  };

  const renderCard = (item: FollowedCollegeItem) => {
    const checkedToday = item.lastCheckedDate === todayKey;
    const diff = daysSinceDateKey(item.lastCheckedDate, todayKey);
    const isStale = diff === null || diff >= 3;
    const conflicts = interviewConflicts.get(item.id) ?? [];
    const expanded = Boolean(expandedIds[item.id]);
    const matDone = MATERIAL_KEYS.filter((k) => item.materials?.[k]).length;

    return (
      <article
        key={item.id}
        className={`app-card followed-card ${!checkedToday && isStale ? "followed-card-stale" : ""} ${conflicts.length > 0 ? "followed-card-conflict" : ""}`}
      >
        <div className="app-card-head">
          <div>
            <div className="detail-tags">
              <span className="tag">{item.institutionId}</span>
              {item.moe985 && <span className="tag tag-accent">985</span>}
              {item.moe211 === false ? (
                <>
                  {item.doubleFirstClass && <span className="tag tag-accent">双一流</span>}
                  {item.added2025 && <span className="tag tag-status-open">2025新增</span>}
                </>
              ) : null}
              <span className={`tag ${item.isTuimianColumn ? "tag-accent" : ""}`}>
                {UNIT_TYPE_LABELS[item.unitType] ?? item.unitType}
              </span>
              <span className="tag">{item.campusName}</span>
              {item.tierTag && (
                <span className={`tag tier-badge tier-badge-${item.tierTag}`}>
                  {item.tierTag}
                </span>
              )}
              {item.appStatus && (
                <span className="tag tag-status-upcoming">{item.appStatus}</span>
              )}
              {matDone > 0 && (
                <span className="tag">
                  材料 {matDone}/{MATERIAL_KEYS.length}
                </span>
              )}
              {conflicts.length > 0 && (
                <span className="tag conflict-badge">
                  ⚠ {item.interviewDate} 面试撞车
                </span>
              )}
              {checkedToday ? (
                <span className="tag tag-status-open">今日已巡检</span>
              ) : diff === null ? (
                <span className="tag stale-badge">尚未巡检</span>
              ) : diff >= 3 ? (
                <span className="tag stale-badge">已 {diff} 天未巡检</span>
              ) : (
                <span className="tag">{diff} 天前巡检</span>
              )}
            </div>
            <div className="inst-title-row compact">
              <SchoolEmblem
                institutionId={item.institutionId}
                name={item.schoolName}
                size={34}
                priority
              />
              <h3>
                <Link href={`/schools/${item.institutionId}`}>
                  {item.schoolName}
                </Link>{" "}
                · {item.unitName}
              </h3>
            </div>
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="subtle-link college-link"
            >
              {item.url} ↗
            </a>
          </div>

          <div className="app-head-actions">
            <label className="tier-select-wrap">
              <span className="sr-only">选择院校梯队</span>
              <select
                className="tier-select"
                value={item.tierTag ?? ""}
                onChange={(event) =>
                  updateTierTag(item.id, event.target.value as FollowTierTag)
                }
                aria-label={`${item.schoolName} ${item.unitName} 梯队标签`}
              >
                {TIER_TAGS.map((t) => (
                  <option key={t.value || "none"} value={t.value}>
                    梯队：{t.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={checkedToday ? "secondary-button" : "primary-button"}
              onClick={() => toggleCheckedToday(item.id)}
            >
              {checkedToday ? "✓ 今日已巡检" : "标为今日已巡检"}
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() =>
                setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
              }
            >
              {expanded ? "收起台账 ▲" : "申请台账 / 材料 ▼"}
            </button>
            <button
              type="button"
              className="subtle-link"
              onClick={() => {
                removeFollow(item.id);
                notify(`已取消关注：${item.schoolName} · ${item.unitName}`);
              }}
            >
              取消关注
            </button>
          </div>
        </div>

        {conflicts.length > 0 && (
          <p className="conflict-note">
            同日面试冲突：{conflicts.join("、")}（均填报为 {item.interviewDate}）
          </p>
        )}

        {expanded && (
          <div className="tracker-panel">
            <div className="tracker-grid">
              <label className="field-block">
                <span>申请进度</span>
                <select
                  value={item.appStatus ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      appStatus: event.target.value as AppStatus,
                    })
                  }
                >
                  {ALLOWED_APP_STATUSES.map((st) => (
                    <option key={st || "empty"} value={st}>
                      {st || "未设置"}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field-block">
                <span>报名截止（个人填写）</span>
                <input
                  type="date"
                  value={item.personalDeadline ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      personalDeadline: event.target.value || undefined,
                    })
                  }
                />
              </label>

              <label className="field-block">
                <span>考核 / 面试日期（用于撞车提醒）</span>
                <input
                  type="date"
                  value={item.interviewDate ?? ""}
                  onChange={(event) =>
                    updateTracker(item.id, {
                      interviewDate: event.target.value || undefined,
                    })
                  }
                />
              </label>
            </div>

            <label className="field-block">
              <span>报名系统链接或账号提示（请勿填写真实密码）</span>
              <input
                type="text"
                placeholder="例如：用学校邮箱注册的预报名系统，需双面打印推荐信"
                value={item.portalNote ?? ""}
                onChange={(event) =>
                  updateTracker(item.id, { portalNote: event.target.value })
                }
              />
            </label>

            <div className="material-section">
              <span className="quick-search-label">通用材料核对清单：</span>
              <div className="material-grid">
                {MATERIAL_KEYS.map((key) => {
                  const checked = Boolean(item.materials?.[key]);
                  return (
                    <label
                      key={key}
                      className={`material-chip ${checked ? "done" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleMaterial(item.id, key)}
                      />
                      <span>{MATERIAL_LABELS[key]}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        <label className="field-block note-block">
          <span>个人巡检备注</span>
          <input
            type="text"
            placeholder="例如：往年 6 月上旬发夏令营通知，重点看导师名单"
            value={item.note}
            onChange={(event) => updateNote(item.id, event.target.value)}
          />
        </label>
      </article>
    );
  };

  return (
    <section className="page-section">
      <div className="page-intro-row">
        <div>
          <p className="eyebrow">关注院系与申请台账 · 支持免注册云同步</p>
          <h1>我的目标学院与申请进度</h1>
          <p className="section-lead">
            收藏推免专栏与目标学院后，可在每张卡片内记录投递状态、个人填写的截止/面试日期（自动检测撞车）与 6 项通用材料清单。日期均为个人填写，不冒充官方抓取。
          </p>
        </div>
        <div className="school-detail-actions">
          <Link href="/updates" className="secondary-button">
            官网动态 →
          </Link>
          <Link href="/" className="secondary-button">
            ← 返回院校导航
          </Link>
        </div>
      </div>

      <div className="coverage-kpi-grid" aria-label="关注统计">
        <div className="kpi-card">
          <span>已关注院系 / 专栏</span>
          <strong>{items.length}</strong>
          <small>覆盖 {schoolCount} 所高校</small>
        </div>
        <div className="kpi-card">
          <span>今日已巡检</span>
          <strong>{checkedCount}</strong>
          <small>北京时间 {todayKey}</small>
        </div>
        <div className="kpi-card">
          <span>超过 3 天 / 未巡检</span>
          <strong className={staleCount > 0 ? "kpi-pending" : undefined}>
            {staleCount}
          </strong>
          <small>支持 JSON 导出与导入备份</small>
        </div>
        <div className="kpi-card">
          <span>面试撞车提醒</span>
          <strong className={conflictItemCount > 0 ? "kpi-pending" : undefined}>
            {conflictItemCount}
          </strong>
          <small>展开「申请台账」填写面试日期自动检测</small>
        </div>
      </div>

      {/* P0-3: 免注册跨端同步码 */}
      <section className="sync-bar-card" aria-label="跨端云同步">
        <div className="sync-bar-head">
          <div>
            <strong>免注册跨端云同步</strong>
            <p className="subtle-meta">
              同步码即读写凭证（保存在 Neon 云端），手机与电脑输入同一同步码即可同步。请勿在备注中填写真实密码或身份证号。
            </p>
          </div>
          {syncCode ? (
            <div className="sync-bar-controls">
              <code className="sync-code-pill">{syncCode}</code>
              <button
                type="button"
                className="secondary-button"
                onClick={() => void copySyncCode()}
              >
                复制码
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={syncBusy}
                onClick={() => void pushToCloud()}
              >
                {syncBusy ? "同步中…" : "上传至云端"}
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={syncBusy}
                onClick={() => void pullFromCloud(syncCode)}
              >
                从云端拉取
              </button>
              <button
                type="button"
                className="subtle-link"
                onClick={() => {
                  setSyncCode("");
                  writeStoredSyncCode("");
                  notify("已解绑本机同步码（本地数据保留）");
                }}
              >
                解绑
              </button>
            </div>
          ) : (
            <div className="sync-bar-controls">
              <button
                type="button"
                className="primary-button"
                disabled={syncBusy}
                onClick={() => void createCloudSync()}
              >
                {syncBusy ? "生成中…" : "开启云同步（生成码）"}
              </button>
              <input
                type="text"
                className="sync-input"
                placeholder="输入 BY-XXXX-XXXX"
                value={syncInput}
                onChange={(event) => setSyncInput(event.target.value)}
                aria-label="输入跨端同步码"
              />
              <button
                type="button"
                className="secondary-button"
                disabled={syncBusy || !syncInput.trim()}
                onClick={() => void pullFromCloud(syncInput, true)}
              >
                绑定并拉取
              </button>
            </div>
          )}
        </div>
        {syncUpdatedAt && (
          <p className="subtle-meta" style={{ margin: "6px 0 0" }}>
            最近云同步时间：{syncUpdatedAt.slice(0, 19).replace("T", " ")} UTC
          </p>
        )}
      </section>

      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        onChange={(event) => void handleImportJson(event)}
      />

      {items.length === 0 ? (
        <div className="empty-state">
          <div className="empty-mark">☆</div>
          <h3>还没有关注任何院系或推免专栏</h3>
          <p>
            前往首页「院校导航」搜索学校或学院（如“国科大 计算所”“清华 计算机”），点「☆ 关注」即可加入这里。也可输入上方同步码拉取或导入 JSON 备份。
          </p>
          <div className="empty-actions">
            <Link href="/" className="primary-button">
              去院校导航收藏院系 →
            </Link>
            <button
              type="button"
              className="secondary-button"
              onClick={() => fileInputRef.current?.click()}
            >
              导入 JSON 备份
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="toolbar-card coverage-toolbar">
            <div className="navigator-filter-bar">
              <div className="pill-filter-row" role="tablist" aria-label="关注筛选">
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterMode === "all"}
                  className={`pill-btn ${filterMode === "all" ? "active" : ""}`}
                  onClick={() => setFilterMode("all")}
                >
                  全部 ({items.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterMode === "unchecked"}
                  className={`pill-btn ${filterMode === "unchecked" ? "active" : ""}`}
                  onClick={() => setFilterMode("unchecked")}
                >
                  今日待巡检 ({Math.max(0, items.length - checkedCount)})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterMode === "stale"}
                  className={`pill-btn ${filterMode === "stale" ? "active" : ""}`}
                  onClick={() => setFilterMode("stale")}
                >
                  需重点巡检 ({staleCount})
                </button>
              </div>

              <div className="pill-filter-row" aria-label="梯队与进度筛选">
                <button
                  type="button"
                  className={`toggle-chip ${tierFilter === "all" ? "active" : ""}`}
                  onClick={() => setTierFilter("all")}
                >
                  全部梯队
                </button>
                {TIER_TAGS.map((t) => (
                  <button
                    key={t.value || "none"}
                    type="button"
                    className={`toggle-chip ${tierFilter === t.value ? "active" : ""}`}
                    onClick={() => setTierFilter(t.value)}
                  >
                    {t.label}
                  </button>
                ))}
                <select
                  className="tier-select"
                  value={statusFilter}
                  onChange={(event) =>
                    setStatusFilter(event.target.value as "all" | AppStatus)
                  }
                  aria-label="按申请进度筛选"
                >
                  <option value="all">进度：全部</option>
                  {ALLOWED_APP_STATUSES.map((st) => (
                    <option key={st || "empty"} value={st}>
                      进度：{st || "未设置"}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`toggle-chip ${groupBySchool ? "active" : ""}`}
                  onClick={() => setGroupBySchool((v) => !v)}
                >
                  按学校分组
                </button>
              </div>
            </div>

            <div className="toolbar-filters saved-actions-row">
              <input
                type="search"
                className="toolbar-search"
                placeholder="筛选已关注学校、学院、梯队、进度或备注"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                aria-label="筛选已关注院系"
              />
              <button
                type="button"
                className="secondary-button"
                onClick={() => void copyUncheckedUrls()}
              >
                复制待巡检链接
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => void exportMarkdown()}
              >
                复制 Markdown
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={exportJsonBackup}
              >
                导出 JSON
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => fileInputRef.current?.click()}
              >
                导入 JSON
              </button>
              {confirmClear ? (
                <button
                  type="button"
                  className="danger-btn outline"
                  onClick={() => {
                    clearAll();
                    setConfirmClear(false);
                    notify("已清空全部关注院系");
                  }}
                >
                  确认清空
                </button>
              ) : (
                <button
                  type="button"
                  className="subtle-link"
                  onClick={() => setConfirmClear(true)}
                >
                  清空清单
                </button>
              )}
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="empty-state">
              <div className="empty-mark">✓</div>
              <h3>
                {filterMode === "unchecked"
                  ? "今日待巡检已全部完成"
                  : "没有匹配的关注项"}
              </h3>
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setFilterMode("all");
                  setTierFilter("all");
                  setStatusFilter("all");
                  setKeyword("");
                }}
              >
                查看全部关注项
              </button>
            </div>
          ) : groupedVisible ? (
            <div className="grouped-schools-wrap">
              {groupedVisible.map((grp) => (
                <section key={grp.institutionId} className="group-school-block">
                  <div className="group-school-head">
                    <SchoolEmblem
                      institutionId={grp.institutionId}
                      name={grp.schoolName}
                      size={28}
                      priority
                    />
                    <strong>
                      {grp.institutionId} {grp.schoolName}
                    </strong>
                    <span className="subtle-meta">{grp.rows.length} 项</span>
                  </div>
                  <div className="app-cards-list">{grp.rows.map(renderCard)}</div>
                </section>
              ))}
            </div>
          ) : (
            <div className="app-cards-list">{visible.map(renderCard)}</div>
          )}
        </>
      )}
    </section>
  );
}
