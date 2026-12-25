import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { checkBaselineFile, findEvalsFiles, readEvalsFile } from "./types/evals.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
let failed = false;

for (const evalsPath of findEvalsFiles(repoRoot)) {
  const path = relative(repoRoot, evalsPath);
  const { file, errors } = readEvalsFile(evalsPath);

  if (file === undefined) {
    failed = true;
    console.error(`${path} validation failed:`);
    for (const error of errors) {
      console.error(`  - ${error}`);
    }
    continue;
  }

  console.log(
    `OK: ${file.skill_name} has ${file.evals.length} eval case(s) with assertions and a reason, at its ceiling (${path})`,
  );
}

const baselineErrors = checkBaselineFile(repoRoot);
if (baselineErrors === undefined) {
  console.log("OK: no evals-baseline.json yet (record one with node scripts/run-evals.ts --record-baseline)");
} else if (baselineErrors.length > 0) {
  failed = true;
  console.error("evals-baseline.json validation failed:");
  for (const error of baselineErrors) console.error(`  - ${error}`);
} else {
  console.log("OK: evals-baseline.json has a valid shape");
}

if (failed) {
  process.exit(1);
}
