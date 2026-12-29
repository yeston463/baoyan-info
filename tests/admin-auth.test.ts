import assert from "node:assert/strict";
import test from "node:test";
import {
  createAdminSessionCookieValue,
  verifyAdminSessionCookieValue,
  verifyAdminToken,
} from "../lib/admin-auth";

test("A10: verifyAdminToken accepts exact match and rejects empty or wrong tokens", () => {
  const secret = "test-super-secret-token-2026";
  assert.equal(verifyAdminToken(secret, secret), true);
  assert.equal(verifyAdminToken("  test-super-secret-token-2026  ", secret), true);
  assert.equal(verifyAdminToken("wrong-token", secret), false);
  assert.equal(verifyAdminToken("", secret), false);
  assert.equal(verifyAdminToken(secret, ""), false);
});

test("A11: HMAC session cookie verifies valid token and rejects tampered or expired values", () => {
  const secret = "test-admin-hmac-secret-999";
  const now = 1_800_000_000_000;
  const cookie = createAdminSessionCookieValue(secret, 3600, now);

  assert.equal(verifyAdminSessionCookieValue(cookie, secret, now + 1000), true);
  // Expired
  assert.equal(verifyAdminSessionCookieValue(cookie, secret, now + 3600_001), false);
  // Wrong secret
  assert.equal(verifyAdminSessionCookieValue(cookie, "other-secret", now + 1000), false);
  // Tampered timestamp
  const [, sig] = cookie.split(".");
  assert.equal(
    verifyAdminSessionCookieValue(`${now + 99_999_000}.${sig}`, secret, now + 1000),
    false,
  );
  // Malformed
  assert.equal(verifyAdminSessionCookieValue("not-a-valid-cookie", secret, now), false);
  assert.equal(verifyAdminSessionCookieValue(undefined, secret, now), false);
});
