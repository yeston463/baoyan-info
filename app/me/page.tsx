import type { Metadata } from "next";
import { MeSettingsClient } from "@/components/MeSettingsClient";

export const metadata: Metadata = {
  title: "我的与本地设置｜保研信息网",
  description: "免注册管理本地申请备份、跨端同步码、提醒偏好与浏览记录。",
};

export default function MePage() {
  return <MeSettingsClient />;
}
