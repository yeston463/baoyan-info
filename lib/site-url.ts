const DEFAULT_SITE_URL = "https://baoyan-info.meoy.top";

/**
 * 统一解析站点公开访问源（无尾部斜杠）。
 * 优先读取 NEXT_PUBLIC_SITE_URL，其次兼容 APP_BASE_URL，默认回退至 baoyan-info.meoy.top。
 * 注：lib/ics-export.ts 的 UID 命名空间保持稳定，不随域名迁移变更以免日历重复。
 */
export function getSiteUrl(): string {
  const raw = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.APP_BASE_URL ||
    ""
  ).trim();
  const candidate = raw || DEFAULT_SITE_URL;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return DEFAULT_SITE_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_SITE_URL;
  }
}

export function getSiteHost(): string {
  try {
    return new URL(getSiteUrl()).host;
  } catch {
    return "baoyan-info.meoy.top";
  }
}
