import crypto from "node:crypto";

const SENSITIVE_KEY_RE =
  /(token|secret|password|cookie|authorization|sync_?code|email_ciphertext|private_?key|api_?key)/i;

export function newAuditId(): string {
  return crypto.randomBytes(16).toString("hex");
}

/**
 * 递归脱敏审计快照，确保凭据、口令哈希、同步码、Cookie 或私人字段绝不落库到 audit_log。
 */
export function sanitizeAuditPayload(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditPayload(item));
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeAuditPayload(v);
      }
    }
    return out;
  }
  return value;
}

export type FieldDiffEntry = {
  field: string;
  before: unknown;
  after: unknown;
};

/**
 * 生成字段级变更差异，供版本对比、审核队列与审计日志展示使用。
 */
export function buildFieldDiff(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  ignoreKeys: ReadonlySet<string> = new Set(["updatedAt", "updated_at", "lastCheckedAt", "last_checked_at"]),
): FieldDiffEntry[] {
  const b = before ?? {};
  const a = after ?? {};
  const keys = Array.from(new Set([...Object.keys(b), ...Object.keys(a)])).sort();
  const diffs: FieldDiffEntry[] = [];
  for (const key of keys) {
    if (ignoreKeys.has(key)) continue;
    const bv = b[key] ?? null;
    const av = a[key] ?? null;
    if (JSON.stringify(bv) !== JSON.stringify(av)) {
      diffs.push({
        field: key,
        before: sanitizeAuditPayload(bv),
        after: sanitizeAuditPayload(av),
      });
    }
  }
  return diffs;
}