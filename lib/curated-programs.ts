import fs from "node:fs";
import path from "node:path";
import { buildProgramSourceKey } from "./application-match";
import type { ProgramContentVerification } from "./program-status";

export { buildProgramSourceKey };

export type CuratedProgramLevel = "school" | "college";

export type MaterialRequirementLevel = "required" | "optional" | "conditional" | "verify";

export type ProgramMaterialItem = {
  label: string;
  requirement: MaterialRequirementLevel;
  condition?: string | null;
  originalText?: string | null;
};

export type ProgramBatchOption = {
  id: string;
  label: string;
  applyEndDate: string | null;
  applyEndTime?: string | null;
  materialDeadlineDate?: string | null;
  interviewDate: string | null;
  note?: string | null;
};

export type ProgramRelatedLink = {
  title: string;
  url: string;
  publishedAt?: string | null;
};

export type CuratedProgram = {
  id: string;
  institutionId: string;
  schoolName: string;
  collegeUnitId?: string | null;
  collegeName: string;
  level: CuratedProgramLevel;
  schoolReferenceId?: string | null;
  title: string;
  programType: string;
  tags: string[];
  province?: string;
  city?: string;
  majors: string[];
  admissionYear: string;
  activityYear: string;
  cohort: string;
  timezone?: string;
  applyStartDate?: string | null;
  applyStartTime?: string | null;
  applyWindowText: string;
  applyEndDate: string | null;
  applyEndTime?: string | null;
  stageLabel?: string | null;
  batches?: ProgramBatchOption[];
  englishRequirement: string;
  rankingRequirement: string;
  assessmentMode: string;
  materials: string[];
  materialItems?: ProgramMaterialItem[];
  materialNotice?: string | null;
  officialUrl: string;
  announcementUrl: string | null;
  announcementTitle: string | null;
  publishedAt: string | null;
  portalUrl: string | null;
  verifiedAt: string;
  sourceStatus?: "verified" | "needs_verify" | "conflict";
  contentVerification?: ProgramContentVerification;
  sourceNote: string;
  relatedLinks?: ProgramRelatedLink[];
};

export type CuratedProgramsFile = {
  updatedAt: string;
  pilotScope: string;
  programs: CuratedProgram[];
};

function loadProvinceMap(
  dataDir: string,
): Map<string, { province: string; city: string }> {
  const map = new Map<string, { province: string; city: string }>();
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.join(dataDir, "coverage-index.json"), "utf8"),
    ) as { data?: Array<{ id: string; province?: string; city?: string }> };
    for (const row of raw.data ?? []) {
      map.set(row.id, {
        province: String(row.province ?? ""),
        city: String(row.city ?? ""),
      });
    }
  } catch {
    // 静态索引缺失时跳过地区补全
  }
  return map;
}

export function loadCuratedPrograms(
  dataDir = path.join(process.cwd(), "public", "data"),
): CuratedProgramsFile {
  const filePath = path.join(dataDir, "curated-programs.json");
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as CuratedProgramsFile & {
    unpublishedIds?: string[];
  };
  const blocked = new Set(Array.isArray(raw.unpublishedIds) ? raw.unpublishedIds.map(String) : []);
  const provMap = loadProvinceMap(dataDir);
  const programs = (Array.isArray(raw.programs) ? raw.programs : [])
    .filter((p) => !blocked.has(p.id))
    .map((p) => {
    const geo = provMap.get(p.institutionId);
    return {
      ...p,
      province: p.province ?? geo?.province ?? "",
      city: p.city ?? geo?.city ?? "",
      timezone: p.timezone ?? "Asia/Shanghai",
      sourceStatus: p.sourceStatus ?? "verified",
    };
  });
  return {
    updatedAt: raw.updatedAt ?? "",
    pilotScope: raw.pilotScope ?? "",
    programs,
  };
}

export function loadCuratedProgramById(
  id: string,
  dataDir = path.join(process.cwd(), "public", "data"),
): { program: CuratedProgram; siblings: CuratedProgram[]; updatedAt: string } | null {
  const { programs, updatedAt } = loadCuratedPrograms(dataDir);
  const program = programs.find((p) => p.id === id);
  if (!program) return null;
  const siblings = programs.filter(
    (p) => p.institutionId === program.institutionId && p.id !== program.id,
  );
  return { program, siblings, updatedAt };
}
