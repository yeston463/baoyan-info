import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ProgramDetailClient } from "@/components/ProgramDetailClient";
import { loadCuratedPrograms } from "@/lib/curated-programs";
import { getProgramsReadMode, getPublicProgramById } from "@/lib/program-repository";

/**
 * 允许旧静态构建后新增的项目 ID 经动态路由打开（配合 PROGRAMS_READ_MODE=db）。
 */
export const dynamicParams = true;

export function generateStaticParams() {
  if (getProgramsReadMode() !== "static") return [];
  const { programs } = loadCuratedPrograms();
  return programs.map((p) => ({ id: p.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  if (getProgramsReadMode() !== "static") {
    await connection();
  }
  const { id } = await params;
  const found = await getPublicProgramById(id);
  if (found.status === "unpublished") {
    return { title: "该项目已下架｜保研信息网" };
  }
  if (found.status !== "found") {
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
  if (getProgramsReadMode() !== "static") {
    await connection();
  }
  const { id } = await params;
  const found = await getPublicProgramById(id);
  if (found.status === "unpublished") {
    return (
      <section className="page-section">
        <div className="login-gate-card">
          <p className="eyebrow">状态提示</p>
          <h1>该项目已下架或暂停公开</h1>
          <p>
            你已保存到「我的申请」工作台中的历史记录、备注与材料清单均不受影响，仍可继续查看与导出。
          </p>
          <div className="school-detail-actions">
            <Link href="/programs" className="primary-button">
              返回招生项目库
            </Link>
            <Link href="/saved" className="secondary-button">
              查看我的申请
            </Link>
          </div>
        </div>
      </section>
    );
  }
  if (found.status !== "found") notFound();
  return (
    <ProgramDetailClient
      program={found.program}
      siblings={found.siblings}
    />
  );
}
