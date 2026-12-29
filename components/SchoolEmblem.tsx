"use client";

import { useState } from "react";
import { INSTITUTION_LOGOS } from "@/lib/institution-logos";

export function SchoolEmblem({
  institutionId,
  name,
  size = 36,
  className = "",
  priority = false,
}: {
  institutionId: string;
  name: string;
  size?: number;
  className?: string;
  priority?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const src = INSTITUTION_LOGOS[institutionId];
  const fallbackText = name.replace(/（.*）/, "").slice(0, 2);

  if (!src || failed) {
    return (
      <span
        className={`school-emblem school-emblem-fallback ${className}`.trim()}
        style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.34)) }}
        aria-hidden
      >
        {fallbackText}
      </span>
    );
  }

  return (
    <span
      className={`school-emblem ${className}`.trim()}
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={`${name}校徽`}
        width={size}
        height={size}
        loading={priority ? "eager" : "lazy"}
        decoding={priority ? "sync" : "async"}
        onError={() => setFailed(true)}
      />
    </span>
  );
}
