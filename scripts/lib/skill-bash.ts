import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { GIT_TEST_ENV } from "./git-test-env.ts";
import { sectionBody } from "../types/workflow-graph.ts";

const PLUGIN_ROOT = join(import.meta.dirname, "..", "..");

export function skillBash(path: string, heading: string, command: string): string {
  const section = sectionBody(readFileSync(join(PLUGIN_ROOT, path), "utf8").replace(/\r\n/g, "\n"), heading);
  assert.ok(section !== undefined, `${path} has no ## ${heading}`);
  const blocks = [...section.matchAll(/^( *)```bash\n([\s\S]*?)^\1```$/gm)]
    .map(([, indent, body]) => body.split("\n").map((line) => line.slice(indent.length)).join("\n"))
    .filter((body) => body.includes(command));
  assert.equal(blocks.length, 1, `${path} ## ${heading} has ${blocks.length} bash blocks with ${command}, expected 1`);
  return blocks[0];
}

export function runBash(block: string, values: Record<string, string>, cwd: string): { status: number | null; stdout: string; stderr: string } {
  const script = Object.entries(values).reduce((text, [placeholder, value]) => text.replaceAll(placeholder, value), block);
  assert.doesNotMatch(script, /<[A-Za-z][^>\n]*>/);
  const { status, stdout, stderr, error } = spawnSync("bash", [], { cwd, input: script, env: GIT_TEST_ENV, encoding: "utf8" });
  if (error !== undefined) throw error;
  return { status, stdout: stdout.trim(), stderr: stderr.trim() };
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: GIT_TEST_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export type TestClone = { parent: string; project: string; advanceRemote: (message?: string) => string };

export function withClone(run: (clone: TestClone) => void): void {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "nerdway-skill-bash-")));
  const parent = join(root, "with space");
  const project = join(parent, "proj");
  const colleague = join(root, "colleague");
  try {
    git(root, "init", "-q", "--bare", "-b", "main", "remote.git");
    git(root, "clone", "-q", "remote.git", colleague);
    git(colleague, "checkout", "-q", "-B", "main");
    const advanceRemote = (message = "Advance the remote") => {
      git(colleague, "commit", "-q", "--allow-empty", "-m", message);
      git(colleague, "push", "-q", "origin", "main");
      return git(colleague, "rev-parse", "HEAD");
    };
    advanceRemote("Initial commit");
    git(root, "clone", "-q", "remote.git", project);
    run({ parent, project, advanceRemote });
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}
