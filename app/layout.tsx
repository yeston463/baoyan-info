import type { Metadata, Viewport } from "next";
import { SiteShell } from "@/components/SiteShell";
import { UserStoreProvider } from "@/lib/user-store";
import "./globals.css";

export const viewport: Viewport = {
  themeColor: "#146a59",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://baoyan-info.vercel.app"),
  title: "保研信息网｜全国推免高校、国科大院所与二级学院官方入口导航",
  description:
    "收录全国 431 所推免资格高校与科研院所（含 112 所 211/39 所 985 基线、2025 新增备案 67 所及国科大与中科院院属研究所）的 10,124 个候选二级学术单元与 382 条推免/夏令营官方专栏直链，支持本地关注院系与巡检备注。",
  appleWebApp: {
    capable: true,
    title: "保研信息网",
    statusBarStyle: "default",
  },
  icons: {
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
      </body>
    </html>
  );
}
