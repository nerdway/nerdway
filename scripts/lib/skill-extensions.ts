import { lstatSync, readdirSync, readFileSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { EXTENSIONS_DIR_NAME, resolveConfigDir, type ConfigLocationOptions } from "./config-location.ts";
import { readSection, SKILL_EXTENSION_NAME } from "./config-sections.ts";
import { readFrontmatter } from "./yaml.ts";

// Skill extensions: Markdown files under
// `<config dir>/extensions/<extension-name>/<skill-name>/<before|after>/`
// that a skill reads before and after its own steps. This module only reads
// them; nothing in an extension is executed.

export const SLOTS = ["before", "after"] as const;
export type Slot = (typeof SLOTS)[number];

/** A skill directory name: the same shape as an extension name. */
const SKILL_NAME = /^[a-z][a-z0-9-]*$/;

export type ExtensionFile = {
  extension: string;
  skill: string;
  slot: Slot;
  /** `<extension>/<skill>/<slot>/<file name>`, with forward slashes on every platform. */
  file: string;
  path: string;
  frontmatter: Record<string, unknown>;
  when: string;
  body: string;
};

export type SkippedFile = { file: string; reason: string };

export type SlotRead = { files: ExtensionFile[]; skipped: SkippedFile[] };

export type Switch = { name: string; enabled: boolean; decidedBy: "project" | "defaults" | "default" };

export type Switches = { status: "ok"; defaults: Record<string, boolean>; project: Record<string, boolean> } | { status: "invalid"; errors: string[] };

export type LoadResult =
  | { status: "ok"; files: ExtensionFile[]; skipped: SkippedFile[]; disabled: string[] }
  | { status: "invalid"; errors: string[] };

export type LoadOptions = ConfigLocationOptions & {
  repoRoot: string;
  env: NodeJS.ProcessEnv;
  skill: string;
  slot: Slot;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Plain code-unit order, the same on every platform and locale. */
export function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function lstatOf(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

function entriesOf(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => !name.startsWith(".")).sort(byCodeUnit);
  } catch {
    return [];
  }
}

export function extensionsDir(configDir: string): string {
  return join(configDir, EXTENSIONS_DIR_NAME);
}

/** Names of the installed extensions: real directories with a valid name, in code-unit order. */
export function installedExtensions(configDir: string): string[] {
  const root = extensionsDir(configDir);
  return entriesOf(root).filter((name) => SKILL_EXTENSION_NAME.test(name) && lstatOf(join(root, name))?.isDirectory() === true);
}

/** Problems with the entries of `extensions/` itself: a bad name or a link instead of a directory. */
function extensionDirProblems(root: string): SkippedFile[] {
  const skipped: SkippedFile[] = [];
  for (const name of entriesOf(root)) {
    const stat = lstatOf(join(root, name));
    if (stat === undefined) continue;
    if (stat.isSymbolicLink()) skipped.push({ file: name, reason: "a symbolic link, not an installed extension directory" });
    else if (!stat.isDirectory()) continue;
    else if (!SKILL_EXTENSION_NAME.test(name)) skipped.push({ file: name, reason: `not a valid extension name (${SKILL_EXTENSION_NAME.source})` });
  }
  return skipped;
}

/** The frontmatter, `when` and body of one extension file, or why it cannot be used. */
export function parseExtensionText(text: string): { frontmatter: Record<string, unknown>; when: string; body: string } | { reason: string } {
  const parsed = readFrontmatter(text);
  if (parsed.error !== undefined) return { reason: parsed.error };
  if (!isRecord(parsed.fields)) return { reason: "the frontmatter is not a map" };
  const when = parsed.fields.when;
  if (typeof when !== "string" || when.trim() === "") return { reason: "no when in the frontmatter" };
  return { frontmatter: parsed.fields, when: when.trim(), body: parsed.body };
}

function readExtensionFile(path: string, file: string, extension: string, skill: string, slot: Slot): ExtensionFile | SkippedFile {
  const stat = lstatOf(path);
  if (stat === undefined) return { file, reason: "cannot be read" };
  if (stat.isSymbolicLink()) return { file, reason: "a symbolic link, not a regular file" };
  if (!stat.isFile()) return { file, reason: "not a regular file" };
  if (!file.endsWith(".md")) return { file, reason: "not a Markdown (.md) file" };
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    return { file, reason: `cannot be read: ${(error as Error).message}` };
  }
  const parsed = parseExtensionText(text);
  if ("reason" in parsed) return { file, reason: parsed.reason };
  return { extension, skill, slot, file, path, ...parsed };
}

/** One directory of the slot path: undefined when absent, a skip when it is a link or a file. */
function slotDirProblem(path: string, file: string): SkippedFile | "absent" | "ok" {
  const stat = lstatOf(path);
  if (stat === undefined) return "absent";
  if (stat.isSymbolicLink()) return { file, reason: "a symbolic link, not a directory" };
  if (!stat.isDirectory()) return { file, reason: "not a directory" };
  return "ok";
}

/**
 * Every extension file for one skill and slot, by extension name and then file
 * name, plus the files skipped with a reason. `only` limits the read to those
 * extension names. No `extensions` directory gives an empty result.
 */
export function readSlot(configDir: string, skill: string, slot: Slot, only?: ReadonlySet<string>): SlotRead {
  if (!SKILL_NAME.test(skill)) throw new Error(`invalid skill name: ${skill}`);
  if (!SLOTS.includes(slot)) throw new Error(`invalid slot: ${slot}`);
  const root = extensionsDir(configDir);
  const files: ExtensionFile[] = [];
  const skipped: SkippedFile[] = only === undefined ? extensionDirProblems(root) : [];
  for (const extension of installedExtensions(configDir)) {
    if (only !== undefined && !only.has(extension)) continue;
    const skillDir = join(root, extension, skill);
    const skillState = slotDirProblem(skillDir, `${extension}/${skill}`);
    if (skillState === "absent") continue;
    if (skillState !== "ok") {
      skipped.push(skillState);
      continue;
    }
    const slotDir = join(skillDir, slot);
    const slotState = slotDirProblem(slotDir, `${extension}/${skill}/${slot}`);
    if (slotState === "absent") continue;
    if (slotState !== "ok") {
      skipped.push(slotState);
      continue;
    }
    for (const name of entriesOf(slotDir)) {
      const read = readExtensionFile(join(slotDir, name), `${extension}/${skill}/${slot}/${name}`, extension, skill, slot);
      if ("when" in read) files.push(read);
      else skipped.push(read);
    }
  }
  return { files, skipped };
}

/** Whether one extension is on: the project entry, else the defaults entry, else on. */
export function switchOf(name: string, defaults: Record<string, boolean>, project: Record<string, boolean>): Switch {
  if (Object.hasOwn(project, name)) return { name, enabled: project[name], decidedBy: "project" };
  if (Object.hasOwn(defaults, name)) return { name, enabled: defaults[name], decidedBy: "defaults" };
  return { name, enabled: true, decidedBy: "default" };
}

type LayerRead = { ok: true; value: Record<string, boolean> } | { ok: false; errors: string[] };

function layerSwitches(options: Omit<LoadOptions, "skill" | "slot">, layer: "defaults" | "project"): LayerRead {
  const read = readSection("skill_extensions", { ...options, layer });
  if (read.status === "invalid") return { ok: false, errors: read.errors };
  if (read.status !== "found" || !isRecord(read.value)) return { ok: true, value: {} };
  return { ok: true, value: read.value as Record<string, boolean> };
}

/**
 * The `skill_extensions` entries of each config layer, read one layer at a time
 * so an error names its file. Either layer unreadable or invalid is an error:
 * the caller then applies nothing rather than turning a switched-off extension on.
 */
export function readSwitches(options: Omit<LoadOptions, "skill" | "slot">): Switches {
  const defaults = layerSwitches(options, "defaults");
  const project = layerSwitches(options, "project");
  if (!defaults.ok || !project.ok) {
    return { status: "invalid", errors: [...(defaults.ok ? [] : defaults.errors), ...(project.ok ? [] : project.errors)] };
  }
  return { status: "ok", defaults: defaults.value, project: project.value };
}

export function configDirOf(options: Pick<LoadOptions, "env" | "platform" | "home">): string {
  return resolveConfigDir(options.env, options.platform ?? process.platform, options.home ?? homedir());
}

/** The enabled extension files for one skill and slot in the current project. */
export function loadSkillExtensions(options: LoadOptions): LoadResult {
  const configDir = configDirOf(options);
  const installed = installedExtensions(configDir);
  if (installed.length === 0) {
    const problems = extensionDirProblems(extensionsDir(configDir));
    return { status: "ok", files: [], skipped: problems, disabled: [] };
  }
  const switches = readSwitches(options);
  if (switches.status === "invalid") return switches;
  const enabled = new Set<string>();
  const disabled: string[] = [];
  for (const name of installed) {
    if (switchOf(name, switches.defaults, switches.project).enabled) enabled.add(name);
    else disabled.push(name);
  }
  const read = readSlot(configDir, options.skill, options.slot, enabled);
  return { status: "ok", files: read.files, skipped: [...extensionDirProblems(extensionsDir(configDir)), ...read.skipped], disabled };
}

/**
 * The text a skill reads from `skill-extensions.ts load`: empty when there is
 * nothing to apply and nothing skipped, so a skill without extensions pays
 * nothing beyond the command.
 */
export function renderLoad(result: LoadResult, skill: string, slot: Slot, pluginRoot: string): string {
  const recipe = join(pluginRoot, "adapters", "skill-extensions.md");
  if (result.status === "invalid") {
    return [
      `Skill extensions not applied for ${skill} (${slot}): the config is invalid. Apply none and tell the user, as ${recipe} says:`,
      ...result.errors.map((error) => `- ${error}`),
      "",
    ].join("\n");
  }
  if (result.files.length === 0 && result.skipped.length === 0) return "";
  const lines = [`Skill extensions for ${skill} (${slot}): follow ${recipe}.`];
  for (const file of result.files) {
    lines.push("", `### ${file.file}`, `when: ${file.when}`, "", file.body.trimEnd());
  }
  if (result.skipped.length > 0) lines.push("");
  for (const skipped of result.skipped) lines.push(`Skipped: ${skipped.file}: ${skipped.reason}`);
  return `${lines.join("\n")}\n`;
}
