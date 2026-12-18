import { compareVersions } from "./version.ts";
import { readFrontmatter } from "./yaml.ts";

export type VersionDrift = { kind: "version-drift"; installed: string; release: string };

export function detectVersionDrift(installed: string, release: string | null): VersionDrift | null {
  if (release === null || compareVersions(installed, release) >= 0) return null;
  return { kind: "version-drift", installed, release };
}

export type StaleSkillCopy = { kind: "stale-skill-copy"; path: string; name: string };
export type DuplicateSkillCopy = { kind: "duplicate-skill-copy"; path: string; name: string };
export type SkillCopy = StaleSkillCopy | DuplicateSkillCopy;

export type SkillDot = ".claude" | ".cursor" | ".agents";

// `dot` is the dot-directory a skills folder sits in; it is absent for a folder named by NERDWAY_SKILL_DIRS.
export type SkillEntry = { path: string; text: string; dot?: SkillDot };

export const HISTORICAL_SKILL_NAMES = [
  "linear-issue-workflow",
  "linear-issue-writer",
  "linear-issue-close",
  "linear-continue",
] as const;

function frontmatterName(text: string): string | null {
  const { fields, error } = readFrontmatter(text);
  if (error !== undefined) return null;
  return typeof fields.name === "string" ? fields.name : null;
}

export type Runtime = "claude" | "cursor";

// The user skill folders each agent loads next to its plugins.
export const LOADED_SKILL_DIRS: Record<Runtime, readonly SkillDot[]> = {
  claude: [".claude"],
  cursor: [".cursor", ".agents", ".claude"],
};

// A skill carries no version, so only a historical name proves a copy stale. A copy under a
// current name is reported only where the running agent loads it next to the plugin.
export function findSkillCopies(entries: SkillEntry[], currentNames: string[], runtime: Runtime): SkillCopy[] {
  const historical = new Set<string>(HISTORICAL_SKILL_NAMES);
  const current = new Set(currentNames);
  const loaded = new Set<SkillDot>(LOADED_SKILL_DIRS[runtime]);
  const findings: SkillCopy[] = [];
  for (const entry of entries) {
    const name = frontmatterName(entry.text);
    if (name === null) continue;
    if (historical.has(name)) {
      findings.push({ kind: "stale-skill-copy", path: entry.path, name });
      continue;
    }
    const isPluginCopy = current.has(name) && /nerdway|nerdbrain/i.test(entry.text);
    const isLoaded = entry.dot === undefined || loaded.has(entry.dot);
    if (isPluginCopy && isLoaded) findings.push({ kind: "duplicate-skill-copy", path: entry.path, name });
  }
  return findings;
}

export type Finding = VersionDrift | SkillCopy;

const SHOWN_HEADER = "nerdway install check (already shown to the user at session start):";
const CONTEXT_HEADER = "nerdway install check:";

function updateRemedy(runtime: Runtime, pluginRoot: string): string {
  if (runtime === "claude") {
    return "run /plugin marketplace update nerdway, then /plugin update nerdway@nerdway, then restart";
  }
  if (pluginRoot.replaceAll("\\", "/").includes("/.cursor/plugins/local/")) {
    return `run git -C ${pluginRoot} pull --ff-only, then Reload Window`;
  }
  return "run agent plugin marketplace remove nerdway, then agent plugin marketplace add nerdway/nerdway, then reinstall the nerdway card in Customize";
}

function describe(finding: Finding, runtime: Runtime, pluginRoot: string): string {
  if (finding.kind === "version-drift") {
    return `nerdway plugin ${finding.installed} is installed, release ${finding.release} is out (${releaseUrl(finding.release)}): ${updateRemedy(runtime, pluginRoot)}`;
  }
  if (finding.kind === "duplicate-skill-copy") {
    return `the nerdway skill ${finding.name} is loaded twice, from the plugin and from ${finding.path}: remove that copy`;
  }
  return `stale copy of the nerdway skill ${finding.name} at ${finding.path}: remove it, the plugin ships the current version`;
}

export type ContextEvent = "SessionStart" | "UserPromptSubmit";

export interface ContextOptions {
  event?: ContextEvent;
  systemMessage?: string;
}

export function renderContextOutput(context: string, runtime: Runtime, options: ContextOptions = {}): string {
  if (context.length === 0) return "";
  if (runtime === "claude") {
    const hookSpecificOutput = { hookEventName: options.event ?? "SessionStart", additionalContext: context };
    if (options.systemMessage === undefined) return JSON.stringify({ hookSpecificOutput });
    return JSON.stringify({ systemMessage: options.systemMessage, hookSpecificOutput });
  }
  return JSON.stringify({ additional_context: context });
}

export function renderHookOutput(findings: Finding[], runtime: Runtime, pluginRoot: string): string {
  if (findings.length === 0) return "";
  const warning = findings.map((finding) => describe(finding, runtime, pluginRoot)).join("\n");
  const header = runtime === "claude" ? SHOWN_HEADER : CONTEXT_HEADER;
  return renderContextOutput(`${header}\n${warning}`, runtime, { systemMessage: warning });
}

const VERSION_FORMAT = /^\d+\.\d+\.\d+$/;

function versionOrNull(value: unknown): string | null {
  return typeof value === "string" && VERSION_FORMAT.test(value) ? value : null;
}

export const LATEST_RELEASE_URL = "https://api.github.com/repos/nerdway/nerdway/releases/latest";

export function releaseUrl(version: string): string {
  return `https://github.com/nerdway/nerdway/releases/tag/v${version}`;
}

export async function fetchReleaseVersion(fetchImpl: typeof fetch, timeoutMs = 3000): Promise<string | null> {
  try {
    const response = await fetchImpl(LATEST_RELEASE_URL, {
      headers: { accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const release = (await response.json()) as { tag_name?: unknown };
    return typeof release.tag_name === "string" ? versionOrNull(release.tag_name.replace(/^v/, "")) : null;
  } catch {
    return null;
  }
}

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const CACHE_FILE = "release-version.json";

export function cachedReleaseVersion(text: string | null, now: number): { version: string | null } | null {
  if (text === null) return null;
  try {
    const entry = JSON.parse(text) as { version?: unknown; fetchedAt?: unknown };
    if (typeof entry.fetchedAt !== "number" || now - entry.fetchedAt >= CACHE_TTL_MS) return null;
    if (entry.version === null) return { version: null };
    const version = versionOrNull(entry.version);
    return version === null ? null : { version };
  } catch {
    return null;
  }
}

export function cacheEntry(version: string | null, now: number): string {
  return JSON.stringify({ version, fetchedAt: now });
}

export interface ReleaseLookup {
  env: Record<string, string | undefined>;
  readCache: () => string | null;
  now: number;
  fetchImpl: typeof fetch;
}

export async function resolveReleaseVersion(
  lookup: ReleaseLookup,
): Promise<{ version: string | null; cacheWrite: string | null }> {
  if (lookup.env.NERDWAY_NO_UPDATE_CHECK === "1") return { version: null, cacheWrite: null };

  const override = lookup.env.NERDWAY_RELEASE_VERSION;
  if (override !== undefined) return { version: versionOrNull(override), cacheWrite: null };

  const cached = cachedReleaseVersion(lookup.readCache(), lookup.now);
  if (cached !== null) return { version: cached.version, cacheWrite: null };

  const fetched = await fetchReleaseVersion(lookup.fetchImpl);
  return { version: fetched, cacheWrite: cacheEntry(fetched, lookup.now) };
}
