import { Suspense } from "react";
import { SearchWorkspace } from "@/components/SearchWorkspace";

function SearchSkeleton() {
  return (
    <section className="workspace" aria-busy="true" aria-label="正在加载检索视图">
      <div className="skeleton-hero" />
      <div className="skeleton-bar" />
      <div className="skeleton-list">
        <div className="skeleton-card" />
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </div>
    </section>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<SearchSkeleton />}>
      <SearchWorkspace />
    </Suspense>
  );
}
