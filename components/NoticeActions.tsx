"use client";

import Link from "next/link";
import { useUserStore } from "@/lib/user-store";

export function NoticeActions({
  noticeId,
  batchId,
  compact = false,
}: {
  noticeId: string;
  batchId: string;
  compact?: boolean;
}) {
  const { isSaved, getApplication, toggleSave, addApplication } = useUserStore();
  const saved = isSaved(batchId);
  const application = getApplication(batchId);

  return (
    <div className={compact ? "action-pair compact" : "action-pair"}>
      <button
        type="button"
        className={`secondary-button ${saved ? "is-saved" : ""}`}
        aria-pressed={saved}
        onClick={(event) => {
          event.stopPropagation();
          toggleSave(noticeId, batchId);
        }}
      >
        {saved ? "已收藏" : "收藏"}
      </button>

      {application ? (
        <Link
          href="/me?tab=applications"
          className="primary-button"
          onClick={(event) => event.stopPropagation()}
        >
          查看申请（{application.progress}）
        </Link>
      ) : (
        <button
          type="button"
          className="primary-button"
          onClick={(event) => {
            event.stopPropagation();
            addApplication(noticeId, batchId);
          }}
        >
          加入申请清单
        </button>
      )}
    </div>
  );
}
