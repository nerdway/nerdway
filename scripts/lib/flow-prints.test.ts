import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { EXAMPLE_PLATFORMS, EXAMPLE_ROOT, flowCalls, flowPrints, printCall } from "./flow-prints.ts";
import { stringify } from "./yaml.ts";
import type { BudgetFile } from "../types/skill-budget.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const budget = JSON.parse(read("skill-budget.json")) as BudgetFile;
const contract = JSON.parse(read("workflow-graph.json"));
const axes = Object.entries(contract.adapters as Record<string, { operations: { id: string }[] }>);

test("the calls of a flow are the operations and sections its files name, each once, and the ones it lists", () => {
  const text = "Run `issue.read`, `vcs auth.check`, `issue.read` and `post-plan.after-plan --host <host>`; `vcs --section \"Magic words\"`. The word issue.comment is prose.";
  const listed = ["pr.merge", 'trackers --section "Children on close"'];
  assert.deepEqual(
    flowCalls(root, [text], listed).map(({ axis, op, section }) => `${axis} ${op ?? `## ${section}`}`),
    ["trackers issue.read", "trackers ## Children on close", "vcs auth.check", "vcs pr.merge", "vcs ## Magic words", "hosts post-plan.after-plan"],
  );
  assert.throws(() => flowCalls(root, [], ["pr.explode"]), /unknown operation pr\.explode/);
});

for (const flow of budget.flows) {
  test(`${flow.id} counts what the scripts print for every operation its files name, and no adapter file`, () => {
    assert.deepEqual(flow.files.filter((path) => /^adapters\/(?:trackers|vcs|vault|hosts)\//.test(path)), []);
    const printed = flowPrints(root, flow, flow.files.map(read));
    assert.match(printed, /^platform: \{/);
    for (const [axis, { operations }] of axes) {
      for (const { id } of operations) {
        if (!flow.files.some((path) => read(path).includes(`\`${id}\``)) && !(flow.operations ?? []).includes(id)) continue;
        assert.match(printed, new RegExp(`adapters/${axis}/[a-z-]+\\.md(?: · ${id.replaceAll(".", "\\.")} -->|: ${id.replaceAll(".", "\\.")} is not supported)`), id);
      }
    }
    for (const [, axis, section] of flow.files.flatMap((path) => [...read(path).matchAll(/`(\w+) --section "([^"<]+)"/g)])) {
      assert.match(printed, new RegExp(`adapters/${axis}/[a-z-]+\\.md · ## ${section} -->`));
    }
  });
}

test("a phase flow counts the vault operations that write its checkpoint", () => {
  for (const flow of budget.flows.filter(({ files }) => files.includes("skills/issue-workflow/session-summary.md"))) {
    for (const op of ["page.prepend-capped", "page.bump-updated", "log.append"]) assert.ok(flow.operations?.includes(op), `${flow.id} ${op}`);
  }
});

test("the counted text is what the real command prints", () => {
  const dir = mkdtempSync(join(tmpdir(), "flow-prints-"));
  mkdirSync(join(dir, ".nerdway"));
  spawnSync("git", ["init", "-q", dir]);
  writeFileSync(join(dir, ".nerdway", "config.yml"), stringify(EXAMPLE_PLATFORMS.github));
  const env = { PATH: process.env.PATH, HOME: dir, NERDWAY_CONFIG_DIR: join(dir, "config"), NERDWAY_WIKI: dir };
  const calls: [string[], Parameters<typeof printCall>[2], boolean][] = [
    [["issue.set-status"], { axis: "trackers", op: "issue.set-status" }, true],
    [["pr.create-draft", "--no-cli"], { axis: "vcs", op: "pr.create-draft" }, false],
    [["log.append"], { axis: "vault", op: "log.append" }, true],
    [["vcs", "--section", "Magic words"], { axis: "vcs", section: "Magic words" }, true],
    [["project.list"], { axis: "trackers", op: "project.list" }, true],
  ];
  for (const [args, call, withCli] of calls) {
    const { stdout, stderr } = spawnSync(process.execPath, [join(root, "scripts", "adapter-op.ts"), ...args], { cwd: dir, env, encoding: "utf8" });
    assert.equal(printCall(root, EXAMPLE_PLATFORMS.github, call, withCli), stdout + stderr, args.join(" "));
  }
});

test("the counted start-up output names an example directory, never this machine", () => {
  const printed = flowPrints(root, budget.flows[0], budget.flows[0].files.map(read));
  assert.ok(printed.includes(JSON.stringify(join(EXAMPLE_ROOT, "adapters", "trackers", "github.md"))));
  assert.ok(!printed.includes(JSON.stringify(root).slice(1, -1)));
});
