import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProgramDetailClient } from "@/components/ProgramDetailClient";
import { loadCuratedProgramById, loadCuratedPrograms } from "@/lib/curated-programs";

export function generateStaticParams() {
  const { programs } = loadCuratedPrograms();
  return programs.map((p) => ({ id: p.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const found = loadCuratedProgramById(id);
  if (!found) {
    return { title: "项目未找到｜保研信息网" };
  }
  const { program } = found;
  return {
    title: `${program.schoolName} ${program.admissionYear}级 ${program.programType}｜保研信息网`,
    description: `${program.title}。报名窗口：${program.applyWindowText}；英语要求：${program.englishRequirement}；含材料清单与官方原文直链。`,
    openGraph: {
      title: `${program.schoolName} · ${program.title}`,
      description: `报名窗口参考：${program.applyWindowText}（核验于 ${program.verifiedAt}）`,
    },
  };
}

export default async function ProgramDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const found = loadCuratedProgramById(id);
  if (!found) notFound();
  return (
    <ProgramDetailClient
      program={found.program}
      siblings={found.siblings}
    />
  );
}
