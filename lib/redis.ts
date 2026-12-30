import { Redis } from "@upstash/redis";

let cachedClient: Redis | null = null;
let cachedKey = "";

function readUpstashConfig(): { url: string; token: string } | null {
  const url = (
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    ""
  ).trim();
  const token = (
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    ""
  ).trim();
  if (!url || !token) return null;
  return { url, token };
}

/**
 * 仅使用 Upstash REST HTTP 客户端（@upstash/redis），严禁使用 ioredis 等长连接客户端。
 */
export function isUpstashConfigured(): boolean {
  return readUpstashConfig() !== null;
}

export function getUpstashRedis(): Redis | null {
  const cfg = readUpstashConfig();
  if (!cfg) return null;
  const sig = `${cfg.url}|${cfg.token.length}`;
  if (cachedClient && cachedKey === sig) return cachedClient;
  cachedKey = sig;
  cachedClient = new Redis({ url: cfg.url, token: cfg.token });
  return cachedClient;
}

export async function pingUpstash(): Promise<boolean> {
  const redis = getUpstashRedis();
  if (!redis) return false;
  const pong = await redis.ping();
  return pong === "PONG";
}

export async function cacheGetJson<T>(key: string): Promise<T | null> {
  const redis = getUpstashRedis();
  if (!redis) return null;
  try {
    const val = await redis.get<T>(key);
    return val ?? null;
  } catch {
    return null;
  }
}

export async function cacheSetJson(
  key: string,
  value: unknown,
  ttlSeconds: number,
): Promise<void> {
  const redis = getUpstashRedis();
  if (!redis) return;
  try {
    await redis.set(key, value, { ex: ttlSeconds });
  } catch {
    // 缓存写入失败不阻断主查询（fail-open）
  }
}

export async function cacheDeleteKey(key: string): Promise<boolean> {
  const redis = getUpstashRedis();
  if (!redis) return true;
  try {
    await redis.del(key);
    return true;
  } catch {
    // 缓存清理失败不阻断写操作，向调用方返回 false 供提示/记录
    return false;
  }
}

export async function checkRateLimit(
  bucketKey: string,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; remaining: number }> {
  const redis = getUpstashRedis();
  if (!redis) return { allowed: true, remaining: limit };
  try {
    const count = await redis.incr(bucketKey);
    if (count === 1) {
      await redis.expire(bucketKey, windowSeconds);
    }
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
    };
  } catch {
    return { allowed: true, remaining: limit };
  }
}

/**
 * 缓存代际版本号（用于公告纠错/隐藏/恢复、项目发布/下架时 O(1) 整体失效所有分页查询缓存）。
 */
export async function getCacheGeneration(namespace: string): Promise<number> {
  const redis = getUpstashRedis();
  if (!redis) return 0;
  try {
    const val = await redis.get<number>(`gen:${namespace}`);
    return typeof val === "number" && Number.isFinite(val) ? val : Number(val) || 0;
  } catch {
    return 0;
  }
}

export async function bumpCacheGeneration(namespace: string): Promise<boolean> {
  const redis = getUpstashRedis();
  if (!redis) return true;
  try {
    await redis.incr(`gen:${namespace}`);
    return true;
  } catch {
    return false;
  }
}
