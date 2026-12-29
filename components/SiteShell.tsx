"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useFollowedColleges } from "@/lib/followed-store";
import { useReadUpdates } from "@/lib/updates-read-store";
import { useUserStore } from "@/lib/user-store";

function useHashSnapshot(): string {
  const [hash, setHash] = useState("");
  useEffect(() => {
    const sync = () => setHash(window.location.hash || "");
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  return hash;
}

function useSoftKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.visualViewport) return;
    const vv = window.visualViewport;
    let baseHeight = vv.height;
    const onResize = () => {
      if (vv.height > baseHeight) baseHeight = vv.height;
      setOpen(baseHeight - vv.height > 150);
    };
    vv.addEventListener("resize", onResize);
    return () => vv.removeEventListener("resize", onResize);
  }, []);
  return open;
}

function NavContent({
  onHasFollowedNew,
}: {
  onHasFollowedNew: (val: boolean) => void;
}) {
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
        initBaselineIfNeeded(payload.data.map((d) => d.id));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [initBaselineIfNeeded]);

  const followedSchoolIds = new Set(followedItems.map((i) => i.institutionId));
  const hasFollowedNewUpdate =
    baselineInitialized &&
    followedSchoolIds.size > 0 &&
    feedRows.some((r) => followedSchoolIds.has(r.institutionId) && isPostBaseline(r.id));

  useEffect(() => {
    onHasFollowedNew(hasFollowedNewUpdate);
  }, [hasFollowedNewUpdate, onHasFollowedNew]);

  const isNavHome =
    (pathname === "/" || pathname.startsWith("/schools")) && !isPortalGap;
  const isUpdates = pathname.startsWith("/updates");
  const isPrograms = pathname.startsWith("/programs");
  const isSaved = pathname.startsWith("/saved") && searchParams.get("view") !== "calendar";
  const isCalendar =
    pathname.startsWith("/calendar") ||
    (pathname.startsWith("/saved") && searchParams.get("view") === "calendar");
  const isMe = pathname.startsWith("/me");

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
        href="/programs"
        className={isPrograms ? "active" : undefined}
        aria-current={isPrograms ? "page" : undefined}
      >
        <span>精选项目</span>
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
      <Link
        href="/me"
        className={isMe ? "active" : undefined}
        aria-current={isMe ? "page" : undefined}
      >
        <span>我的</span>
      </Link>
    </nav>
  );
}

function MobileBottomNav({ hasFollowedNew }: { hasFollowedNew: boolean }) {
  const pathname = usePathname() || "/";
  const nativeHash = useHashSnapshot();
  const [clickedHash, setClickedHash] = useState<string | null>(null);
  const keyboardOpen = useSoftKeyboardOpen();
  const { count } = useFollowedColleges();

  useEffect(() => {
    const clear = () => setClickedHash(null);
    window.addEventListener("hashchange", clear);
    window.addEventListener("popstate", clear);
    return () => {
      window.removeEventListener("hashchange", clear);
      window.removeEventListener("popstate", clear);
    };
  }, []);

  if (keyboardOpen) return null;

  // Next.js <Link href="/#school-list"> 可能跳过原生 hashchange，结合点击态与真实 hash 确保独立激活态
  const effectiveHash =
    pathname !== "/" ? "" : clickedHash !== null ? clickedHash : nativeHash;
  const isSchoolSection =
    pathname.startsWith("/schools") || (pathname === "/" && effectiveHash === "#school-list");
  const isHome = pathname === "/" && !isSchoolSection;
  const isUpdates = pathname.startsWith("/updates");
  const isSaved = pathname.startsWith("/saved") || pathname.startsWith("/calendar");
  const isMe = pathname.startsWith("/me") || pathname.startsWith("/coverage");

  return (
    <nav className="mobile-bottom-nav" aria-label="移动端主导航">
      <Link
        href="/"
        onClick={() => setClickedHash("")}
        className={isHome ? "active" : undefined}
        aria-current={isHome ? "page" : undefined}
      >
        <span className="mob-nav-icon" aria-hidden>⌂</span>
        <span>首页</span>
      </Link>
      <Link
        href="/#school-list"
        onClick={() => setClickedHash("#school-list")}
        className={isSchoolSection ? "active" : undefined}
        aria-current={isSchoolSection ? "page" : undefined}
      >
        <span className="mob-nav-icon" aria-hidden>▤</span>
        <span>院校</span>
      </Link>
      <Link
        href="/updates"
        className={isUpdates ? "active" : undefined}
        aria-current={isUpdates ? "page" : undefined}
      >
        <span className="mob-nav-icon" aria-hidden>
          ◈
          {hasFollowedNew && <span className="mob-nav-dot" aria-label="有关注动态" />}
        </span>
        <span>动态</span>
      </Link>
      <Link
        href="/saved"
        className={isSaved ? "active" : undefined}
        aria-current={isSaved ? "page" : undefined}
      >
        <span className="mob-nav-icon" aria-hidden>
          ✓
          {count > 0 && (
            <span className="mob-nav-badge" aria-label={`共 ${count} 条申请`}>
              {count > 99 ? "99" : count}
            </span>
          )}
        </span>
        <span>申请</span>
      </Link>
      <Link
        href="/me"
        className={isMe ? "active" : undefined}
        aria-current={isMe ? "page" : undefined}
      >
        <span className="mob-nav-icon" aria-hidden>◉</span>
        <span>我的</span>
      </Link>
    </nav>
  );
}

export function SiteShell({ children }: { children: ReactNode }) {
  const { toast } = useUserStore();
  const [hasFollowedNew, setHasFollowedNew] = useState(false);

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
                <Link href="/me">我的</Link>
              </nav>
            }
          >
            <NavContent onHasFollowedNew={setHasFollowedNew} />
          </Suspense>

          <Link href="/saved?view=calendar" className="mobile-header-cal-link">
            日历
          </Link>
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
          <Link href="/programs">精选项目</Link>
          <Link href="/saved">我的申请</Link>
          <Link href="/saved?view=calendar">日历</Link>
          <Link href="/me">我的与设置</Link>
          <Link href="/?tier=schoolPortalOnly">待补直链</Link>
          <Link href="/coverage">数据说明</Link>
          <a href="https://github.com/yeston463/baoyan-info" target="_blank" rel="noreferrer">
            GitHub ↗
          </a>
        </div>
        <span className="footer-meta">免注册 · 本地优先 · 官方入口导航</span>
      </footer>

      <MobileBottomNav hasFollowedNew={hasFollowedNew} />

      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
