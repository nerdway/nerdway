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

/** Config-dir entries nerdway owns for itself; a project slug may not shadow them. */
export const RESERVED_CONFIG_DIR_NAMES = ["wiki", PROJECTS_DIR_NAME] as const;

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
 * new config, and a reserved name (`wiki`, `projects`) is refused — those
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

function stripRemotePrefix(url: string): string {
  const https = `https:${"/".repeat(2)}`;
  const http = `http:${"/".repeat(2)}`;
  if (url.startsWith("git@")) return url.slice(4);
  if (url.startsWith(https)) return url.slice(https.length);
  if (url.startsWith(http)) return url.slice(http.length);
  return url;
}

function slugFromRemote(url: string, aliases: string | null): string {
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

function gitRemote(projectDir: string): string {
  try {
    return execFileSync("git", ["-C", projectDir, "config", "--get", "remote.origin.url"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

export function resolveSlug(projectDir: string, options: ResolveSlugOptions = {}): string {
  const slugPath = join(projectDir, ".nerdbrain-slug");
  if (isFile(slugPath)) return slugFromFile(readText(slugPath) ?? "");
  const remote = (options.gitRemote ?? gitRemote)(projectDir).trim();
  if (remote.length > 0) return slugFromRemote(remote, options.aliasesPath === undefined ? null : readText(options.aliasesPath));
  return basename(projectDir).toLowerCase().replace(/[^a-z0-9-]/g, "");
}

export function configPaths(
  repoRoot: string,
  env: NodeJS.ProcessEnv,
  options: ConfigLocationOptions = {},
): { configDir: string; slug: string } {
  const home = options.home ?? homedir();
  return {
    configDir: resolveConfigDir(env, options.platform ?? process.platform, home),
    slug: resolveSlug(repoRoot, { aliasesPath: options.aliasesPath, gitRemote: options.gitRemote }),
  };
}

/** Where a project's config lives, relative to the repo root, under the `repo` strategy. */
export const REPO_CONFIG_FILE = join(".nerdway", "config.yml");

export type ProjectConfigStrategy = "user" | "repo";

export interface ProjectConfigLocation {
  strategy: ProjectConfigStrategy;
  path: string;
  configDir: string;
  slug: string;
  /** True when the slug shadows a nerdway-owned config-dir name (wiki, projects). */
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
  const { configDir, slug } = configPaths(repoRoot, env, options);
  const repoPath = join(repoRoot, REPO_CONFIG_FILE);
  if (isFile(repoPath)) return { strategy: "repo", path: repoPath, configDir, slug };
  const path = userProjectConfigPath(configDir, slug);
  if (isFile(path)) return { strategy: "user", path, configDir, slug };
  if (!isReservedConfigSlug(slug)) {
    const migrated = migrateLegacyProjectConfig(configDir, slug);
    if (migrated !== null) return { strategy: "user", path, configDir, slug };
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
