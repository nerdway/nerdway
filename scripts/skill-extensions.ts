import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { projectConfigLabel, projectConfigLocation } from "./lib/config-location.ts";
import {
  confirmInstall,
  confirmUpdate,
  installedCommit,
  prepareInstall,
  prepareUpdate,
  removeExtension,
  type ExtensionSummary,
  type FileChange,
  type SummaryFile,
} from "./lib/skill-extension-repo.ts";
import { configDirOf, extensionsDir, installedExtensions, loadSkillExtensions, readSwitches, renderLoad, SLOTS, switchOf, type Slot } from "./lib/skill-extensions.ts";
import { skillNames } from "./lib/setup-checks.ts";

// Skill extensions: Markdown steps a skill applies before or after its own.
//
//   node scripts/skill-extensions.ts load <skill> before|after [<repo>]
//   node scripts/skill-extensions.ts list [<repo>]
//   node scripts/skill-extensions.ts install <git-url> [--name <name>] [--confirm <commit>]
//   node scripts/skill-extensions.ts update <name> [--confirm <commit>]
//   node scripts/skill-extensions.ts remove <name> [<repo>]
//
// `load` is what every skill runs; it prints nothing when there is nothing to
// apply. `install` and `update` without `--confirm` only print what the
// extension carries and the command that applies exactly that commit.

const EXIT_USAGE = 2;
const EXIT_REFUSED = 4;
const VALUED = new Set(["--name", "--confirm"]);
const SKILL_NAME = /^[a-z][a-z0-9-]*$/;

const USAGE =
  "usage: skill-extensions.ts load <skill> before|after [<repo>] | list [<repo>] | install <git-url> [--name <name>] [--confirm <commit>] | update <name> [--confirm <commit>] | remove <name> [<repo>]";

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const self = join(pluginRoot, "scripts", "skill-extensions.ts");

function usage(): never {
  console.error(USAGE);
  process.exit(EXIT_USAGE);
}

function refuse(errors: string[]): never {
  console.error("skill-extensions: refused:");
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(EXIT_REFUSED);
}

function argument(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

/** The repository root of `dir` when it is in a git checkout, else `dir` itself. */
function repoRootOf(dir: string): string {
  try {
    const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return top === "" ? dir : resolve(top);
  } catch {
    return dir;
  }
}

function quoted(text: string): string {
  return /^[\w@%+=:,./~-]+$/.test(text) ? text : `"${text.replace(/(["\\$`])/g, "\\$1")}"`;
}

function command(...parts: string[]): string {
  return ["node", quoted(self), ...parts.map(quoted)].join(" ");
}

function fileLine(file: Pick<SummaryFile, "file" | "when" | "reason">): string {
  const [skill, slot, ...rest] = file.file.split("/");
  const where = `${skill} ${slot} ${rest.join("/")}`;
  return file.reason !== undefined ? `${where}, skipped: ${file.reason}` : `${where}, when: ${file.when}`;
}

function summaryNotes(summary: ExtensionSummary): string[] {
  const lines: string[] = [];
  if (summary.unknownSkills.length > 0) lines.push(`Directories that match no skill: ${summary.unknownSkills.join(", ")}`);
  if (summary.ignored.length > 0) lines.push(`Ignored (not a skill's before/ or after/): ${summary.ignored.join(", ")}`);
  return lines;
}

const WARNING = "An extension may change how these skills work, including skipping their steps or gates. Nothing is installed or changed yet.";

const args = process.argv.slice(2);
const verb = args[0];
const positional = args.slice(1).filter((arg, index, rest) => !VALUED.has(arg) && !VALUED.has(rest[index - 1] ?? ""));
const env = process.env;
const configDir = configDirOf({ env });

if (verb === "load") {
  const [skill, slot, repoArg] = positional;
  if (skill === undefined || !SKILL_NAME.test(skill) || !(SLOTS as readonly string[]).includes(slot ?? "")) usage();
  const repoRoot = repoRootOf(resolve(repoArg ?? process.cwd()));
  let text: string;
  try {
    text = renderLoad(loadSkillExtensions({ repoRoot, env, skill, slot: slot as Slot }), skill, slot as Slot, pluginRoot);
  } catch (error) {
    text = renderLoad({ status: "invalid", errors: [(error as Error).message] }, skill, slot as Slot, pluginRoot);
  }
  process.stdout.write(text);
} else if (verb === "list") {
  const repoRoot = repoRootOf(resolve(positional[0] ?? process.cwd()));
  const installed = installedExtensions(configDir);
  if (installed.length === 0) {
    console.log(`No skill extensions installed in ${extensionsDir(configDir)}.`);
  } else {
    const switches = readSwitches({ repoRoot, env });
    if (switches.status === "invalid") refuse(switches.errors);
    const projectLabel = projectConfigLabel(projectConfigLocation(repoRoot, env));
    for (const name of installed) {
      const state = switchOf(name, switches.defaults, switches.project);
      const layer = state.decidedBy === "project" ? projectLabel : state.decidedBy === "defaults" ? "config.yml" : "no config entry";
      const commit = installedCommit(configDir, name);
      console.log(`${name}: ${state.enabled ? "on" : "off"} (${layer})${commit === undefined ? "" : ` at ${commit.slice(0, 12)}`}`);
    }
  }
} else if (verb === "install" && positional[0] !== undefined) {
  const url = positional[0];
  const name = argument(args, "--name");
  const confirm = argument(args, "--confirm");
  const skills = skillNames(pluginRoot);
  if (confirm !== undefined) {
    const done = confirmInstall({ configDir, url, name, commit: confirm, skills });
    if (done.status === "refused") refuse(done.errors);
    console.log(`Installed ${done.name} at ${done.commit} in ${done.path}. It is on in every project until skill_extensions switches it off.`);
  } else {
    const prepared = prepareInstall({ configDir, url, name, skills });
    if (prepared.status === "refused") refuse(prepared.errors);
    console.log(`Extension ${prepared.name} from ${url} at commit ${prepared.commit}`);
    console.log(prepared.summary.files.length === 0 ? "It carries no skill steps." : "It touches:");
    for (const file of prepared.summary.files) console.log(`- ${fileLine(file)}`);
    for (const line of summaryNotes(prepared.summary)) console.log(line);
    console.log(WARNING);
    console.log("To install exactly this commit, run:");
    console.log(command("install", url, ...(name === undefined ? [] : ["--name", name]), "--confirm", prepared.commit));
  }
} else if (verb === "update" && positional[0] !== undefined) {
  const name = positional[0];
  const confirm = argument(args, "--confirm");
  const skills = skillNames(pluginRoot);
  if (confirm !== undefined) {
    const done = confirmUpdate({ configDir, name, commit: confirm, skills });
    if (done.status === "refused") refuse(done.errors);
    console.log(`Updated ${done.name} to ${done.commit}.`);
  } else {
    const prepared = prepareUpdate({ configDir, name, skills });
    if (prepared.status === "refused") refuse(prepared.errors);
    if (prepared.status === "up-to-date") {
      console.log(`${prepared.name} is up to date at ${prepared.commit}.`);
    } else {
      console.log(`Extension ${prepared.name}: ${prepared.from} -> ${prepared.commit}`);
      const describe = (change: FileChange) => `- ${change.change} ${change.file}, ${change.reason !== undefined ? `skipped: ${change.reason}` : `when: ${change.when}`}`;
      console.log(prepared.changes.length === 0 ? "No skill step changed." : "Changes:");
      for (const change of prepared.changes) console.log(describe(change));
      for (const line of summaryNotes(prepared.summary)) console.log(line);
      console.log(WARNING);
      console.log("To update to exactly this commit, run:");
      console.log(command("update", prepared.name, "--confirm", prepared.commit));
    }
  }
} else if (verb === "remove" && positional[0] !== undefined) {
  const done = removeExtension({ configDir, name: positional[0] });
  if (done.status === "refused") refuse(done.errors);
  console.log(`Removed ${done.name} (${done.path}).`);
  const repoRoot = repoRootOf(resolve(positional[1] ?? process.cwd()));
  const switches = readSwitches({ repoRoot, env });
  if (switches.status === "ok") {
    if (Object.hasOwn(switches.defaults, done.name)) console.log(`config.yml still has skill_extensions.${done.name}; delete the entry if you no longer need it.`);
    if (Object.hasOwn(switches.project, done.name)) {
      console.log(`${projectConfigLabel(projectConfigLocation(repoRoot, env))} still has skill_extensions.${done.name}; delete the entry if you no longer need it.`);
    }
  }
} else {
  usage();
}
