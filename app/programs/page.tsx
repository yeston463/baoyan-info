import type { Metadata } from "next";
import { ProgramsClient } from "@/components/ProgramsClient";
import { loadCuratedPrograms } from "@/lib/curated-programs";
import { loadSearchableSchools } from "@/lib/school-search-server";

export const metadata: Metadata = {
  title: "招生项目库（精选试点）｜保研信息网",
  description:
    "覆盖 14 所头部高校与国科大 2027 入学季 33 项校级/学院级/中科院研究所推免结构化招生项目：支持多维筛选、卡片与表格双视图及独立详情页。",
};

export default function ProgramsPage() {
  const { programs, pilotScope, updatedAt } = loadCuratedPrograms();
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
