import { Analytics } from "@vercel/analytics/next";
import type { Metadata, Viewport } from "next";
import { SiteShell } from "@/components/SiteShell";
import { getSiteUrl } from "@/lib/site-url";
import { UserStoreProvider } from "@/lib/user-store";
import "./globals.css";

export const viewport: Viewport = {
  themeColor: "#087F6B",
};

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: "保研信息网｜全国推免高校、国科大院所与二级学院官方入口导航",
  description:
    "收录全国 431 所推免资格高校与科研院所（含 112 所 211/39 所 985 基线、2025 新增备案 67 所及国科大与中科院院属研究所）的学院或研究所与推免专栏直链，支持免注册申请管理、日程冲突检测与官网动态提醒。",
  appleWebApp: {
    capable: true,
    title: "保研信息网",
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icons/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>
        <UserStoreProvider>
          <SiteShell>{children}</SiteShell>
        </UserStoreProvider>
        <Analytics />
      </body>
    </html>
  );
}
