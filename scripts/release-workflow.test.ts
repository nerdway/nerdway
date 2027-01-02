import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parseDocument } from "./lib/yaml.ts";

type Step = { id?: string; name?: string; uses?: string; if?: string; with?: Record<string, unknown>; env?: Record<string, string>; run?: string };
type Workflow = {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  concurrency: Record<string, unknown>;
  jobs: { release: { if: string; env?: Record<string, string>; steps: Step[] } };
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const parsed = parseDocument(readFileSync(join(root, ".github/workflows/release.yml"), "utf8"));
assert.deepEqual(parsed.errors, []);
const workflow = parsed.value as Workflow;
const job = workflow.jobs.release;
const condense = (text: string | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

function stepRunning(command: string): Step {
  const steps = job.steps.filter((step) => step.run?.includes(command));
  assert.equal(steps.length, 1, `steps running "${command}"`);
  return steps[0];
}

test("the release follows validate-plugin on main and tags the tested commit", () => {
  assert.deepEqual(workflow.on.workflow_run, { workflows: ["validate-plugin"], types: ["completed"], branches: ["main"] });
  assert.equal(job.env?.COMMIT, "${{ github.event.workflow_run.head_sha || github.sha }}");
  const checkout = job.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
  assert.deepEqual(checkout?.with, { ref: "${{ env.COMMIT }}", "fetch-depth": 0 });
  assert.match(stepRunning("gh release create").run ?? "", /--target "\$COMMIT"/);
});

test("only a passed push run or a start by hand on main releases", () => {
  assert.equal(
    condense(job.if),
    "(github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main') || " +
      "(github.event_name == 'workflow_run' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push')",
  );
});

test("release runs wait in one queue and none is cancelled", () => {
  assert.deepEqual(workflow.concurrency, { group: "release", "cancel-in-progress": false, queue: "max" });
});

test("the token writes releases and reads the runs of the checks, nothing else", () => {
  assert.deepEqual(workflow.permissions, { contents: "write", actions: "read" });
});

test("the release step runs after a check only when the decision says due", () => {
  const decision = stepRunning("release-due.ts");
  assert.equal(decision.if, "github.event_name == 'workflow_run'");
  assert.match(decision.run ?? "", /gh run list --workflow validate-plugin\.yml --branch main --event push --status success /);
  assert.equal(
    condense(stepRunning("gh release create").if),
    `github.event_name == 'workflow_dispatch' || steps.${decision.id}.outputs.due == 'true'`,
  );
});

test("a start by hand skips the decision and still refuses a released version", () => {
  assert.ok("workflow_dispatch" in workflow.on);
  assert.equal(stepRunning("release-due.ts").if, "github.event_name == 'workflow_run'");
  const release = stepRunning("gh release create");
  assert.match(release.if ?? "", /^github\.event_name == 'workflow_dispatch' \|\|/);
  assert.match(release.run ?? "", /if gh release view "v\$version"[^]*exit 1[^]*gh release create/);
});

test("the decision and the notes start from the same previous release", () => {
  const newest = stepRunning("gh release list");
  const tag = `\${{ steps.${newest.id}.outputs.tag }}`;
  assert.equal(stepRunning("release-due.ts").env?.PREVIOUS, tag);
  assert.equal(stepRunning("release-notes.ts").env?.PREVIOUS, tag);
});

test("no expression stands inside a run script", () => {
  for (const step of job.steps) assert.doesNotMatch(step.run ?? "", /\$\{\{/, step.name);
});
