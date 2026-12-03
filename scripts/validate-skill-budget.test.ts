import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = join(dirname(fileURLToPath(import.meta.url)), "validate-skill-budget.ts");
const run = (root: string, ...args: string[]) => spawnSync(process.execPath, [cli, "--root", root, ...args], { encoding: "utf8" });

function scratch(): string {
  const root = mkdtempSync(join(tmpdir(), "skill-budget-"));
  mkdirSync(join(root, "skills/a"), { recursive: true });
  mkdirSync(join(root, "adapters/vcs"), { recursive: true });
  writeFileSync(join(root, "skills/a/SKILL.md"), "---\nname: a\n---\n" + "x".repeat(400));
  writeFileSync(join(root, "adapters/vcs/v.md"), "y".repeat(80));
  return root;
}

test("--init writes ceilings equal to the tree, then the check passes and --init refuses to overwrite", () => {
  const root = scratch();
  const init = run(root, "--init");
  assert.equal(init.status, 0, init.stderr);
  const budget = JSON.parse(readFileSync(join(root, "skill-budget.json"), "utf8"));
  assert.equal(budget.slackPercent, 5);
  assert.equal(budget.ceilings["skills/a/SKILL.md"], 104);
  assert.equal(run(root).status, 0);
  assert.equal(run(root, "--init").status, 1);
});

test("a file grown past the slack fails the check, and --lower never raises it", () => {
  const root = scratch();
  run(root, "--init");
  writeFileSync(join(root, "adapters/vcs/v.md"), "y".repeat(400));
  const failed = run(root);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /adapters\/vcs\/v\.md: 100 tokens .* above its ceiling 20/);
  assert.equal(run(root, "--lower").status, 1);
  assert.equal(JSON.parse(readFileSync(join(root, "skill-budget.json"), "utf8")).ceilings["adapters/vcs/v.md"], 20);
});

test("--lower locks in a saving", () => {
  const root = scratch();
  run(root, "--init");
  writeFileSync(join(root, "adapters/vcs/v.md"), "y".repeat(40));
  assert.equal(run(root, "--lower").status, 0);
  assert.equal(JSON.parse(readFileSync(join(root, "skill-budget.json"), "utf8")).ceilings["adapters/vcs/v.md"], 10);
});
