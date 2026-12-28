import { Suspense } from "react";
import { MeWorkspace } from "@/components/MeWorkspace";

export default function MePage() {
  return (
    <Suspense fallback={<div className="page-section">正在加载个人工作台…</div>}>
      <MeWorkspace />
    </Suspense>
  );
}
