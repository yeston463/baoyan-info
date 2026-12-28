import type { Metadata } from "next";
import { SavedCollegesWorkspace } from "@/components/SavedCollegesWorkspace";

export const metadata: Metadata = {
  title: "关注院系｜保研信息网",
  description: "管理收藏的目标高校二级学院与推免/夏令营官方入口，支持今日巡检打钩与个人备注（本地浏览器保存）。",
};

export default function SavedPage() {
  return <SavedCollegesWorkspace />;
}
