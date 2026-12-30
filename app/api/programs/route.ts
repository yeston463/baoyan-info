import { NextRequest, NextResponse } from "next/server";
import { getPublicPrograms } from "@/lib/program-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 公开招生项目列表 API：严格通过统一数据访问层读取（遵循 PROGRAMS_READ_MODE）。
 * 绝不返回草稿或已下架项目。
 */
export async function GET(request: NextRequest) {
  const res = await getPublicPrograms();
  const q = (request.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase();
  const list = q
    ? res.programs.filter((p) =>
        `${p.id} ${p.institutionId} ${p.schoolName} ${p.collegeName} ${p.title}`
          .toLowerCase()
          .includes(q),
      )
    : res.programs;

  return NextResponse.json(
    {
      mode: res.mode,
      source: res.source,
      total: list.length,
      updatedAt: res.updatedAt,
      data: list,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
