import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "pending-vault.ts");

function run(args: string[], input = "") {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", input });
}

test("format-guide writes the queue comment and list reads it back from gh issue view JSON", () => {
  const out = mkdtempSync(join(tmpdir(), "pending-vault-cli-"));
  try {
    const text = "# Acme\n\nSource: https://github.com/acme/app/issues/7\n";
    const formatted = run(["format-guide", "--path", "guides/acme.md", "--mode", "create", "--entity", "none", "--out", out], text);
    assert.equal(formatted.status, 0, formatted.stderr);
    const files = formatted.stdout.trim().split("\n");
    assert.equal(files.length, 1);
    const body = readFileSync(files[0], "utf8");
    const listed = run(["list"], JSON.stringify({ comments: [{ body }] }));
    assert.equal(listed.status, 0, listed.stderr);
    assert.deepEqual(JSON.parse(listed.stdout), [{ kind: "guide", path: "guides/acme.md", mode: "create", entityPage: null, text }]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("format-outcome and outcome agree; a verification line must come from the verify command", () => {
  const line = "verified guides/acme.md 10 bytes sha256:0123456789ab 2026-11-23";
  const verified = run(["format-outcome", "verified", "--path", "guides/acme.md", "--verification", line]);
  assert.equal(verified.status, 0, verified.stderr);
  const outcome = run(["outcome"], JSON.stringify([verified.stdout]));
  assert.deepEqual(JSON.parse(outcome.stdout), { kind: "verified", path: "guides/acme.md", verification: line });
  assert.equal(run(["format-outcome", "verified", "--path", "guides/acme.md", "--verification", "written"]).status, 2);
  assert.equal(run(["format-guide", "--path", "g.md", "--mode", "create", "--entity", "none", "--out", tmpdir()], "  ").status, 2);
  assert.equal(run(["nope"]).status, 2);
});

test("open lists a queued checkpoint until format-checkpoint-outcome answers it", () => {
  const out = mkdtempSync(join(tmpdir(), "pending-vault-open-"));
  try {
    const page = "entities/projects/github-com-acme-app.md";
    const entry = "- 2026-11-23 #7: plan accepted";
    const formatted = run(["format-checkpoint", "--page", page, "--entry", entry, "--out", out]);
    const queued = readFileSync(formatted.stdout.trim(), "utf8");
    assert.deepEqual(JSON.parse(run(["open"], JSON.stringify([queued])).stdout), [{ kind: "checkpoint", page, entry }]);
    const answer = run(["format-checkpoint-outcome", "--page", page, "--verification", `verified ${page} 9 bytes sha256:111111111111 2026-11-23`]);
    assert.equal(answer.status, 0, answer.stderr);
    assert.deepEqual(JSON.parse(run(["open"], JSON.stringify([queued, answer.stdout])).stdout), []);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("format-checkpoint-outcome --entry names the entry, so open keeps a second entry of the same page", () => {
  const page = "entities/projects/github-com-acme-app.md";
  const verification = `verified ${page} 9 bytes sha256:111111111111 2026-12-18`;
  const first = "- 2026-12-01 — #7 · in-review · 7-acme @ abc1234 — next: merge the pull request";
  const second = "- 2026-12-02 — #7 · done · main @ def5678 — next: none";
  const queued = [first, second].map((entry) => `## Pending checkpoint\n\nPage: ${page}\n\n${entry}\n`);
  const answer = run(["format-checkpoint-outcome", "--page", page, "--verification", verification, "--entry", first]);
  assert.equal(answer.status, 0, answer.stderr);
  assert.match(answer.stdout, new RegExp(`\\nEntry: ${first.slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} sha256:df25f5efa1b1\\n$`));
  const closedIssue = { state: "CLOSED", comments: [...queued, answer.stdout].map((body) => ({ body })) };
  assert.deepEqual(JSON.parse(run(["open"], JSON.stringify(closedIssue)).stdout), [{ kind: "checkpoint", page, entry: second }]);
  const restComments = [...queued, answer.stdout].map((body) => ({ body }));
  assert.deepEqual(JSON.parse(run(["open"], JSON.stringify(restComments)).stdout), [{ kind: "checkpoint", page, entry: second }]);
});

test("open prints a queue comment it cannot read with its position and reason", () => {
  const opened = run(["open"], JSON.stringify([{ body: "## Plan" }, { body: "## Pending checkpoint\n\n- 2026-12-20 — #7 · todo · acme @ abc1234 — next: none\n" }]));
  assert.equal(opened.status, 0, opened.stderr);
  assert.deepEqual(JSON.parse(opened.stdout), [{ kind: "unreadable", queue: "checkpoint", comment: 2, reason: "no `Page:` line" }]);
});
