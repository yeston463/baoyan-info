import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

let cachedUrl: string | null = null;
let cachedSql: NeonQueryFunction<false, false> | null = null;

function readDatabaseUrl(): string | null {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) return null;
  if (raw.startsWith("postgresql://") || raw.startsWith("postgres://")) {
    return raw;
  }
  return null;
}

/**
 * 仅在配置了标准 Neon / PostgreSQL 连接串（postgresql:// 或 postgres://）时启用。
 * 使用 @neondatabase/serverless HTTP 单次请求模式，不持有常驻 TCP 连接池，适配 Vercel Serverless。
 */
export function isNeonConfigured(): boolean {
  return readDatabaseUrl() !== null;
}

export function getNeonSql(): NeonQueryFunction<false, false> | null {
  const url = readDatabaseUrl();
  if (!url) return null;
  if (cachedSql && cachedUrl === url) return cachedSql;
  cachedUrl = url;
  cachedSql = neon(url);
  return cachedSql;
}

export async function pingNeon(): Promise<boolean> {
  const sql = getNeonSql();
  if (!sql) return false;
  await sql`SELECT 1 AS ok`;
  return true;
}
