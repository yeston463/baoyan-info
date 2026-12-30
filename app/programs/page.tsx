import type { Metadata } from "next";
import { connection } from "next/server";
import { ProgramsClient } from "@/components/ProgramsClient";
import { getProgramsReadMode, getPublicPrograms } from "@/lib/program-repository";
import { loadSearchableSchools } from "@/lib/school-search-server";

export const metadata: Metadata = {
  title: "招生项目库（精选试点）｜保研信息网",
  description:
    "覆盖头部高校与科研院所推免结构化招生项目：支持多维筛选、卡片与表格双视图及独立详情页。",
};

export default async function ProgramsPage() {
  if (getProgramsReadMode() !== "static") {
    await connection();
  }
  const { programs, pilotScope, updatedAt } = await getPublicPrograms();
  const searchSchools = loadSearchableSchools();
  return (
    <ProgramsClient
      programs={programs}
      pilotScope={pilotScope}
      updatedAt={updatedAt}
      searchSchools={searchSchools}
    />
  );
}
