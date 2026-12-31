import fs from "node:fs";
import path from "node:path";
import { getSiteUrl } from "@/lib/site-url";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ChannelMetaItem } from "@/components/OfficialChannelsBlock";
import { SchoolDetailClient } from "@/components/SchoolDetailClient";
import type { CoverageDetailResponse, Institution } from "@/lib/types";

const DATA_DIR = path.join(process.cwd(), "public", "data");

function loadChannels(id: string): ChannelMetaItem[] {
  const chPath = path.join(DATA_DIR, "official-channels.json");
  if (!fs.existsSync(chPath)) return [];
  const parsed = JSON.parse(fs.readFileSync(chPath, "utf8")) as {
    data?: Record<string, ChannelMetaItem[]>;
  };
  return parsed.data?.[id] ?? [];
}

function loadAllIds(): string[] {
  const raw = fs.readFileSync(path.join(DATA_DIR, "coverage-index.json"), "utf8");
  const parsed = JSON.parse(raw) as { data: Institution[] };
  return parsed.data.map((item) => item.id);
}

function loadSchoolDetail(id: string): CoverageDetailResponse | null {
  if (!/^\d{3}$/.test(id)) return null;
  const filePath = path.join(DATA_DIR, "schools", `${id}.json`);
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw) as { data?: CoverageDetailResponse };
  return parsed.data ?? null;
}

export function generateStaticParams() {
  return loadAllIds().map((id) => ({ id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const detail = loadSchoolDetail(id);
  if (!detail) {
    return { title: "院校未找到｜保研信息网" };
  }
  const { institution } = detail;
  const name = institution.currentDisplayName ?? institution.canonicalName;
  const tags = [
    institution.moe985 ? "985" : "",
    institution.moe211 && !institution.moe985 ? "211" : "",
    !institution.moe211 && institution.doubleFirstClass ? "双一流" : "",
    institution.added2025 ? "2025新增推免" : "",
  ]
    .filter(Boolean)
    .join(" / ");
  const desc = `收录 ${name}（${institution.province}${tags ? ` · ${tags}` : ""}）共 ${detail.colleges.length} 个候选二级学术单元/研究所、${detail.tuimianColumns.length} 条推免/夏令营官方入口，支持本地关注与每日巡检。`;
  return {
    title: `${name}（${id}）推免专栏与二级学院入口｜保研信息网`,
    description: desc,
    openGraph: {
      title: `${name} 推免与二级学院官方入口｜保研信息网`,
      description: desc,
      url: `${getSiteUrl()}/schools/${id}`,
    },
  };
}

export default async function SchoolDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const detail = loadSchoolDetail(id);
  if (!detail) notFound();
  return <SchoolDetailClient detail={detail} initialChannels={loadChannels(id)} />;
}
