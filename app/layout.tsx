import type { Metadata } from "next";
import { SiteShell } from "@/components/SiteShell";
import { UserStoreProvider } from "@/lib/user-store";
import "./globals.css";

export const metadata: Metadata = {
  title: "保研信息网｜985/211 院校与二级学院推免入口导航",
  description:
    "收录教育部 112 所 211（含 39 所 985）基线高校的 2,843 个候选二级学术单元与 143 条推免/夏令营官方专栏直链，支持本地收藏关注院系与巡检备注。",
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
