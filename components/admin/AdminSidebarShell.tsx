"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { AdminRole } from "@/lib/admin-auth";

export type AdminNavItem = {
  key: string;
  label: string;
  badge?: number;
  disabled?: boolean;
};

export type AdminPrincipalView = {
  id: string;
  name: string;
  role: AdminRole;
};

const ROLE_LABELS: Record<AdminRole, string> = {
  viewer: "只读观察员",
  editor: "内容编辑",
  admin: "管理员",
};

export function AdminSidebarShell({
  items,
  activeKey,
  onSelect,
  principal,
  onRefresh,
  onLogout,
  refreshing = false,
  pageTitle,
  pageSubtitle,
  children,
}: {
  items: AdminNavItem[];
  activeKey: string;
  onSelect: (key: string) => void;
  principal: AdminPrincipalView | null;
  onRefresh?: () => void;
  onLogout: () => void;
  refreshing?: boolean;
  pageTitle: string;
  pageSubtitle?: string;
  children: ReactNode;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handleSelect = (key: string) => {
    onSelect(key);
    setDrawerOpen(false);
  };

  return (
    <div className="admin-ops-shell">
      <aside
        className={`admin-ops-sidebar ${drawerOpen ? "open" : ""}`}
        aria-label="后台模块导航"
      >
        <div className="admin-ops-brand">
          <span className="admin-ops-brand-mark" aria-hidden="true">
            研
          </span>
          <div>
            <strong>保研运营后台</strong>
            <span className="admin-ops-brand-sub">真实数据 · 审校发布</span>
          </div>
          <button
            type="button"
            className="admin-ops-drawer-close"
            aria-label="关闭菜单"
            onClick={() => setDrawerOpen(false)}
          >
            ×
          </button>
        </div>

        <nav className="admin-ops-nav">
          {items.map((item) => {
            const active = item.key === activeKey;
            return (
              <button
                key={item.key}
                type="button"
                className={`admin-ops-nav-btn ${active ? "active" : ""}`}
                aria-current={active ? "page" : undefined}
                disabled={item.disabled}
                onClick={() => handleSelect(item.key)}
              >
                <span className="admin-ops-nav-label">{item.label}</span>
                {typeof item.badge === "number" && item.badge > 0 && (
                  <span className="admin-ops-nav-badge">{item.badge}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="admin-ops-sidebar-foot">
          <Link href="/" className="subtle-link">
            ← 返回学生端首页
          </Link>
        </div>
      </aside>

      {drawerOpen && (
        <div
          className="admin-ops-backdrop"
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      <div className="admin-ops-main">
        <header className="admin-ops-topbar">
          <div className="admin-ops-topbar-left">
            <button
              type="button"
              className="btn-ghost btn-sm admin-ops-menu-btn"
              onClick={() => setDrawerOpen(true)}
              aria-label="打开后台导航菜单"
            >
              菜单
            </button>
            <div className="admin-ops-title-group">
              <h1>{pageTitle}</h1>
              {pageSubtitle && <p className="subtle-meta">{pageSubtitle}</p>}
            </div>
          </div>

          <div className="admin-ops-topbar-right">
            {principal && (
              <span
                className={`admin-role-pill role-${principal.role}`}
                title={`操作者ID: ${principal.id}`}
              >
                {principal.name} · {ROLE_LABELS[principal.role]}
              </span>
            )}
            {onRefresh && (
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={onRefresh}
                disabled={refreshing}
              >
                {refreshing ? "刷新中…" : "刷新"}
              </button>
            )}
            <button type="button" className="btn-ghost btn-sm" onClick={onLogout}>
              退出
            </button>
          </div>
        </header>

        <div className="admin-ops-content">{children}</div>
      </div>
    </div>
  );
}
