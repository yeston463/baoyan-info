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
  const { items: followedItems, count } = useFollowedColleges();
  const { baselineInitialized, initBaselineIfNeeded, isPostBaseline } = useReadUpdates();
  const [feedRows, setFeedRows] = useState<Array<{ id: string; institutionId: string }>>([]);
  const isPortalGap = searchParams.get("tier") === "schoolPortalOnly";

  useEffect(() => {
    let cancelled = false;
    fetch("/api/updates?limit=120")
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { data?: Array<{ id: string; institutionId: string }> } | null) => {
        if (cancelled || !payload || !Array.isArray(payload.data)) return;
        setFeedRows(payload.data);
        // 首次访问自动建立历史基线，新用户不会被 115 条历史公告点亮红点
        initBaselineIfNeeded(payload.data.map((d) => d.id));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [initBaselineIfNeeded]);

  // 仅当存在「基线之后新增 + 已关注学校」且尚未阅读的公告时才显示红点
  const followedSchoolIds = new Set(followedItems.map((i) => i.institutionId));
  const hasFollowedNewUpdate =
    baselineInitialized &&
    followedSchoolIds.size > 0 &&
    feedRows.some((r) => followedSchoolIds.has(r.institutionId) && isPostBaseline(r.id));

  const isNavHome =
    (pathname === "/" || pathname.startsWith("/schools")) && !isPortalGap;
  const isUpdates = pathname.startsWith("/updates");
  const isSaved = pathname.startsWith("/saved") && searchParams.get("view") !== "calendar";
  const isCalendar =
    pathname.startsWith("/calendar") ||
    (pathname.startsWith("/saved") && searchParams.get("view") === "calendar");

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
        {hasFollowedNewUpdate && (
          <span className="nav-dot" aria-label="关注的学校有新公告" />
        )}
      </Link>
      <Link
        href="/saved"
        className={isSaved ? "active" : undefined}
        aria-current={isSaved ? "page" : undefined}
      >
        <span>我的申请</span>
        {count > 0 && (
          <span className="nav-badge" aria-label={`我的申请共 ${count} 条`}>
            {count}
          </span>
        )}
      </Link>
      <Link
        href="/saved?view=calendar"
        className={isCalendar ? "active" : undefined}
        aria-current={isCalendar ? "page" : undefined}
      >
        <span>日历</span>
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
                <Link href="/saved">我的申请</Link>
                <Link href="/saved?view=calendar">日历</Link>
              </nav>
            }
          >
            <NavContent />
          </Suspense>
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
            收录全国 431 所推免资格高校与科研院所官方入口。不自动抓取或猜测截止日期，具体公告与时间请以各校官网为准。
          </p>
        </div>
        <div className="footer-links">
          <Link href="/">院校导航</Link>
          <Link href="/updates">官网动态</Link>
          <Link href="/saved">我的申请</Link>
          <Link href="/saved?view=calendar">日历</Link>
          <Link href="/?tier=schoolPortalOnly">待补直链</Link>
          <Link href="/coverage">数据说明</Link>
          <a href="https://github.com/yeston463/baoyan-info" target="_blank" rel="noreferrer">
            GitHub ↗
          </a>
        </div>
        <span className="footer-meta">免注册 · 本地优先 · 官方入口导航</span>
      </footer>

      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
