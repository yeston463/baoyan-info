import { Suspense } from "react";
import { CalendarWorkspace } from "@/components/CalendarWorkspace";

export default function CalendarPage() {
  return (
    <Suspense fallback={<div className="page-section">正在加载截止日历…</div>}>
      <CalendarWorkspace />
    </Suspense>
  );
}
