import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { changelogErrors } from "./lib/changelog.ts";
import { validateComponentsForClaudeAi, validatePluginForClaudeAi, type ComponentFile } from "./types/claude-ai.ts";
import { validateClaudeCodeIsolation, validateManifests } from "./types/manifests.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");

function readJson(rel: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(repoRoot, rel), "utf8")) as Record<string, unknown>;
}

const cursorMarketplace = readJson(".cursor-plugin/marketplace.json");
const agentPlugins = readJson("plugin.json");

const errors = validateManifests({
  claudePlugin: readJson(".claude-plugin/plugin.json"),
  marketplace: readJson(".claude-plugin/marketplace.json"),
  cursorPlugin: readJson(".cursor-plugin/plugin.json"),
  cursorMarketplace,
  agentPlugins,
});

const changelogPath = join(repoRoot, "CHANGELOG.md");
errors.push(
  ...changelogErrors(
    existsSync(changelogPath) ? readFileSync(changelogPath, "utf8") : null,
    String(readJson(".claude-plugin/plugin.json").version),
  ),
);

errors.push(
  ...validateClaudeCodeIsolation(
    readJson(".cursor-plugin/plugin.json"),
    (path) => existsSync(join(repoRoot, path)),
    (path) => readJson(path),
  ),
);

const cursorPluginName = readJson(".cursor-plugin/plugin.json").name;
const MARKETPLACE_KEYS = new Set(["name", "owner", "metadata", "plugins"]);
const ENTRY_KEYS = new Set(["name", "source", "description", "minClientVersions"]);
for (const key of Object.keys(cursorMarketplace)) {
  if (!MARKETPLACE_KEYS.has(key)) errors.push(`.cursor-plugin/marketplace.json: unexpected key "${key}"`);
}
const entries = Array.isArray(cursorMarketplace.plugins) ? cursorMarketplace.plugins : [];
if (entries.length !== 1) errors.push(".cursor-plugin/marketplace.json: expected exactly one plugin entry");
for (const entry of entries as Record<string, unknown>[]) {
  for (const key of Object.keys(entry)) {
    if (!ENTRY_KEYS.has(key)) errors.push(`.cursor-plugin/marketplace.json plugins[]: unexpected key "${key}"`);
  }
  if (entry.name !== cursorPluginName) {
    errors.push(`.cursor-plugin/marketplace.json plugins[].name "${String(entry.name)}" != .cursor-plugin/plugin.json name "${String(cursorPluginName)}"`);
  }
  if (typeof entry.source !== "string" || entry.source.length === 0) {
    errors.push(".cursor-plugin/marketplace.json plugins[].source must be a non-empty string");
  }
}

errors.push(
  ...validatePluginForClaudeAi({
    claudePlugin: readJson(".claude-plugin/plugin.json"),
    marketplace: readJson(".claude-plugin/marketplace.json"),
    cursorPlugin: readJson(".cursor-plugin/plugin.json"),
    cursorMarketplace,
    agentPlugins,
  }),
);

function componentFile(rel: string): ComponentFile {
  return { path: rel, text: readFileSync(join(repoRoot, rel), "utf8") };
}

const skills = readdirSync(join(repoRoot, "skills"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => `skills/${entry.name}/SKILL.md`)
  .filter((rel) => existsSync(join(repoRoot, rel)))
  .sort()
  .map(componentFile);
const agents = readdirSync(join(repoRoot, "agents"))
  .filter((name) => name.endsWith(".md"))
  .sort()
  .map((name) => componentFile(`agents/${name}`));
errors.push(...validateComponentsForClaudeAi(skills, agents));

if (errors.length > 0) {
  console.error("manifest validation failed:");
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

const version = readJson(".claude-plugin/plugin.json").version;
console.log(
  `OK: all five manifest versions are at ${version} and CHANGELOG.md has its entry; Claude Code sees no Cursor-only file (the root plugin.json is the Agent Plugins manifest); ` +
    `${skills.length} skills and ${agents.length} agents meet the claude.ai upload rules`,
);
