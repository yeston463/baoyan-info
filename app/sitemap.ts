import fs from "node:fs";
import path from "node:path";
import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { getProgramsReadMode, getPublicPrograms } from "@/lib/program-repository";
import type { Institution } from "@/lib/types";

const BASE_URL = "https://baoyan-info.vercel.app";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (getProgramsReadMode() !== "static") {
    await connection();
  }
  const covPath = path.join(process.cwd(), "public", "data", "coverage-index.json");
  const parsed = JSON.parse(fs.readFileSync(covPath, "utf8")) as {
    data: Institution[];
  };
  const { programs } = await getPublicPrograms();
  const now = new Date();
  return [
    { url: BASE_URL, lastModified: now, changeFrequency: "weekly", priority: 1 },
    {
      url: `${BASE_URL}/programs`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${BASE_URL}/updates`,
      lastModified: now,
      changeFrequency: "daily",
      priority: 0.85,
    },
    {
      url: `${BASE_URL}/saved`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.6,
    },
    {
      url: `${BASE_URL}/coverage`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.7,
    },
    ...programs.map((prog) => ({
      url: `${BASE_URL}/programs/${prog.id}`,
      lastModified: now,
      changeFrequency: "weekly" as const,
      priority: 0.85,
    })),
    ...parsed.data.map((inst) => ({
      url: `${BASE_URL}/schools/${inst.id}`,
      lastModified: now,
      changeFrequency: "monthly" as const,
      priority: inst.moe985 ? 0.9 : inst.moe211 || inst.doubleFirstClass ? 0.8 : 0.7,
    })),
  ];
}
