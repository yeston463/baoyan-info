import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE_NAME,
  ADMIN_SESSION_TTL_SECONDS,
  createAdminSessionCookieValue,
  getAdminSigningSecret,
  isAdminConfigured,
  resolveAdminPrincipal,
  verifyOperatorToken,
} from "@/lib/admin-auth";
import { checkRateLimit } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const configured = isAdminConfigured();
  const auth = configured ? resolveAdminPrincipal(request) : { ok: false as const };
  return NextResponse.json(
    {
      configured,
      authenticated: auth.ok,
      principal: auth.ok
        ? {
            id: auth.principal.id,
            name: auth.principal.name,
            role: auth.principal.role,
          }
        : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  if (!isAdminConfigured()) {
    return NextResponse.json(
      {
        error: "ADMIN_UNCONFIGURED",
        message: "服务端未配置 ADMIN_TOKEN 或 ADMIN_OPERATORS_JSON，请先配置环境变量。",
      },
      { status: 403 },
    );
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  const rl = await checkRateLimit(`rl:admin:login:${ip}`, 10, 600);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "尝试次数过多，请 10 分钟后再试。" },
      { status: 429 },
    );
  }

  let body: { token?: unknown };
  try {
    body = (await request.json()) as { token?: unknown };
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "请求格式无效。" },
      { status: 400 },
    );
  }

  const candidate = typeof body.token === "string" ? body.token : "";
  const principal = verifyOperatorToken(candidate);
  if (!principal) {
    return NextResponse.json(
      { error: "INVALID_TOKEN", message: "管理员口令错误。" },
      { status: 401 },
    );
  }

  const signingSecret = getAdminSigningSecret();
  const cookieVal = createAdminSessionCookieValue(
    signingSecret,
    ADMIN_SESSION_TTL_SECONDS,
    Date.now(),
    principal,
  );
  const res = NextResponse.json({
    authenticated: true,
    principal: {
      id: principal.id,
      name: principal.name,
      role: principal.role,
    },
  });
  res.cookies.set(ADMIN_COOKIE_NAME, cookieVal, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: ADMIN_SESSION_TTL_SECONDS,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ authenticated: false, principal: null });
  res.cookies.set(ADMIN_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 0,
  });
  return res;
}