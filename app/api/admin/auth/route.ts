import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE_NAME,
  ADMIN_SESSION_TTL_SECONDS,
  createAdminSessionCookieValue,
  getAdminToken,
  isAdminConfigured,
  isAdminRequestAuthorized,
  verifyAdminToken,
} from "@/lib/admin-auth";
import { checkRateLimit } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const configured = isAdminConfigured();
  const auth = configured ? isAdminRequestAuthorized(request) : { ok: false as const };
  return NextResponse.json(
    {
      configured,
      authenticated: auth.ok,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  if (!isAdminConfigured()) {
    return NextResponse.json(
      {
        error: "ADMIN_UNCONFIGURED",
        message: "服务端未配置 ADMIN_TOKEN，请先在环境变量中配置后再登录。",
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
  if (!verifyAdminToken(candidate)) {
    return NextResponse.json(
      { error: "INVALID_TOKEN", message: "管理员口令错误。" },
      { status: 401 },
    );
  }

  const cookieVal = createAdminSessionCookieValue(getAdminToken());
  const res = NextResponse.json({ authenticated: true });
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
  const res = NextResponse.json({ authenticated: false });
  res.cookies.set(ADMIN_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 0,
  });
  return res;
}
