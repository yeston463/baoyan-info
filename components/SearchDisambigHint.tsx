"use client";

import type { ResolvedAmbiguousMatch } from "@/lib/directory-search";

export function SearchDisambigHint({
  matches,
  remainderTokens,
  onSelect,
}: {
  matches: ResolvedAmbiguousMatch[];
  remainderTokens: string[];
  onSelect: (nextQuery: string) => void;
}) {
  if (!matches || matches.length === 0) return null;
  return (
    <div className="ambiguity-hint-row" role="note">
      {matches.map((amb) => (
        <span key={amb.term}>
          简称「<strong>{amb.term}</strong>」对应多所高校，已全部列出：
          {amb.candidates.map((cand, idx) => (
            <span key={cand.id}>
              {idx > 0 ? "、" : " "}
              <button
                type="button"
                className="inline-disambig-btn"
                onClick={() =>
                  onSelect([cand.name, ...remainderTokens].filter(Boolean).join(" "))
                }
              >
                {cand.name}
              </button>
            </span>
          ))}
        </span>
      ))}
    </div>
  );
}
