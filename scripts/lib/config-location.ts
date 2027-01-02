import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative } from "node:path";

export interface ResolveSlugOptions {
  aliasesPath?: string;
  gitRemote?: (projectDir: string) => string;
}

export interface ConfigLocationOptions {
  platform?: NodeJS.Platform;
  home?: string;
  aliasesPath?: string;
  gitRemote?: (projectDir: string) => string;
}

export function trimmed(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  return text.length > 0 ? text : undefined;
}

export function resolveConfigDir(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  home: string,
): string {
  const override = trimmed(env.NERDWAY_CONFIG_DIR);
  if (override !== undefined) return override;
  const xdg = trimmed(env.XDG_CONFIG_HOME);
  if (xdg !== undefined) return join(xdg, "nerdway");
  if (platform === "win32") {
    const appdata = trimmed(env.APPDATA);
    if (appdata !== undefined) return join(appdata, "nerdway");
  }
  return join(home, ".config", "nerdway");
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** User-strategy project configs live under this config-dir subdirectory. */
export const PROJECTS_DIR_NAME = "projects";

export const EXTENSIONS_DIR_NAME = "extensions";

/** Config-dir entries nerdway owns for itself; a project slug may not shadow them. */
export const RESERVED_CONFIG_DIR_NAMES = ["wiki", PROJECTS_DIR_NAME, "private-terms", EXTENSIONS_DIR_NAME] as const;

export function projectsDir(configDir: string): string {
  return join(configDir, PROJECTS_DIR_NAME);
}

export function isReservedConfigSlug(slug: string): boolean {
  return (RESERVED_CONFIG_DIR_NAMES as readonly string[]).includes(slug);
}

/** The pre-0.90 user-strategy layout, read for compatibility and migrated on contact. */
export function legacyUserProjectConfigPath(configDir: string, slug: string): string {
  return join(configDir, slug, "config.yml");
}

/**
 * Move a legacy `<config dir>/<slug>/` project directory into `projects/<slug>/`.
 * Idempotent: nothing to move returns null, a project already migrated keeps its
 * new config, and a reserved name (`wiki`, `projects`, `extensions`) is refused — those
 * directories belong to nerdway itself, never to a project.
 */
export function migrateLegacyProjectConfig(configDir: string, slug: string): string | null {
  if (isReservedConfigSlug(slug)) return null;
  const legacyDir = join(configDir, slug);
  const legacyFile = join(legacyDir, "config.yml");
  if (!isFile(legacyFile)) return null;
  const newDir = join(projectsDir(configDir), slug);
  const newFile = join(newDir, "config.yml");
  if (isFile(newFile)) return newFile;
  mkdirSync(projectsDir(configDir), { recursive: true });
  renameSync(legacyDir, newDir);
  return newFile;
}

/**
 * Session-start sweep: move every legacy `<config dir>/<slug>/config.yml` into
 * `projects/<slug>/`. Reserved names and directories without a `config.yml` are
 * skipped. Idempotent; returns a human-readable report of what moved.
 */
export function migrateLegacyProjectConfigs(configDir: string): string[] {
  const moved: string[] = [];
  if (!isDir(configDir)) return moved;
  for (const name of readdirSync(configDir).sort()) {
    const dir = join(configDir, name);
    if (!isDir(dir) || isReservedConfigSlug(name)) continue;
    if (!isFile(join(dir, "config.yml"))) continue;
    const target = migrateLegacyProjectConfig(configDir, name);
    if (target !== null) moved.push(relative(configDir, target));
  }
  return moved;
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function slugFromFile(text: string): string {
  const line = text.split("\n", 1)[0] ?? "";
  return line.replace(/[^a-z0-9-]/g, "").slice(0, 200);
}

function aliasFor(host: string, aliases: string): string {
  const line = aliases.split("\n").find((item) => item.startsWith(`${host}=`));
  if (line === undefined) return "";
  const value = line.slice(host.length + 1).split("=")[0] ?? "";
  return value.replace(/[^a-z0-9-]/g, "");
}

/** The host and repository path of a remote URL, with scheme, user info and port gone. */
interface RemoteParts {
  host: string;
  path: string;
}

function hostOf(authority: string): string {
  const at = authority.lastIndexOf("@");
  const hostPort = at === -1 ? authority : authority.slice(at + 1);
  if (hostPort.startsWith("[")) {
    const close = hostPort.indexOf("]");
    return close === -1 ? hostPort.slice(1) : hostPort.slice(1, close);
  }
  const colon = hostPort.indexOf(":");
  return colon === -1 ? hostPort : hostPort.slice(0, colon);
}

/**
 * Split a git remote into host and path. Handles `scheme://[user[:password]@]host[:port]/path`,
 * the scp-like `[user@]host:path` and local paths (no host), the forms git itself accepts.
 * Written by hand because `new URL` rejects the scp-like form.
 */
function parseRemote(url: string): RemoteParts {
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(url);
  if (scheme !== null) {
    const rest = url.slice(scheme[0].length);
    const slash = rest.indexOf("/");
    const authority = slash === -1 ? rest : rest.slice(0, slash);
    return { host: hostOf(authority), path: slash === -1 ? "" : rest.slice(slash + 1) };
  }
  if (/^[a-z]:[\\/]/i.test(url)) return { host: "", path: url };
  const firstSlash = url.indexOf("/");
  const at = (firstSlash === -1 ? url : url.slice(0, firstSlash)).lastIndexOf("@");
  const rest = at === -1 ? url : url.slice(at + 1);
  if (rest.startsWith("[")) {
    const close = rest.indexOf("]:");
    if (close !== -1) return { host: rest.slice(1, close), path: rest.slice(close + 2) };
  }
  const colon = rest.indexOf(":");
  const slash = rest.indexOf("/");
  if (colon > 0 && (slash === -1 || colon < slash)) return { host: rest.slice(0, colon), path: rest.slice(colon + 1) };
  return { host: "", path: url };
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * One repository, one host and path, whatever form it was cloned with. Azure
 * DevOps is folded to `dev.azure.com/<org>/<project>/<repo>` from the four forms
 * `skills/determine-platform/SKILL.md` lists.
 */
function canonicalRemote(parts: RemoteParts): RemoteParts {
  const host = parts.host.toLowerCase();
  const path = decodePath(parts.path).replace(/\/+$/, "").replace(/\.git$/i, "").replace(/^\/+/, "");
  const segments = path.split("/");
  if ((host === "ssh.dev.azure.com" || host === "vs-ssh.visualstudio.com") && segments[0]?.toLowerCase() === "v3") {
    return { host: "dev.azure.com", path: segments.slice(1).join("/") };
  }
  const gitAt = segments.findIndex((segment) => segment.toLowerCase() === "_git");
  if (host === "dev.azure.com" && gitAt !== -1) {
    const [org = "", ...before] = segments.slice(0, gitAt);
    const repo = segments.slice(gitAt + 1);
    return { host, path: [org, ...(before.length > 0 ? before : repo), ...repo].join("/") };
  }
  if (host.endsWith(".visualstudio.com") && host !== "vs-ssh.visualstudio.com" && gitAt !== -1) {
    const org = host.slice(0, -".visualstudio.com".length);
    const before = segments.slice(0, gitAt).filter((segment, index) => !(index === 0 && segment.toLowerCase() === "defaultcollection"));
    const repo = segments.slice(gitAt + 1);
    return { host: "dev.azure.com", path: [org, ...(before.length > 0 ? before : repo), ...repo].join("/") };
  }
  return { host, path };
}

/** The canonical slug rule: host and repository path only, reduced to `[a-z0-9-]`. */
function slugFromRemote(url: string, aliases: string | null): string {
  const { host, path } = canonicalRemote(parseRemote(url));
  const alias = aliases !== null && host.length > 0 ? aliasFor(host, aliases) : "";
  const named = alias.length > 0 ? alias : host;
  const joined = [named, path].filter((part) => part.length > 0).join("/");
  return joined.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "");
}

function stripRemotePrefix(url: string): string {
  const https = `https:${"/".repeat(2)}`;
  const http = `http:${"/".repeat(2)}`;
  if (url.startsWith("git@")) return url.slice(4);
  if (url.startsWith(https)) return url.slice(https.length);
  if (url.startsWith(http)) return url.slice(http.length);
  return url;
}

/**
 * The slug rule before the canonical one, frozen. Used for nothing but finding a project
 * config (or a cache file) stored under it, to move it to the current slug.
 */
function legacySlugFromRemote(url: string, aliases: string | null): string {
  let cleaned = stripRemotePrefix(url);
  const colon = cleaned.indexOf(":");
  if (colon !== -1) cleaned = `${cleaned.slice(0, colon)}/${cleaned.slice(colon + 1)}`;
  cleaned = cleaned.replace(/\.git$/, "");
  if (aliases !== null) {
    const slash = cleaned.indexOf("/");
    const host = slash === -1 ? cleaned : cleaned.slice(0, slash);
    const alias = aliasFor(host, aliases);
    if (alias.length > 0) {
      const rest = slash === -1 ? cleaned : cleaned.slice(slash + 1);
      cleaned = `${alias}/${rest}`;
    }
  }
  return cleaned.replace(/[/.]/g, "-").toLowerCase();
}

function gitOutput(projectDir: string, ...args: string[]): string {
  try {
    return execFileSync("git", ["-C", projectDir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function gitRemote(projectDir: string): string {
  return gitOutput(projectDir, "config", "--get", "remote.origin.url");
}

/** The slug, and the one the frozen legacy rule gives when the slug came from the remote and differs. */
interface SlugResolution {
  slug: string;
  legacySlug?: string;
}

function resolveSlugs(projectDir: string, options: ResolveSlugOptions): SlugResolution {
  const slugPath = join(projectDir, ".nerdbrain-slug");
  if (isFile(slugPath)) return { slug: slugFromFile(readText(slugPath) ?? "") };
  const remote = (options.gitRemote ?? gitRemote)(projectDir).trim();
  if (remote.length > 0) {
    const aliases = options.aliasesPath === undefined ? null : readText(options.aliasesPath);
    const slug = slugFromRemote(remote, aliases);
    if (slug.length > 0) {
      const legacySlug = legacySlugFromRemote(remote, aliases);
      return legacySlug === slug ? { slug } : { slug, legacySlug };
    }
  }
  return { slug: basename(projectDir).toLowerCase().replace(/[^a-z0-9-]/g, "") };
}

export function remotePath(url: string): string {
  return canonicalRemote(parseRemote(url)).path;
}

export function originHost(projectDir: string): string {
  return parseRemote(gitOutput(projectDir, "remote", "get-url", "origin")).host.toLowerCase();
}

export function originPath(projectDir: string): string {
  return remotePath(gitOutput(projectDir, "remote", "get-url", "origin"));
}

export function resolveSlug(projectDir: string, options: ResolveSlugOptions = {}): string {
  return resolveSlugs(projectDir, options).slug;
}

function resolvePaths(
  repoRoot: string,
  env: NodeJS.ProcessEnv,
  options: ConfigLocationOptions,
): { configDir: string } & SlugResolution {
  const home = options.home ?? homedir();
  return {
    configDir: resolveConfigDir(env, options.platform ?? process.platform, home),
    ...resolveSlugs(repoRoot, { aliasesPath: options.aliasesPath, gitRemote: options.gitRemote }),
  };
}

export function configPaths(
  repoRoot: string,
  env: NodeJS.ProcessEnv,
  options: ConfigLocationOptions = {},
): { configDir: string; slug: string } {
  const { configDir, slug } = resolvePaths(repoRoot, env, options);
  return { configDir, slug };
}

/** A name the legacy rule produced that may be used as one directory or file name under nerdway's own directories. */
function isSafeLegacyName(name: string): boolean {
  if (name.length === 0 || name === "." || name === "..") return false;
  if (/[/\\\0]/.test(name)) return false;
  return !isReservedConfigSlug(name);
}

function exists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Move the project directory stored under the slug the legacy rule gave this
 * clone's remote (in `projects/`, else in the pre-0.90 place) to
 * `projects/<slug>/`. Never overwrites, and reports nothing: neither a return
 * value nor an error may carry the legacy slug, which can hold a token.
 */
function migrateLegacySlugConfig(configDir: string, legacySlug: string, slug: string): boolean {
  if (!isSafeLegacyName(legacySlug)) return false;
  const newDir = join(projectsDir(configDir), slug);
  if (exists(newDir)) return false;
  for (const legacyDir of [join(projectsDir(configDir), legacySlug), join(configDir, legacySlug)]) {
    if (!isFile(join(legacyDir, "config.yml"))) continue;
    try {
      mkdirSync(projectsDir(configDir), { recursive: true });
      renameSync(legacyDir, newDir);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Resolve the slug and, when the legacy rule named a file `<dir>/<legacy slug><suffix>`
 * for this clone's remote, rename it to `<dir>/<slug><suffix>`. An existing file
 * under the new name wins. Returns the slug; never the legacy one.
 */
export function resolveSlugMovingFile(projectDir: string, options: ResolveSlugOptions, dir: string, suffix: string): string {
  const { slug, legacySlug } = resolveSlugs(projectDir, options);
  if (legacySlug === undefined || slug.length === 0 || !isSafeLegacyName(legacySlug)) return slug;
  const legacyPath = join(dir, `${legacySlug}${suffix}`);
  const newPath = join(dir, `${slug}${suffix}`);
  if (!isFile(legacyPath) || exists(newPath)) return slug;
  try {
    renameSync(legacyPath, newPath);
  } catch {
    return slug;
  }
  return slug;
}

/** Where a project's config lives, relative to the repo root, under the `repo` strategy. */
export const REPO_CONFIG_FILE = join(".nerdway", "config.yml");

export type ProjectConfigStrategy = "user" | "repo";

export interface ProjectConfigLocation {
  strategy: ProjectConfigStrategy;
  path: string;
  configDir: string;
  slug: string;
  /** True when the slug shadows a nerdway-owned config-dir name (RESERVED_CONFIG_DIR_NAMES). */
  reserved?: true;
}

/** The user-strategy path, `<config dir>/projects/<slug>/config.yml`. */
export function userProjectConfigPath(configDir: string, slug: string): string {
  return join(projectsDir(configDir), slug, "config.yml");
}

/**
 * The one answer to "which file is this project's config". The `repo`
 * strategy is recorded by the file itself: `<repo>/.nerdway/config.yml`
 * present means `repo`; otherwise the default `user` strategy applies.
 */
export function projectConfigLocation(
  repoRoot: string,
  env: NodeJS.ProcessEnv,
  options: ConfigLocationOptions = {},
): ProjectConfigLocation {
  const { configDir, slug, legacySlug } = resolvePaths(repoRoot, env, options);
  const repoPath = join(repoRoot, REPO_CONFIG_FILE);
  if (isFile(repoPath)) return { strategy: "repo", path: repoPath, configDir, slug };
  const path = userProjectConfigPath(configDir, slug);
  if (isFile(path)) return { strategy: "user", path, configDir, slug };
  if (!isReservedConfigSlug(slug)) {
    const migrated = migrateLegacyProjectConfig(configDir, slug);
    if (migrated !== null) return { strategy: "user", path, configDir, slug };
    if (legacySlug !== undefined && migrateLegacySlugConfig(configDir, legacySlug, slug)) {
      return { strategy: "user", path, configDir, slug };
    }
  }
  return {
    strategy: "user",
    path,
    configDir,
    slug,
    ...(isReservedConfigSlug(slug) ? { reserved: true as const } : {}),
  };
}

/** The short name a message uses for the project file: `<slug>/config.yml` or `.nerdway/config.yml`. */
export function projectConfigLabel(location: ProjectConfigLocation): string {
  if (location.strategy === "repo") return ".nerdway/config.yml";
  return location.slug.length === 0 ? "project config" : `${location.slug}/config.yml`;
}

/** False when the user strategy has no slug to name a file with. */
export function hasProjectConfigPath(location: ProjectConfigLocation): boolean {
  return location.strategy === "repo" || location.slug.length > 0;
}
