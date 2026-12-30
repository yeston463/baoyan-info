import crypto from "node:crypto";
import type { LinkedAnnouncementInput } from "./admin-programs";

export type PreparedAnnouncementRow = {
  id: string;
  feed_update_id: string | null;
  article_url: string;
  article_title: string | null;
  published_date: string | null;
  relation_kind: string;
};

/**
 * 去重并规范化待写入 program_announcement 的行集合（供单条原子 CTE jsonb_to_recordset 使用）。
 */
export function prepareAnnouncementSyncPayload(
  links: ReadonlyArray<LinkedAnnouncementInput>,
): {
  rowsJson: string;
  urls: string[];
  rows: PreparedAnnouncementRow[];
} {
  const seen = new Set<string>();
  const rows: PreparedAnnouncementRow[] = [];
  for (const ln of links) {
    const url = (ln.articleUrl ?? "").trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    rows.push({
      id: crypto.randomBytes(16).toString("hex"),
      feed_update_id: ln.feedUpdateId?.trim() || null,
      article_url: url,
      article_title: ln.articleTitle?.trim() || null,
      published_date: ln.publishedDate?.trim() || null,
      relation_kind: (ln.relationKind || "primary").trim(),
    });
  }
  return {
    rowsJson: JSON.stringify(rows),
    urls: rows.map((r) => r.article_url),
    rows,
  };
}

/**
 * 事务提交成功后执行缓存失效与 Next.js revalidatePath；
 * 缓存异常绝不能抛出或误报为数据库回滚，而是返回明确告警状态。
 */
export async function invalidateProgramCachesAfterCommit(
  bumpFn: () => Promise<boolean>,
  revalidateFn?: () => void,
): Promise<{ cacheCleared: boolean; cacheWarning: string | null }> {
  let cacheCleared = true;
  const warnings: string[] = [];
  try {
    const ok = await bumpFn();
    if (!ok) {
      cacheCleared = false;
      warnings.push("Redis 代际缓存刷新失败（数据库变更已成功提交，可稍后重试刷新）");
    }
  } catch (err) {
    cacheCleared = false;
    warnings.push(
      `Redis 刷新异常（数据库变更已成功提交）：${err instanceof Error ? err.message : "unknown"}`,
    );
  }
  if (revalidateFn) {
    try {
      revalidateFn();
    } catch (err) {
      cacheCleared = false;
      warnings.push(
        `ISR 路径刷新异常（数据库变更已成功提交）：${err instanceof Error ? err.message : "unknown"}`,
      );
    }
  }
  return {
    cacheCleared,
    cacheWarning: warnings.length > 0 ? warnings.join("；") : null,
  };
}
