import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NoticeDetailClient } from "@/components/NoticeDetailClient";
import { getNotice, notices } from "@/lib/notices";

export function generateStaticParams() {
  return notices.map((notice) => ({ id: notice.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const notice = getNotice(id);
  if (!notice) {
    return { title: "未找到通知｜保研信息网" };
  }
  return {
    title: `${notice.school} · ${notice.title}｜保研信息网`,
    description: notice.summary,
  };
}

export default async function NoticeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ batch?: string }>;
}) {
  const { id } = await params;
  const { batch } = await searchParams;
  const notice = getNotice(id);

  if (!notice) {
    notFound();
  }

  return <NoticeDetailClient notice={notice} initialBatchId={batch} />;
}
