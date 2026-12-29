import type { Metadata } from "next";
import { ProgramsClient } from "@/components/ProgramsClient";
import { loadCuratedPrograms } from "@/lib/curated-programs";

export const metadata: Metadata = {
  title: "精选结构化招生项目（试点）｜保研信息网",
  description:
    "14 所头部高校与国科大 2027 入学季推免接收政策结构化卡片汇总：报名窗口、英语与排名要求、材料清单及官方直链。",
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
