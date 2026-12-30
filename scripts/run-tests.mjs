import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

const outDir = path.join(process.cwd(), ".test-dist");
const tscBin = path.join(process.cwd(), "node_modules", "typescript", "bin", "tsc");

try {
  rmSync(outDir, { recursive: true, force: true });
  execFileSync(
    process.execPath,
    [
      tscBin,
      "tests/domain.test.ts",
      "tests/workbench.test.ts",
      "tests/admin-auth.test.ts",
      "tests/batch5.test.ts",
      "tests/batch7.test.ts",
      "tests/batch8.test.ts",
      "tests/batch9.test.ts",
      "tests/batch10.test.ts",
      "tests/batch11.test.ts",
      "tests/batch12.test.ts",
      "tests/batch13.test.ts",
      "tests/batch14.test.ts",
      "tests/batch15_16.test.ts",
      "tests/batch17.test.ts",
      "tests/batch19a.test.ts",
      "tests/batch19b.test.ts",
      "tests/batch19c.test.ts",
      "tests/batch19d.test.ts",
      "tests/batch19e.test.ts",
      "tests/batch20b.test.ts",
      "tests/batch22a.test.ts",
      "tests/batch22b.test.ts",
      "tests/batch22c.test.ts",
      "tests/batch22d.test.ts",
      "tests/batch22e.test.ts",
      "tests/batch23a1.test.ts",
      "tests/batch23a2.test.ts",
      "tests/batch23b23.test.ts",
      "--outDir",
      outDir,
      "--module",
      "commonjs",
      "--moduleResolution",
      "node",
      "--target",
      "ES2022",
      "--esModuleInterop",
      "--strict",
      "--skipLibCheck",
    ],
    { stdio: "inherit" },
  );
  execFileSync(
    process.execPath,
    [
      "--test",
      path.join(outDir, "tests", "domain.test.js"),
      path.join(outDir, "tests", "workbench.test.js"),
      path.join(outDir, "tests", "admin-auth.test.js"),
      path.join(outDir, "tests", "batch5.test.js"),
      path.join(outDir, "tests", "batch7.test.js"),
      path.join(outDir, "tests", "batch8.test.js"),
      path.join(outDir, "tests", "batch9.test.js"),
      path.join(outDir, "tests", "batch10.test.js"),
      path.join(outDir, "tests", "batch11.test.js"),
      path.join(outDir, "tests", "batch12.test.js"),
      path.join(outDir, "tests", "batch13.test.js"),
      path.join(outDir, "tests", "batch14.test.js"),
      path.join(outDir, "tests", "batch15_16.test.js"),
      path.join(outDir, "tests", "batch17.test.js"),
      path.join(outDir, "tests", "batch19a.test.js"),
      path.join(outDir, "tests", "batch19b.test.js"),
      path.join(outDir, "tests", "batch19c.test.js"),
      path.join(outDir, "tests", "batch19d.test.js"),
      path.join(outDir, "tests", "batch19e.test.js"),
      path.join(outDir, "tests", "batch20b.test.js"),
      path.join(outDir, "tests", "batch22a.test.js"),
      path.join(outDir, "tests", "batch22b.test.js"),
      path.join(outDir, "tests", "batch22c.test.js"),
      path.join(outDir, "tests", "batch22d.test.js"),
      path.join(outDir, "tests", "batch22e.test.js"),
      path.join(outDir, "tests", "batch23a1.test.js"),
      path.join(outDir, "tests", "batch23a2.test.js"),
      path.join(outDir, "tests", "batch23b23.test.js"),
    ],
    { stdio: "inherit" },
  );
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
