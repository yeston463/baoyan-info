import fs from "node:fs";
import path from "node:path";
import { Suspense } from "react";
import { CoverageWorkspace } from "@/components/CoverageWorkspace";
import type { CoverageStats, Institution } from "@/lib/types";

function loadInitialCoverageSnapshot(): {
  institutions: Institution[] | null;
  stats: CoverageStats | null;
} {
  try {
    const raw = fs.readFileSync(
      path.join(process.cwd(), "public", "data", "coverage-index.json"),
      "utf8",
    );
    const parsed = JSON.parse(raw) as {
      data?: Institution[];
      stats?: CoverageStats;
    };
    return {
      institutions: Array.isArray(parsed.data) && parsed.data.length > 0 ? parsed.data : null,
      stats: parsed.stats ?? null,
    };
  } catch {
    return { institutions: null, stats: null };
  }
}

export default function HomePage() {
  const { institutions, stats } = loadInitialCoverageSnapshot();
  return (
    <Suspense
      fallback={
        <section className="page-section" aria-busy="true">
          正在加载全国 431 所院校与二级学院导航…
        </section>
      }
    >
      <CoverageWorkspace
        initialInstitutions={institutions ?? undefined}
        initialStats={stats ?? undefined}
      />
    </Suspense>
  );
}
