import fs from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import { getSiteHost } from "@/lib/site-url";
import type { CoverageStats } from "@/lib/types";

export const alt = "保研信息网｜全国推免高校与科研院所官方入口导航";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  let stats: Partial<CoverageStats> = {};
  try {
    const raw = fs.readFileSync(
      path.join(process.cwd(), "public", "data", "coverage-index.json"),
      "utf8",
    );
    const parsed = JSON.parse(raw) as { stats?: CoverageStats };
    stats = parsed.stats ?? {};
  } catch {
    stats = {};
  }

  const totalCatalog = stats.totalCatalog ?? 431;
  const totalColleges = (stats.totalCandidateColleges ?? 10124).toLocaleString("en-US");
  const totalTuimian = stats.totalTuimianColumns ?? 382;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#f8faf9",
          color: "#162928",
          padding: "64px 72px",
          border: "14px solid #146a59",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
          <div
            style={{
              width: "60px",
              height: "60px",
              borderRadius: "14px",
              background: "#146a59",
              color: "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "32px",
              fontWeight: 700,
            }}
          >
            BY
          </div>
          <div style={{ fontSize: "30px", fontWeight: 700, color: "#0e4a3f" }}>
            {getSiteHost()}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <div style={{ fontSize: "62px", fontWeight: 800, lineHeight: 1.15 }}>
            China Tuimian Official Portal Navigator
          </div>
          <div style={{ fontSize: "28px", color: "#4e625f" }}>
            985 / 211 / Double First-Class / UCAS &amp; CAS Institutes · Zero Fake Deadlines
          </div>
        </div>

        <div style={{ display: "flex", gap: "28px" }}>
          {[
            { num: String(totalCatalog), label: "Universities & Institutes" },
            { num: totalColleges, label: "Academic Units" },
            { num: String(totalTuimian), label: "Tuimian Portals" },
          ].map((card) => (
            <div
              key={card.label}
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                background: "#ffffff",
                border: "2px solid #d4e1dc",
                borderRadius: "14px",
                padding: "22px 26px",
              }}
            >
              <div style={{ fontSize: "48px", fontWeight: 800, color: "#146a59" }}>
                {card.num}
              </div>
              <div style={{ fontSize: "22px", color: "#4e625f", marginTop: "6px" }}>
                {card.label}
              </div>
            </div>
          ))}
        </div>
      </div>
    ),
    { ...size },
  );
}
