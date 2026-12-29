import type { Metadata } from "next";
import { AdminWorkspace } from "@/components/AdminWorkspace";

export const metadata: Metadata = {
  title: "后台管理与纠错审核｜保研信息网",
  description: "服务端鉴权保护的院校数据覆盖概览、众包纠错审核、官方渠道维护与官网监测后台。",
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return <AdminWorkspace />;
}
