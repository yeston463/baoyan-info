import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { NextRequest } from "next/server";
import { buildFieldDiff, sanitizeAuditPayload } from "../lib/admin-audit";
import {
  ADMIN_COOKIE_NAME,
  authorizeAdminRole,
  createAdminSessionCookieValue,
  hasAdminRole,
  parseAdminSessionCookieValue,
  resolveAdminPrincipal,
  verifyOperatorToken,
} from "../lib/admin-auth";
import { parseExpectedVersion } from "../lib/admin-tx";

function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

function makeReq(headers: Record<string, string> = {}, cookieVal?: string): NextRequest {
  const h = new Headers(headers);
  if (cookieVal) {
    h.set("cookie", `${ADMIN_COOKIE_NAME}=${cookieVal}`);
  }
  return new NextRequest("http://localhost:3000/api/admin/overview", { headers: h });
}

test("RBAC hierarchy and unconfigured fail-closed behavior", () => {
  assert.equal(hasAdminRole("admin", "admin"), true);
  assert.equal(hasAdminRole("admin", "editor"), true);
  assert.equal(hasAdminRole("editor", "viewer"), true);
  assert.equal(hasAdminRole("editor", "admin"), false);
  assert.equal(hasAdminRole("viewer", "editor"), false);
  assert.equal(hasAdminRole("viewer", "admin"), false);

  const prevAdmin = process.env.ADMIN_TOKEN;
  const prevOps = process.env.ADMIN_OPERATORS_JSON;
  try {
    delete process.env.ADMIN_TOKEN;
    delete process.env.ADMIN_OPERATORS_JSON;
    const res = resolveAdminPrincipal(makeReq({ "x-admin-token": "anything" }));
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 403);
      assert.equal(res.code, "ADMIN_UNCONFIGURED");
    }
  } finally {
    if (prevAdmin === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = prevAdmin;
    if (prevOps === undefined) delete process.env.ADMIN_OPERATORS_JSON;
    else process.env.ADMIN_OPERATORS_JSON = prevOps;
  }
});

test("Named operators RBAC: viewer/editor/admin tokens and role enforcement", () => {
  const prevAdmin = process.env.ADMIN_TOKEN;
  const prevOps = process.env.ADMIN_OPERATORS_JSON;
  try {
    process.env.ADMIN_TOKEN = "super-secret-admin";
    process.env.ADMIN_OPERATORS_JSON = JSON.stringify([
      { id: "v1", name: "只读观察员", role: "viewer", tokenSha256: sha256Hex("tok-viewer") },
      { id: "e1", name: "内容编辑", role: "editor", tokenSha256: sha256Hex("tok-editor") },
      { id: "a1", name: "运营管理", role: "admin", tokenSha256: sha256Hex("tok-admin") },
    ]);

    assert.equal(verifyOperatorToken("super-secret-admin")?.role, "admin");
    assert.equal(verifyOperatorToken("tok-viewer")?.id, "v1");
    assert.equal(verifyOperatorToken("tok-editor")?.role, "editor");
    assert.equal(verifyOperatorToken("tok-admin")?.id, "a1");
    assert.equal(verifyOperatorToken("wrong"), null);

    // 未登录 -> 401
    const unauth = authorizeAdminRole(makeReq(), "viewer");
    assert.equal(unauth.ok, false);
    if (!unauth.ok) assert.equal(unauth.status, 401);

    // viewer 读通过、写 403
    assert.equal(authorizeAdminRole(makeReq({ "x-admin-token": "tok-viewer" }), "viewer").ok, true);
    const vWrite = authorizeAdminRole(makeReq({ "x-admin-token": "tok-viewer" }), "editor");
    assert.equal(vWrite.ok, false);
    if (!vWrite.ok) {
      assert.equal(vWrite.status, 403);
      assert.equal(vWrite.code, "FORBIDDEN_ROLE");
    }

    // editor 可编草稿，不能执行 admin 操作
    assert.equal(authorizeAdminRole(makeReq({ "x-admin-token": "tok-editor" }), "editor").ok, true);
    const eAdmin = authorizeAdminRole(makeReq({ "x-admin-token": "tok-editor" }), "admin");
    assert.equal(eAdmin.ok, false);
    if (!eAdmin.ok) assert.equal(eAdmin.status, 403);

    // admin 全部放行
    assert.equal(authorizeAdminRole(makeReq({ "x-admin-token": "tok-admin" }), "admin").ok, true);
  } finally {
    if (prevAdmin === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = prevAdmin;
    if (prevOps === undefined) delete process.env.ADMIN_OPERATORS_JSON;
    else process.env.ADMIN_OPERATORS_JSON = prevOps;
  }
});

test("v2 signed session cookie carries principal role, rejects tampering & supports v1 compat", () => {
  const secret = "hmac-test-secret";
  const now = 1_800_000_000_000;
  const v2 = createAdminSessionCookieValue(secret, 3600, now, {
    id: "ed-1",
    name: "编辑",
    role: "editor",
    source: "env_operator",
  });
  const parsed = parseAdminSessionCookieValue(v2, secret, now + 1000);
  assert.deepEqual(parsed, {
    id: "ed-1",
    name: "编辑",
    role: "editor",
    source: "env_operator",
  });
  assert.equal(parseAdminSessionCookieValue(v2, secret, now + 3601_000), null);
  const tampered = v2.replace("v2.", "v2.") + "0";
  assert.equal(parseAdminSessionCookieValue(tampered, secret, now + 1000), null);

  // 向后兼容 v1 单管理员 Cookie
  const v1 = createAdminSessionCookieValue(secret, 3600, now);
  const p1 = parseAdminSessionCookieValue(v1, secret, now + 1000);
  assert.equal(p1?.role, "admin");
  assert.equal(p1?.id, "admin_token");
});

test("sanitizeAuditPayload strips secrets and buildFieldDiff tracks real changes", () => {
  const clean = sanitizeAuditPayload({
    title: "测试公告",
    adminToken: "raw-secret",
    nested: { syncCode: "BY-1234-5678", email_ciphertext: "enc", keep: "ok" },
    list: [{ password: "p", name: "n" }],
  }) as Record<string, unknown>;
  assert.equal(clean.title, "测试公告");
  assert.equal(clean.adminToken, "[REDACTED]");
  assert.deepEqual(clean.nested, {
    syncCode: "[REDACTED]",
    email_ciphertext: "[REDACTED]",
    keep: "ok",
  });
  assert.deepEqual(clean.list, [{ password: "[REDACTED]", name: "n" }]);

  const diffs = buildFieldDiff(
    { title: "旧标题", publishedDate: null, updatedAt: "t1" },
    { title: "新标题", publishedDate: "2026-09-18", updatedAt: "t2" },
  );
  assert.equal(diffs.length, 2);
  assert.equal(diffs[0].field, "publishedDate");
  assert.equal(diffs[1].field, "title");
});

test("parseExpectedVersion accepts only positive integers and channels route uses atomic CTE", () => {
  assert.equal(parseExpectedVersion(1), 1);
  assert.equal(parseExpectedVersion("3"), 3);
  assert.equal(parseExpectedVersion(0), null);
  assert.equal(parseExpectedVersion(-1), null);
  assert.equal(parseExpectedVersion("abc"), null);

  const channelsSrc = fs.readFileSync(
    path.join(process.cwd(), "app", "api", "admin", "channels", "route.ts"),
    "utf8",
  );
  assert.match(channelsSrc, /WITH upserted AS/i);
  assert.match(channelsSrc, /WITH removed AS/i);
  assert.match(channelsSrc, /authorizeAdminRole\(request, "admin"\)/);
});