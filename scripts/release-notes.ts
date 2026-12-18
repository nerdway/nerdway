import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { changelogErrors, changelogSections } from "./lib/changelog.ts";
import { compareVersions } from "./lib/version.ts";

function option(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

const argv = process.argv.slice(2);
const root = option(argv, "--root") ?? join(dirname(fileURLToPath(import.meta.url)), "..");
const previous = (option(argv, "--after") ?? "").replace(/^v/, "");
const after = previous.length > 0 ? previous : null;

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
