import fs from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProgramDetailClient } from "@/components/ProgramDetailClient";
import { loadCuratedProgramById, loadCuratedPrograms } from "@/lib/curated-programs";
import { parseAndVerifySnapshotJson } from "@/lib/programs-snapshot";

/**
 * 允许旧静态构建后新增的项目 ID 经动态路由打开（配合 DB 切换开关）。
 */
export const dynamicParams = true;

function isProgramExplicitlyUnpublished(id: string): boolean {
  try {
    const raw = fs.readFileSync(
      path.join(process.cwd(), "public", "data", "curated-programs.json"),
      "utf8",
    );
    const parsed = parseAndVerifySnapshotJson(raw);
    return parsed.ok && parsed.snapshot.unpublishedIds.includes(id);
  } catch {
    return false;
  }
}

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
  if (isProgramExplicitlyUnpublished(id)) {
    return { title: "该项目已下架｜保研信息网" };
  }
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
  if (isProgramExplicitlyUnpublished(id)) {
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
  const found = loadCuratedProgramById(id);
  if (!found) notFound();
  return (
    <ProgramDetailClient
      program={found.program}
      siblings={found.siblings}
    />
  );
}
