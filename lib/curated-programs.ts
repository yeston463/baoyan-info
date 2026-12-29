import fs from "node:fs";
import path from "node:path";
import { buildProgramSourceKey } from "./application-match";

export { buildProgramSourceKey };

export type CuratedProgramLevel = "school" | "college";

export type CuratedProgram = {
  id: string;
  institutionId: string;
  schoolName: string;
  collegeUnitId?: string | null;
  collegeName: string;
  level: CuratedProgramLevel;
  title: string;
  programType: string;
  tags: string[];
  majors: string[];
  admissionYear: string;
  activityYear: string;
  cohort: string;
  applyWindowText: string;
  applyEndDate: string | null;
  englishRequirement: string;
  rankingRequirement: string;
  assessmentMode: string;
  materials: string[];
  officialUrl: string;
  announcementUrl: string | null;
  announcementTitle: string | null;
  publishedAt: string | null;
  portalUrl: string | null;
  verifiedAt: string;
  sourceNote: string;
};

export type CuratedProgramsFile = {
  updatedAt: string;
  pilotScope: string;
  programs: CuratedProgram[];
};

export function loadCuratedPrograms(
  dataDir = path.join(process.cwd(), "public", "data"),
): CuratedProgramsFile {
  const filePath = path.join(dataDir, "curated-programs.json");
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as CuratedProgramsFile;
  return {
    updatedAt: raw.updatedAt ?? "",
    pilotScope: raw.pilotScope ?? "",
    programs: Array.isArray(raw.programs) ? raw.programs : [],
  };
}
