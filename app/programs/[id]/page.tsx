import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProgramDetailClient } from "@/components/ProgramDetailClient";
import { getPublicProgramById } from "@/lib/program-repository";

/**
 * 动态渲染并允许任意项目 ID 按需访问：
 * - static / shadow / db 三种模式均实时遵循 PROGRAMS_READ_MODE
 * - 避免 generateStaticParams + connection() 在 Next.js 16 触发 DYNAMIC_SERVER_USAGE (500)
 * - 防止已下架项目或 V1→V2 更新被旧 ISR 缓存残留
 */
export const dynamic = "force-dynamic";
export const dynamicParams = true;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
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
