import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { sectionBody, tableRows } from "./types/workflow-graph.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(repoRoot, path), "utf8");

const SKILLS = ["skills/nerdbrain-wiki/SKILL.md", "skills/nerdbrain-search/SKILL.md"];
const FILE_ADAPTER = "adapters/vault/file.md";
const MCP_ADAPTER = "adapters/vault/mcp.md";

const VAULT_OPERATIONS = [
  "page.read",
  "page.read-section",
  "page.replace-section",
  "page.append-section",
  "page.prepend-capped",
  "page.create",
  "page.bump-updated",
  "vault.search",
  "index.append",
  "log.append",
  "graph.links",
  "graph.backlinks",
  "graph.hop1",
];

const INLINE_TRANSPORT_RECIPE = /^\s*rg |Edit \$PAGE|Write \$PAGE/;
const HEADING_TARGET = /targetType:\s*"heading"/;
const UNSUPPORTED = "—";

function operationRows(adapter: string): string[][] {
  const table = sectionBody(read(adapter), "Operations");
  assert.ok(table !== undefined, `${adapter} needs a ## Operations section`);
  return tableRows(table);
}

for (const skill of SKILLS) {
  test(`${skill} quotes no transport recipe inline`, () => {
    const offenders = read(skill)
      .split("\n")
      .filter((line) => INLINE_TRANSPORT_RECIPE.test(line));
    assert.deepEqual(offenders, []);
  });

  test(`${skill} points at the vault adapters`, () => {
    assert.match(read(skill), /adapters\/vault/);
  });
}

test(`${FILE_ADAPTER} lists exactly the vault operations`, () => {
  assert.ok(existsSync(join(repoRoot, FILE_ADAPTER)));
  assert.deepEqual(operationRows(FILE_ADAPTER).map((row) => row[0]), VAULT_OPERATIONS);
});

const CHECKPOINTS_TRAP = [
  "# nerdway",
  "",
  "## Gotchas",
  "",
  "- A mention of `## Checkpoints` mid-document is not the section heading.",
  "",
  "## Decisions",
  "",
  "- keep the heading line-start only",
  "",
  "## Checkpoints",
  "",
  "- 2026-10-26 — OPS-20 · in-progress · feature/x @ abcdef1 — next: harden prepend-capped",
  "",
  "## Active context",
  "",
  "Keep this.",
  "",
  "## Documentation",
  "",
  "- [[guide]]",
  "",
  "## References",
  "",
  "- keep this too",
].join("\n");

test("sectionBody treats only a line-start ## Checkpoints as the section heading", () => {
  assert.ok(CHECKPOINTS_TRAP.indexOf("## Checkpoints") < CHECKPOINTS_TRAP.indexOf("\n## Checkpoints\n"));
  const body = sectionBody(CHECKPOINTS_TRAP, "Checkpoints");
  assert.ok(body !== undefined);
  assert.match(body, /OPS-20/);
  assert.doesNotMatch(body, /mention of/);
  assert.doesNotMatch(body, /Active context/);
  assert.doesNotMatch(body, /Documentation/);
  assert.doesNotMatch(body, /References/);
});

test(`${FILE_ADAPTER} prepend-capped locates ## Checkpoints at line start, not as a substring`, () => {
  const row = operationRows(FILE_ADAPTER).find((entry) => entry[0] === "page.prepend-capped");
  assert.ok(row);
  assert.match(row[1], /recipe 5/);
  const source = read(FILE_ADAPTER);
  const heading = "### Recipe 5: `page.prepend-capped`";
  const start = source.indexOf(heading);
  assert.ok(start !== -1);
  const recipe = source.slice(start, source.indexOf("\n## ", start));
  assert.match(recipe, /exactly `## Checkpoints`/);
  assert.match(recipe, /line-start/);
  assert.match(recipe, /Gotchas/);
});

const WHOLE_FILE_FALLBACK = /(?:no shell|without a shell)[^.]*(?:cannot|does not) run[^.]*read/i;

test(`${FILE_ADAPTER} reads one section through the script and the file only as the fallback`, () => {
  const row = operationRows(FILE_ADAPTER).find((entry) => entry[0] === "page.read-section");
  assert.ok(row);
  assert.match(row[1], /scripts\/wiki-section\.ts" "?\$PAGE"? "<name>"/);
  assert.match(row[2], WHOLE_FILE_FALLBACK);
  assert.match(row[2], /exactly `## <name>`[^|]*next[^|]*`## `/);
  assert.match(row[2], /code fence/);
  assert.doesNotMatch(read(FILE_ADAPTER), /costs the whole file|reads the whole file/);
});

test("project-continue takes the checkpoint through the section script, with the file as the fallback", () => {
  const step = (sectionBody(read("skills/project-continue/SKILL.md"), "Step 1 — Locate the checkpoint") ?? "").replace(/\s+/g, " ");
  assert.match(step, /scripts\/wiki-section\.ts" "<WIKI>\/entities\/projects\/<slug>\.md" "Checkpoints"/);
  assert.match(step, WHOLE_FILE_FALLBACK);
  assert.match(step, /exit 1/i);
  assert.match(step, /exit 3/i);
  assert.match(step, /page\.read-section/);
});

test(`${FILE_ADAPTER} is the only vault adapter that runs rg`, () => {
  assert.match(read(FILE_ADAPTER), /\brg /);
  assert.doesNotMatch(read(MCP_ADAPTER), /\brg /);
});

test(`${MCP_ADAPTER} lists the same operations as ${FILE_ADAPTER}`, () => {
  assert.ok(existsSync(join(repoRoot, MCP_ADAPTER)));
  assert.deepEqual(operationRows(MCP_ADAPTER).map((row) => row[0]), VAULT_OPERATIONS);
});

test(`${MCP_ADAPTER} addresses every heading target by its full heading path`, () => {
  const headingRows = operationRows(MCP_ADAPTER).filter((row) => HEADING_TARGET.test(row[1]));
  assert.ok(headingRows.length >= 5, "the section reads and patches target headings");
  for (const row of headingRows) assert.match(row[1], /::/, `${row[0]} targets a heading without the H1 root`);
});

test(`${MCP_ADAPTER} never reads a whole page`, () => {
  const wholePageReads = operationRows(MCP_ADAPTER).filter((row) => /vault_read/.test(row[1]) && !/target:/.test(row[1]));
  assert.deepEqual(wholePageReads.map((row) => row[0]), []);
});

test(`${MCP_ADAPTER} marks the graph operations unsupported`, () => {
  const graphRecipes = operationRows(MCP_ADAPTER)
    .filter((row) => row[0].startsWith("graph."))
    .map((row) => row[1]);
  assert.deepEqual(graphRecipes, [UNSUPPORTED, UNSUPPORTED, UNSUPPORTED]);
});

test(`${MCP_ADAPTER} carries no connector credential`, () => {
  assert.doesNotMatch(read(MCP_ADAPTER), /bearer|api[ _-]?key|secret/i);
});

for (const file of [...SKILLS, MCP_ADAPTER]) {
  test(`${file} finds the connector by what it offers, under any name`, () => {
    const source = read(file);
    assert.doesNotMatch(source, /mcp__[A-Za-z0-9]/);
    assert.match(source, /wiki\.connector/);
    assert.match(source, /whatever[\s\S]{0,40}name|any name/);
  });
}

test(`${MCP_ADAPTER} probes the pinned connector first, then the vault tools, and asks when several fit`, () => {
  const tier = (sectionBody(read(MCP_ADAPTER), "Tier") ?? "").replace(/\s+/g, " ");
  assert.match(tier, /NERDWAY_WIKI_CONNECTOR/);
  assert.match(tier, /`vault_read`/);
  assert.match(tier, /ask the user once/);
  assert.match(tier, /None → tier `none`/);
});

test(`${MCP_ADAPTER} checks the off state first: the wiki off is tier none with no tool search`, () => {
  const tier = sectionBody(read(MCP_ADAPTER), "Tier") ?? "";
  const off = tier.indexOf("`enabled: false`");
  assert.ok(off !== -1, "the probe reads enabled from resolve-vault.ts --json");
  assert.ok(off < tier.indexOf("`exists: true`"), "the off state is checked before the directory");
  assert.match(tier, /`enabled: false`[^.]*→ tier `none`/);
  assert.match(tier, /no tool search/);
});

test(`${MCP_ADAPTER} writes only to a server the user named: one found by its tools is asked about, the yes saved`, () => {
  const tier = (sectionBody(read(MCP_ADAPTER), "Tier") ?? "").replace(/\s+/g, " ");
  assert.doesNotMatch(tier, /any connected server/);
  assert.match(tier, /found by its tools alone is never written to/);
  assert.match(tier, /project-config\.ts" set wiki\.connector/);
  assert.match(tier, /nothing can be asked[^.]*tier `none`/);
});

test(`${FILE_ADAPTER} names the off state and the enabled field`, () => {
  const source = read(FILE_ADAPTER);
  assert.match(sectionBody(source, "Tier") ?? "", /`enabled: false`/);
  assert.match(sectionBody(source, "Paths") ?? "", /connector, enabled\}/);
});

const GATHERER = "agents/plan-gatherer.md";
const CURSOR_GATHERER = ".cursor/agents/plan-gatherer.md";

function frontmatter(path: string): string[] {
  const lines = read(path).split("\n");
  return lines.slice(1, lines.indexOf("---", 1));
}

test(`${GATHERER} reaches any connector and cannot edit files`, () => {
  const lines = frontmatter(GATHERER);
  assert.equal(lines.some((line) => line.startsWith("tools:")), false, "an allowlist would have to name the user's connector");
  const denied = lines.find((line) => line.startsWith("disallowedTools:"));
  assert.ok(denied !== undefined, `${GATHERER} needs a disallowedTools: frontmatter line`);
  const tools = denied.slice("disallowedTools:".length).split(",").map((tool) => tool.trim());
  for (const tool of ["Edit", "Write", "NotebookEdit"]) assert.ok(tools.includes(tool), `${tool} stays denied`);
  assert.match(read(GATHERER), /never call a connector tool that writes/);
});

test(`${CURSOR_GATHERER} reads the vault through the adapter, not a fixed folder`, () => {
  const source = read(CURSOR_GATHERER);
  assert.doesNotMatch(source, /5-wiki/);
  assert.match(source, /vault adapter file the prompt names/);
});

test(`${FILE_ADAPTER} writes guides and Checkpoints only to the live wiki and relies on no sync tool`, () => {
  const tier = sectionBody(read(FILE_ADAPTER), "Tier") ?? "";
  assert.match(tier, /live wiki/);
  assert.match(tier, /verify-vault-file\.ts/);
  assert.match(tier, /Pending guide/);
  assert.doesNotMatch(read(FILE_ADAPTER), /Obsidian Sync/);
});

test(`${MCP_ADAPTER} receives guides and Checkpoints entries and verifies them by read-back`, () => {
  const source = read(MCP_ADAPTER);
  const tier = sectionBody(source, "Tier") ?? "";
  assert.match(tier, /guides and Checkpoints entries included/);
  assert.doesNotMatch(tier, /never receives/);
  const verify = sectionBody(source, "Verify") ?? "";
  assert.match(verify, /verify-vault-file\.ts" --content/);
  assert.match(verify, /read the text back/);
  assert.doesNotMatch(source, /propagation to the other machines is\s+Obsidian Sync/);
});

test(`${MCP_ADAPTER} serves connectors with other tool names`, () => {
  const other = sectionBody(read(MCP_ADAPTER), "Other connectors") ?? "";
  assert.match(other, /by its description/);
});

test("the index recipes take the projects heading from the file, in whatever language it is", () => {
  for (const adapter of [FILE_ADAPTER, MCP_ADAPTER]) {
    const row = operationRows(adapter).find((entry) => entry[0] === "index.append");
    assert.ok(row);
    assert.doesNotMatch(row.join(" "), /Projekty|Wiki Index/, adapter);
  }
});
