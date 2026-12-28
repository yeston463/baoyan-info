import type { Metadata } from "next";
import { AdminWorkspace } from "@/components/AdminWorkspace";

export const metadata: Metadata = {
  title: "运营复核与来源台账｜保研信息网",
  description: "审核队列、来源台账与不可覆盖操作审计日志（本地演示视图）。",
};

export default function AdminPage() {
  return <AdminWorkspace />;
}
