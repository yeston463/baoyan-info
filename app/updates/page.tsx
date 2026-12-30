import type { Metadata } from "next";
import { Suspense } from "react";
import { UpdatesFeedClient } from "@/components/UpdatesFeedClient";
import { loadSearchableSchools } from "@/lib/school-search-server";

export const metadata: Metadata = {
  title: "官网动态监测｜保研信息网",
  description:
    "定时监测允许公开访问的高校官方研招与推免专栏，仅提示新增公告标题与原文直链，不猜测截止日期。",
};

export default function UpdatesPage() {
  const schools = loadSearchableSchools();
  const schoolNameMap: Record<string, string> = {};
  for (const s of schools) {
    schoolNameMap[s.id] = s.currentDisplayName || s.canonicalName;
  }
  return (
    <Suspense
      fallback={
        <div className="page-section">
          <p className="subtle-meta">正在加载官网动态…</p>
        </div>
      }
    >
      <UpdatesFeedClient schoolNameMap={schoolNameMap} />
    </Suspense>
  );
}
