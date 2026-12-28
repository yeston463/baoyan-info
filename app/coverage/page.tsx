import { Suspense } from "react";
import { CoverageWorkspace } from "@/components/CoverageWorkspace";

export default function CoveragePage() {
  return (
    <Suspense fallback={<div className="page-section">正在加载院校覆盖基线…</div>}>
      <CoverageWorkspace />
    </Suspense>
  );
}
