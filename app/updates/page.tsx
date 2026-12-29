import type { Metadata } from "next";
import { UpdatesFeedClient } from "@/components/UpdatesFeedClient";

export const metadata: Metadata = {
  title: "官网动态监测｜保研信息网",
  description:
    "定时监测允许公开访问的高校官方研招与推免专栏，仅提示新增公告标题与原文直链，不猜测截止日期。",
};

export default function UpdatesPage() {
  return <UpdatesFeedClient />;
}
