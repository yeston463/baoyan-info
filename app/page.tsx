import { Suspense } from "react";
import { CoverageWorkspace } from "@/components/CoverageWorkspace";

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <section className="page-section" aria-busy="true">
          正在加载 985 / 211 院校与二级学院导航…
        </section>
      }
    >
      <CoverageWorkspace />
    </Suspense>
  );
}
