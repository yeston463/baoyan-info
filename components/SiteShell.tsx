"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { useFollowedColleges } from "@/lib/followed-store";
import { useUserStore } from "@/lib/user-store";

function NavContent() {
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const { count } = useFollowedColleges();
  const isManualReview = searchParams.get("tier") === "manualReview";

  const isNavHome =
    (pathname === "/" || pathname.startsWith("/coverage")) && !isManualReview;
  const isSaved = pathname.startsWith("/saved");
  const isGaps = isManualReview;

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
        href="/saved"
        className={isSaved ? "active" : undefined}
        aria-current={isSaved ? "page" : undefined}
      >
        <span>关注院系</span>
        {count > 0 && (
          <span className="nav-badge" aria-label={`已关注 ${count} 个院系或专栏`}>
            {count}
          </span>
        )}
      </Link>
      <Link
        href="/?tier=manualReview"
        className={isGaps ? "active" : undefined}
        aria-current={isGaps ? "page" : undefined}
      >
        <span>待补缺口</span>
      </Link>
    </nav>
  );
}

export function SiteShell({ children }: { children: ReactNode }) {
  const { toast } = useUserStore();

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
                <Link href="/saved">关注院系</Link>
                <Link href="/?tier=manualReview">待补缺口</Link>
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
            仅收录教育部 112 / 39 基线高校与二级学院的官方 .edu.cn 招生入口；不自动抓取截止日期，具体公告与时间请以各校官网为准。
          </p>
        </div>
        <div className="footer-links">
          <Link href="/">院校导航</Link>
          <Link href="/saved">关注院系</Link>
          <Link href="/?tier=manualReview">待补缺口</Link>
          <Link href="/coverage">覆盖明细</Link>
          <a href="https://github.com/yeston463/baoyan-info" target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
        <span className="footer-meta">112 所 211（含 39 所 985）· 官方入口导航</span>
      </footer>

      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
