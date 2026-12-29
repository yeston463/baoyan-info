"use client";

import { useEffect, useState } from "react";
import { useUserStore } from "@/lib/user-store";
import { FeedbackModal } from "./FeedbackModal";

export type ChannelMetaItem = {
  id: string;
  channelKind: string;
  label: string;
  value: string;
  sourceNote: string | null;
};

export function OfficialChannelsBlock({
  institutionId,
  schoolName,
  initialItems,
}: {
  institutionId: string;
  schoolName?: string;
  initialItems?: ChannelMetaItem[];
}) {
  const { notify } = useUserStore();
  const [items, setItems] = useState<ChannelMetaItem[]>(initialItems ?? []);
  const [reportItem, setReportItem] = useState<ChannelMetaItem | null>(null);

  useEffect(() => {
    if (initialItems) return;
    let cancelled = false;
    fetch(`/api/channels/${encodeURIComponent(institutionId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { data?: ChannelMetaItem[] } | null) => {
        if (!cancelled && payload?.data) {
          setItems(payload.data);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [institutionId, initialItems]);

  if (items.length === 0) return null;

  const copyWechat = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      notify(`已复制公众号名「${name}」，打开微信搜一搜即可关注`);
    } catch {
      notify(`公众号名称：${name}`);
    }
  };

  return (
    <section className="channels-meta-block">
      <h3>官方预报名系统与微信公众号（{items.length}）</h3>
      <ul className="channels-meta-list">
        {items.map((item) => (
          <li key={item.id} className="channel-meta-row">
            <div className="channel-meta-info">
              <span
                className={`tag ${item.channelKind === "wechat_mp" ? "tag-status-open" : "tag-accent"}`}
              >
                {item.channelKind === "wechat_mp"
                  ? "公众号"
                  : item.channelKind === "tuimian_column"
                    ? "推免专栏"
                    : "报名系统"}
              </span>
              <strong>{item.label}</strong>
              {item.sourceNote && (
                <span className="subtle-meta">{item.sourceNote}</span>
              )}
            </div>
            <div className="channel-meta-actions">
              {item.channelKind === "wechat_mp" ? (
                <button
                  type="button"
                  className="follow-btn"
                  onClick={() => void copyWechat(item.value)}
                >
                  复制「{item.value}」
                </button>
              ) : (
                <a
                  href={item.value}
                  target="_blank"
                  rel="noreferrer"
                  className="follow-btn active"
                >
                  打开系统 ↗
                </a>
              )}
              <button
                type="button"
                className="subtle-link"
                onClick={() => setReportItem(item)}
              >
                反馈失效
              </button>
            </div>
          </li>
        ))}
      </ul>

      {reportItem && (
        <FeedbackModal
          institutionId={institutionId}
          schoolName={schoolName ?? institutionId}
          unitName={reportItem.label}
          defaultUrl={
            reportItem.channelKind === "wechat_mp" ? undefined : reportItem.value
          }
          defaultKind="broken_link"
          onClose={() => setReportItem(null)}
        />
      )}
    </section>
  );
}
