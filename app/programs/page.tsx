import type { Metadata } from "next";
import { ProgramsClient } from "@/components/ProgramsClient";
import { loadCuratedPrograms } from "@/lib/curated-programs";

export const metadata: Metadata = {
  title: "招生项目库（精选试点）｜保研信息网",
  description:
    "14 所头部高校与国科大 2027 入学季推免接收政策结构化项目库：支持多年份/类型/地区/状态筛选、卡片与表格视图切换及独立详情页。",
};

export default function ProgramsPage() {
  const { programs, pilotScope, updatedAt } = loadCuratedPrograms();
  return (
    <ProgramsClient
      programs={programs}
      pilotScope={pilotScope}
      updatedAt={updatedAt}
    />
  );
}
