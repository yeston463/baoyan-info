import type { Metadata } from "next";
import { SiteShell } from "@/components/SiteShell";
import { UserStoreProvider } from "@/lib/user-store";
import "./globals.css";

export const metadata: Metadata = {
  title: "保研信息网｜先看清截止，再决定去哪里",
  description: "汇总高校夏令营、预推免与正式推免信息，按院校、专业和截止时间快速检索，并提供个人申请清单与教育部 112/39 基线覆盖说明。",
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
