import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { SavedCollegesWorkspace } from "@/components/SavedCollegesWorkspace";
import { getProgramsReadMode, getPublicPrograms } from "@/lib/program-repository";
import { loadSearchableSchools } from "@/lib/school-search-server";
import { toCatalogSnapshots } from "@/lib/sync-merge";

export const metadata: Metadata = {
  title: "我的申请｜保研信息网",
  description: "保研申请工作台：管理意向关注与正式申请、日程冲突检测、材料清单、多院系对比及静态 ICS/CSV 导出。",
};

export default async function SavedPage() {
  if (getProgramsReadMode() !== "static") {
    await connection();
  }
  const { programs } = await getPublicPrograms();
  const catalogSnapshots = toCatalogSnapshots(programs);
  const searchSchools = loadSearchableSchools();
  return (
    <Suspense fallback={<div className="page-section"><p className="subtle-meta">加载申请工作台…</p></div>}>
      <SavedCollegesWorkspace
        catalogSnapshots={catalogSnapshots}
        searchSchools={searchSchools}
      />
    </Suspense>
  );
}
