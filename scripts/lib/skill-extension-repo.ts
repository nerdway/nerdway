import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SKILL_EXTENSION_NAME } from "./config-sections.ts";
import { byCodeUnit, extensionsDir, parseExtensionText, SLOTS, type Slot } from "./skill-extensions.ts";

// Install, update and remove skill extensions from git repositories. One
// repository is one extension; its layout is the installed layout
// (`<skill-name>/<before|after>/<file>.md`). Install and update run in two
// calls: the first prints a summary and the commit it shows, the second
// carries that commit and refuses when the repository has moved since.

export type SummaryFile = { file: string; skill: string; slot: Slot; sha: string; when?: string; reason?: string };

export type ExtensionSummary = {
  files: SummaryFile[];
  /** `<skill-name>` directories that match no skill of the plugin. */
  unknownSkills: string[];
  /** Paths in a skill directory that are neither `before/` nor `after/`. */
  ignored: string[];
};

export type Refused = { status: "refused"; errors: string[] };

export type PreparedInstall = { status: "ok"; name: string; url: string; commit: string; summary: ExtensionSummary } | Refused;

export type FileChange = { change: "added" | "removed" | "changed"; file: string; when?: string; reason?: string };

export type PreparedUpdate =
  | { status: "ok"; name: string; from: string; commit: string; changes: FileChange[]; summary: ExtensionSummary }
  | { status: "up-to-date"; name: string; commit: string }
  | Refused;

export type Done = { status: "ok"; name: string; path: string; commit?: string } | Refused;

type Skills = ReadonlySet<string>;

const SKILL_DIR = /^[a-z][a-z0-9-]*$/;
const GIT_CONFIG = ["-c", "protocol.ext.allow=never", "-c", "submodule.recurse=false"];

function git(cwd: string, args: string[]): string {
  return execFileSync("git", [...GIT_CONFIG, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

function gitError(error: unknown): string {
  const stderr = (error as { stderr?: unknown }).stderr;
  const text = typeof stderr === "string" && stderr.trim() !== "" ? stderr.trim() : (error as Error).message;
  return text.split("\n").filter((line) => line.trim() !== "").slice(-3).join(" ");
}

function refused(...errors: string[]): Refused {
  return { status: "refused", errors };
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** The last segment of a git URL or path, without `.git`; undefined when that is not a valid extension name. */
export function extensionNameFromUrl(url: string): string | undefined {
  const segments = url.replace(/[\\/]+$/, "").split(/[\\/:]/);
  const last = (segments[segments.length - 1] ?? "").replace(/\.git$/, "");
  return SKILL_EXTENSION_NAME.test(last) ? last : undefined;
}

function nameOrRefusal(name: string | undefined, url?: string): string | Refused {
  if (name === undefined) {
    return refused(`the URL ${url ?? ""} gives no valid extension name (${SKILL_EXTENSION_NAME.source}); choose one with --name <name>`);
  }
  if (!SKILL_EXTENSION_NAME.test(name)) return refused(`${name} is not a valid extension name (${SKILL_EXTENSION_NAME.source})`);
  return name;
}

function commitMatches(actual: string, shown: string): boolean {
  return /^[0-9a-f]{7,64}$/i.test(shown) && actual.toLowerCase().startsWith(shown.toLowerCase());
}

/** What one commit of an extension repository carries, read from git without touching the working tree. */
export function describeCommit(dir: string, commit: string, skills: Skills): ExtensionSummary {
  const files: SummaryFile[] = [];
  const skillDirs = new Set<string>();
  const ignored = new Set<string>();
  const listing = git(dir, ["ls-tree", "-r", "-z", "--full-tree", commit]);
  for (const record of listing.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    const [mode, type, sha] = record.slice(0, tab).split(" ");
    const parts = record.slice(tab + 1).split("/");
    if (parts.length < 2 || parts.some((part) => part.startsWith("."))) continue;
    const [skill, slot, name] = parts;
    if (!SKILL_DIR.test(skill)) {
      ignored.add(skill);
      continue;
    }
    skillDirs.add(skill);
    if (!(SLOTS as readonly string[]).includes(slot) || parts.length === 2) {
      ignored.add(`${skill}/${slot}`);
      continue;
    }
    const file = `${skill}/${slot}/${name}`;
    if (parts.length > 3) {
      if (!files.some((entry) => entry.file === file)) files.push({ file, skill, slot: slot as Slot, sha: "", reason: "not a regular file" });
      continue;
    }
    const entry: SummaryFile = { file, skill, slot: slot as Slot, sha };
    if (mode === "120000") entry.reason = "a symbolic link, not a regular file";
    else if (type !== "blob") entry.reason = "not a regular file";
    else if (!name.endsWith(".md")) entry.reason = "not a Markdown (.md) file";
    else {
      const parsed = parseExtensionText(git(dir, ["cat-file", "blob", sha]));
      if ("reason" in parsed) entry.reason = parsed.reason;
      else entry.when = parsed.when;
    }
    files.push(entry);
  }
  files.sort((a, b) => byCodeUnit(a.file, b.file));
  return {
    files,
    unknownSkills: [...skillDirs].filter((skill) => !skills.has(skill)).sort(byCodeUnit),
    ignored: [...ignored].sort(byCodeUnit),
  };
}

function clone(url: string, into: string): void {
  git(tmpdir(), ["clone", "--quiet", "--no-recurse-submodules", "--", url, into]);
}

/** First call of install: clone into a temporary directory, describe, and leave nothing behind. */
export function prepareInstall(options: { configDir: string; url: string; name?: string; skills: Skills }): PreparedInstall {
  const name = nameOrRefusal(options.name ?? extensionNameFromUrl(options.url), options.url);
  if (typeof name !== "string") return name;
  if (exists(join(extensionsDir(options.configDir), name))) return refused(`${name} is already installed; use update or remove`);
  const temp = mkdtempSync(join(tmpdir(), "nerdway-extension-"));
  try {
    const checkout = join(temp, name);
    try {
      clone(options.url, checkout);
    } catch (error) {
      return refused(`git clone failed: ${gitError(error)}`);
    }
    const commit = git(checkout, ["rev-parse", "HEAD"]).trim();
    return { status: "ok", name, url: options.url, commit, summary: describeCommit(checkout, commit, options.skills) };
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Second call of install: clone into a staging directory, check the commit, and move it into place. */
export function confirmInstall(options: { configDir: string; url: string; name?: string; commit: string; skills: Skills }): Done {
  const name = nameOrRefusal(options.name ?? extensionNameFromUrl(options.url), options.url);
  if (typeof name !== "string") return name;
  const root = extensionsDir(options.configDir);
  const target = join(root, name);
  if (exists(target)) return refused(`${name} is already installed; use update or remove`);
  mkdirSync(root, { recursive: true });
  const staging = mkdtempSync(join(root, `.staging-${name}-`));
  try {
    try {
      git(root, ["clone", "--quiet", "--no-recurse-submodules", "--", options.url, staging]);
    } catch (error) {
      return refused(`git clone failed: ${gitError(error)}`);
    }
    const head = git(staging, ["rev-parse", "HEAD"]).trim();
    if (!commitMatches(head, options.commit)) {
      return refused(`the repository moved since the summary: it is now at ${head}, not ${options.commit}; run install again without --confirm`);
    }
    renameSync(staging, target);
    return { status: "ok", name, path: target, commit: head };
  } finally {
    if (exists(staging)) rmSync(staging, { recursive: true, force: true, maxRetries: 3 });
  }
}

function installedCheckout(configDir: string, rawName: string): { name: string; dir: string } | Refused {
  const name = nameOrRefusal(rawName);
  if (typeof name !== "string") return name;
  const dir = join(extensionsDir(configDir), name);
  if (!exists(dir)) return refused(`${name} is not installed`);
  if (!exists(join(dir, ".git"))) return refused(`${name} is not a git checkout; remove it and install it again`);
  return { name, dir };
}

/** The upstream commit after a fetch, or a refusal when the checkout has local changes or cannot fetch. */
function fetchUpstream(dir: string, name: string): { head: string; upstream: string } | Refused {
  try {
    if (git(dir, ["status", "--porcelain"]).trim() !== "") return refused(`${name} has local changes; commit or discard them before an update`);
    git(dir, ["fetch", "--quiet", "--no-recurse-submodules", "origin"]);
    return { head: git(dir, ["rev-parse", "HEAD"]).trim(), upstream: git(dir, ["rev-parse", "--verify", "@{upstream}"]).trim() };
  } catch (error) {
    return refused(`git failed for ${name}: ${gitError(error)}`);
  }
}

function changesBetween(before: ExtensionSummary, after: ExtensionSummary): FileChange[] {
  const old = new Map(before.files.map((file) => [file.file, file]));
  const next = new Map(after.files.map((file) => [file.file, file]));
  const changes: FileChange[] = [];
  for (const file of [...new Set([...old.keys(), ...next.keys()])].sort(byCodeUnit)) {
    const was = old.get(file);
    const now = next.get(file);
    const change: FileChange["change"] | undefined = was === undefined ? "added" : now === undefined ? "removed" : was.sha !== now.sha ? "changed" : undefined;
    if (change === undefined) continue;
    const shown = (now ?? was) as SummaryFile;
    changes.push({ change, file, ...(shown.when !== undefined ? { when: shown.when } : {}), ...(shown.reason !== undefined ? { reason: shown.reason } : {}) });
  }
  return changes;
}

/** First call of update: fetch, describe what changed, and leave the working tree as it is. */
export function prepareUpdate(options: { configDir: string; name: string; skills: Skills }): PreparedUpdate {
  const checkout = installedCheckout(options.configDir, options.name);
  if ("status" in checkout) return checkout;
  const fetched = fetchUpstream(checkout.dir, checkout.name);
  if ("status" in fetched) return fetched;
  if (fetched.head === fetched.upstream) return { status: "up-to-date", name: checkout.name, commit: fetched.head };
  const summary = describeCommit(checkout.dir, fetched.upstream, options.skills);
  return {
    status: "ok",
    name: checkout.name,
    from: fetched.head,
    commit: fetched.upstream,
    changes: changesBetween(describeCommit(checkout.dir, fetched.head, options.skills), summary),
    summary,
  };
}

/** Second call of update: move the checkout to the commit the summary showed, or refuse when upstream moved. */
export function confirmUpdate(options: { configDir: string; name: string; commit: string; skills: Skills }): Done {
  const checkout = installedCheckout(options.configDir, options.name);
  if ("status" in checkout) return checkout;
  const fetched = fetchUpstream(checkout.dir, checkout.name);
  if ("status" in fetched) return fetched;
  if (!commitMatches(fetched.upstream, options.commit)) {
    return refused(`the repository moved since the summary: it is now at ${fetched.upstream}, not ${options.commit}; run update again without --confirm`);
  }
  try {
    git(checkout.dir, ["reset", "--quiet", "--hard", fetched.upstream]);
  } catch (error) {
    return refused(`git reset failed for ${checkout.name}: ${gitError(error)}`);
  }
  return { status: "ok", name: checkout.name, path: checkout.dir, commit: fetched.upstream };
}

/** Delete an installed extension's directory. */
export function removeExtension(options: { configDir: string; name: string }): Done {
  const name = nameOrRefusal(options.name);
  if (typeof name !== "string") return name;
  const dir = join(extensionsDir(options.configDir), name);
  if (!exists(dir)) return refused(`${name} is not installed`);
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  return { status: "ok", name, path: dir };
}

/** The commit an installed extension is at, or undefined when it is not a git checkout. */
export function installedCommit(configDir: string, name: string): string | undefined {
  try {
    return git(join(extensionsDir(configDir), name), ["rev-parse", "HEAD"]).trim();
  } catch {
    return undefined;
  }
}
