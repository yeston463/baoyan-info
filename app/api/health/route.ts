import { NextResponse } from "next/server";
import { isNeonConfigured, pingNeon } from "@/lib/neon";
import { isUpstashConfigured, pingUpstash } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  let dbStatus: "ok" | "unconfigured" | "error" = isNeonConfigured() ? "error" : "unconfigured";
  let redisStatus: "ok" | "unconfigured" | "error" = isUpstashConfigured()
    ? "error"
    : "unconfigured";

  if (isNeonConfigured()) {
    try {
      dbStatus = (await pingNeon()) ? "ok" : "error";
    } catch {
      dbStatus = "error";
    }
  }

  if (isUpstashConfigured()) {
    try {
      redisStatus = (await pingUpstash()) ? "ok" : "error";
    } catch {
      redisStatus = "error";
    }
  }

  const healthy = dbStatus !== "error" && redisStatus !== "error";
  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      runtime: "nextjs-serverless",
      database: dbStatus,
      redis: redisStatus,
      timezone: process.env.TZ || "Asia/Shanghai",
      checkedAt: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503 },
  );
}
