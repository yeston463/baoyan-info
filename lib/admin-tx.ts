import { NextResponse } from "next/server";

/**
 * 解析乐观并发控制 expectedVersion（正整数）。
 */
export function parseExpectedVersion(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1) {
    return raw;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const n = Number.parseInt(raw.trim(), 10);
    if (Number.isInteger(n) && n >= 1) return n;
  }
  return null;
}

/**
 * 统一 409 并发冲突响应体，携带最新可比较记录快照。
 */
export function versionConflictResponse(
  latest: Record<string, unknown> | null,
  message = "该记录已被其他操作修改，请先核对最新内容后再提交。",
) {
  return NextResponse.json(
    {
      error: "VERSION_CONFLICT",
      message,
      latest,
    },
    { status: 409, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * 检测 PostgreSQL 42703 undefined_column 或 42P01 undefined_table，用于旧库未迁移时的兼容只读降级。
 */
export function isDbSchemaMissingError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const obj = err as { code?: unknown; message?: unknown };
  const code = String(obj.code ?? "");
  if (code === "42703" || code === "42P01") return true;
  const msg = String(obj.message ?? "");
  return /column .+ does not exist|relation .+ does not exist/i.test(msg);
}