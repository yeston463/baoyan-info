"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useUserStore } from "@/lib/user-store";
import { LoginModal } from "./LoginModal";

const NAV_ITEMS = [
  { href: "/", label: "通知", match: (path: string) => path === "/" || path.startsWith("/notices/") },
  { href: "/calendar", label: "截止日历", match: (path: string) => path.startsWith("/calendar") },
  { href: "/me", label: "我的申请", match: (path: string) => path.startsWith("/me") },
  { href: "/coverage", label: "院校覆盖", match: (path: string) => path.startsWith("/coverage") },
];

export function SiteShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/";
  const { email, unreadCount, openLogin, toast } = useUserStore();

  return (
    <div className="site-shell">
      <div className="demo-strip">
        <span className="demo-pulse" aria-hidden />
        <span>
          交互预览 · 通知为虚构演示样例（基准时钟 2027-06-07 10:00 北京时间），院校名单为教育部 112 / 39 基线 ·{" "}
          <Link href="/coverage">查看覆盖口径</Link>
        </span>
      </div>

      <header className="site-header">
        <div className="header-top-row">
          <Link className="brand" href="/" aria-label="保研信息网首页">
            <span className="brand-mark" aria-hidden>
              研
            </span>
            <span>保研信息网</span>
          </Link>

          <nav className="main-nav" aria-label="主导航">
            {NAV_ITEMS.map((item) => {
              const active = item.match(pathname);
              const showBadge = item.href === "/me" && unreadCount > 0;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={active ? "active" : undefined}
                  aria-current={active ? "page" : undefined}
                >
                  <span>{item.label}</span>
                  {showBadge && (
                    <span className="nav-badge" aria-label={`${unreadCount} 条未读变更消息`}>
                      {unreadCount}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="header-action">
            {email ? (
              <Link className="login-link account-pill" href="/me" title={email}>
                <span className="account-dot" aria-hidden />
                <span className="account-label">{email.split("@")[0]}</span>
              </Link>
            ) : (
              <button
                type="button"
                className="login-link"
                onClick={() => openLogin("登录演示账号以体验收藏、申请清单和变更消息同步。")}
              >
                登录同步 <span aria-hidden>→</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main id="top">{children}</main>

      <footer id="about" className="site-footer">
        <div>
          <Link className="brand" href="/">
            <span className="brand-mark" aria-hidden>
              研
            </span>
            <span>保研信息网</span>
          </Link>
          <p>把分散的官方通知整理成能行动的申请清单；不代替学生向高校提交申请。</p>
        </div>
        <div className="footer-links">
          <Link href="/">通知检索</Link>
          <Link href="/calendar">截止日历</Link>
          <Link href="/me">我的申请</Link>
          <Link href="/coverage">院校覆盖</Link>
          <Link href="/admin">运营复核</Link>
          <a href="https://github.com/yeston463/baoyan-info" target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
        <span className="footer-meta">需求设计 v0.2 · 本地演示版</span>
      </footer>

      <LoginModal />

      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
