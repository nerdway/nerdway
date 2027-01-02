import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { nearestPassed, releaseDecision } from "./lib/release-due.ts";

function option(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function checkedVersion(value: unknown, source: string): string {
  return typeof value === "string" && /^\d+\.\d+\.\d+$/.test(value) ? value : fail(`${source} holds no version: ${JSON.stringify(value)}`);
}

const argv = process.argv.slice(2);
const root = option(argv, "--root") ?? join(dirname(fileURLToPath(import.meta.url)), "..");
const previous = (option(argv, "--after") ?? "").replace(/^v/, "");
const newestRelease = previous.length > 0 ? checkedVersion(previous, "the newest release") : null;
const passedFile = option(argv, "--passed") ?? fail("--passed <file> is required");

const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
const lines = (text: string) => text.split(/\r?\n/).filter((line) => line.length > 0);

function versionAt(sha: string): string {
  const path = `${sha}:.claude-plugin/plugin.json`;
  try {
    return checkedVersion((JSON.parse(git("show", path)) as { version?: unknown }).version, path);
  } catch (error) {
    return fail(`cannot read ${path}: ${String(error)}`);
  }
}

const passed = new Set(lines(readFileSync(passedFile, "utf8")));
if (passed.size === 0) fail(`${passedFile} names no passed commit`);

const [head, ...earlier] = lines(git("rev-list", "--first-parent", "HEAD"));
const baseSha = nearestPassed(earlier, passed);

const { due, reason } = releaseDecision({
  version: versionAt(head),
  newestRelease,
  base: baseSha === null ? null : { sha: baseSha, version: versionAt(baseSha) },
});

console.error(reason);
console.log(`due=${due}`);
