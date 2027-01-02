import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { changelogErrors, changelogSections } from "./lib/changelog.ts";
import { option, versionAfter } from "./lib/release-args.ts";
import { compareVersions } from "./lib/version.ts";

const argv = process.argv.slice(2);
const root = option(argv, "--root") ?? join(dirname(fileURLToPath(import.meta.url)), "..");
const after = versionAfter(argv);

const manifest = JSON.parse(readFileSync(join(root, ".claude-plugin", "plugin.json"), "utf8")) as { version: string };
const changelogPath = join(root, "CHANGELOG.md");
const changelog = existsSync(changelogPath) ? readFileSync(changelogPath, "utf8") : null;

const errors = changelogErrors(changelog, manifest.version);
if (after !== null && compareVersions(manifest.version, after) <= 0) {
  errors.push(`${manifest.version} is not newer than the previous release ${after}`);
}
if (errors.length > 0) {
  for (const error of errors) console.error(error);
  process.exit(1);
}

process.stdout.write(changelogSections(changelog ?? "", { after, upTo: manifest.version }));
