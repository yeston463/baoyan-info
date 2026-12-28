const DEFAULT_TIMEOUT_MS = 3000;

/**
 * 若配置了 API_BASE_URL，则将 Next.js API Route 代理至 FastAPI 后端；
 * 未配置时返回 null，由路由回退到本地演示数据。
 */
export async function proxyBackendJson(
  pathAndQuery: string,
  options?: { authorization?: string | null },
): Promise<{ status: number; body: unknown } | null> {
  const baseUrl = process.env.API_BASE_URL?.trim().replace(/\/+$/, "");
  if (!baseUrl) return null;

  const headers: Record<string, string> = { Accept: "application/json" };
  if (options?.authorization) {
    headers.Authorization = options.authorization;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl}${pathAndQuery}`, {
      headers,
      cache: "no-store",
      signal: controller.signal,
    });
    const body = await response.json();
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}
