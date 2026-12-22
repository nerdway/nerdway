import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { DESCRIPTION_LIMIT, lengthErrors, readSkillDescriptions, triggerErrors } from "./types/skill-descriptions.ts";

const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
const { skills, triggers } = readSkillDescriptions(root);
const errors = [...lengthErrors(skills), ...triggerErrors(skills, triggers)];

if (errors.length > 0) {
  console.error("skill description validation failed:");
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

const checked = Object.keys(triggers as Record<string, string[]>).length;
console.log(`OK: ${checked} model-invocable skill descriptions are within ${DESCRIPTION_LIMIT} characters and keep their trigger phrases`);
