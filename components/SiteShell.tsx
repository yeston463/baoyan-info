"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useFollowedColleges } from "@/lib/followed-store";
import { useReadUpdates } from "@/lib/updates-read-store";
import { useUserStore } from "@/lib/user-store";

function NavContent() {
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const { count } = useFollowedColleges();
  const { readIds } = useReadUpdates();
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const isPortalGap = searchParams.get("tier") === "schoolPortalOnly";

  useEffect(() => {
    let cancelled = false;
    fetch("/api/updates?limit=20")
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { hasRecent?: boolean; data?: Array<{ id: string }> } | null) => {
        if (!cancelled && payload?.hasRecent && Array.isArray(payload.data)) {
          setRecentIds(payload.data.map((d) => d.id));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const hasUnreadUpdates = recentIds.some((id) => !readIds.has(id));

  const isNavHome =
    (pathname === "/" || pathname.startsWith("/coverage")) && !isPortalGap;
  const isSaved = pathname.startsWith("/saved");
  const isUpdates = pathname.startsWith("/updates");

  return (
    <nav className="main-nav" aria-label="主导航">
      <Link
        href="/"
        className={isNavHome ? "active" : undefined}
        aria-current={isNavHome ? "page" : undefined}
      >
        <span>院校导航</span>
      </Link>
      <Link
        href="/updates"
        className={isUpdates ? "active" : undefined}
        aria-current={isUpdates ? "page" : undefined}
      >
        <span>官网动态</span>
        {hasUnreadUpdates && <span className="nav-dot" aria-label="有未读官网动态" />}
      </Link>
      <Link
        href="/saved"
        className={isSaved ? "active" : undefined}
        aria-current={isSaved ? "page" : undefined}
      >
        <span>申请工作台</span>
        {count > 0 && (
          <span className="nav-badge" aria-label={`申请工作台共 ${count} 项`}>
            {count}
          </span>
        )}
      </Link>
      <Link
        href="/?tier=schoolPortalOnly"
        className={isPortalGap ? "active" : undefined}
        aria-current={isPortalGap ? "page" : undefined}
      >
        <span>待补直链</span>
      </Link>
    </nav>
  );
}

export function SiteShell({ children }: { children: ReactNode }) {
  const { toast } = useUserStore();

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      "serviceWorker" in navigator &&
      window.location.hostname !== "localhost" &&
      window.location.hostname !== "127.0.0.1"
    ) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
  }, []);

  return (
    <div className="site-shell">
      <header className="site-header">
        <div className="header-top-row">
          <Link className="brand" href="/" aria-label="保研信息网首页">
            <span className="brand-mark" aria-hidden>
              研
            </span>
            <span>保研信息网</span>
          </Link>

          <Suspense
            fallback={
              <nav className="main-nav" aria-label="主导航">
                <Link href="/">院校导航</Link>
                <Link href="/updates">官网动态</Link>
                <Link href="/saved">申请工作台</Link>
                <Link href="/?tier=schoolPortalOnly">待补直链</Link>
              </nav>
            }
          >
            <NavContent />
          </Suspense>

          <div className="header-action">
            <a
              href="https://github.com/yeston463/baoyan-info"
              target="_blank"
              rel="noreferrer"
              className="login-link"
            >
              GitHub <span aria-hidden>↗</span>
            </a>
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
          <p>
            收录全国 431 所推免资格高校与科研院所（含 112 所 211 / 39 所 985 基线、2025 新增备案 67 所及国科大与中科院院属研究所）官方入口；不自动抓取截止日期，具体公告与时间请以各校官网为准。
          </p>
        </div>
        <div className="footer-links">
          <Link href="/">院校导航</Link>
          <Link href="/updates">官网动态</Link>
          <Link href="/saved">申请工作台</Link>
          <Link href="/?tier=schoolPortalOnly">待补直链</Link>
          <Link href="/coverage">覆盖明细</Link>
          <a href="https://github.com/yeston463/baoyan-info" target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
        <span className="footer-meta">431 所高校与院所 · 官方入口导航</span>
      </footer>

      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
