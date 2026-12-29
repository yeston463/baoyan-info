/** 纯浏览器安全版主页 URL 判断（不引用 node:fs） */
export function isLikelyHomepageUrl(
  url: string | undefined,
  rootDomain?: string | null,
): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const p = parsed.pathname.replace(/\/+$/, "");
    const isRootPath = ["", "/index.html", "/index.htm", "/default.htm", "/index.jsp"].includes(p);
    if (!isRootPath || parsed.search) return false;
    if (!rootDomain) return true;
    const strip = (h: string) => h.trim().toLowerCase().replace(/^www\./, "");
    return strip(parsed.hostname) === strip(rootDomain);
  } catch {
    return false;
  }
}
