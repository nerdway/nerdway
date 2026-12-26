import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { AXES, type Axis } from "./lib/adapter-op.ts";
import { axesOf, platformProblem, renderOperation, renderSection, resolveTarget, TIERS, type Role, type Target, type TargetRequest, type Tier } from "./lib/adapter-target.ts";
import { isIdentifier } from "./lib/adapter-values.ts";
import { originHost } from "./lib/config-location.ts";
import { detectHost, HOST_IDS, type HostId } from "./lib/host-detect.ts";
import { resolveVault } from "./lib/nerdway-config.ts";
import { readPlatformFile, trackerAdapterSources } from "./lib/platform-read.ts";
import { repoRootOf } from "./lib/repo-root.ts";
import { trackerRoles } from "./lib/tracker-roles.ts";

const USAGE = `usage: node scripts/adapter-op.ts [<axis>] <operation-id> [options]
       node scripts/adapter-op.ts <axis> --section "<heading>" [options]
       node scripts/adapter-op.ts <axis> <adapter> <operation-id> | <axis> <adapter> --section "<heading>"

Prints what a skill needs to run one adapter operation: the Operations row, the recipes
below the table it points to, the sections it names, and the section the axis shares
(## CLI of a tracker or VCS adapter, ## Paths of a vault adapter).
It never runs the operation.
Without <adapter> the project's config picks the adapter, its values are filled in, and
only the configured status strategy is printed. With <adapter> no config is read.
  <axis>         ${AXES.join(", ")}; needed for auth.check, which two axes have
  --section      print one section, e.g. "Children on close" or "Magic words"
  --no-cli       leave out the shared section, when it was already printed in this session
  --role         human (default) or agent: which tracker in dual tracker mode
  --issue-repo   <owner/repo> that holds the issue, when it is not the configured one
  --host         ${HOST_IDS.join(", ")}; default: from the environment
  --tier         ${TIERS.join(" or ")}; default: file when the wiki directory exists
  --repo         the project directory; default: the current one
Exit 1: unknown axis, adapter, operation or section, an operation the adapter does not
support (—), tracker: none, or the wiki is off. 2: wrong arguments. 3: no platform
configured. 4: invalid config. 5: a leftover ## Platform section needs a decision.`;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OPTIONS = {
  help: { type: "boolean", short: "h" },
  section: { type: "string" },
  "no-cli": { type: "boolean" },
  role: { type: "string" },
  "issue-repo": { type: "string" },
  host: { type: "string" },
  tier: { type: "string" },
  repo: { type: "string" },
} as const;

function fail(code: number, message: string): never {
  console.error(`error: ${message}`);
  process.exit(code);
}

function usage(message: string): never {
  fail(2, `${message}\n\n${USAGE}`);
}

function parse() {
  try {
    return parseArgs({ options: OPTIONS, allowPositionals: true });
  } catch (error) {
    return usage((error as Error).message);
  }
}

function oneOf<T extends string>(option: string, value: string | undefined, allowed: readonly T[]): T | undefined {
  if (value === undefined || (allowed as readonly string[]).includes(value)) return value as T | undefined;
  return usage(`--${option} ${value} is not one of ${allowed.join(", ")}`);
}

const { values, positionals } = parse();
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
const section = values.section;
const explicit = positionals.length === (section === undefined ? 3 : 2);
if (!explicit && positionals.length !== 1 && !(section === undefined && positionals.length === 2)) usage("expected an operation ID, or an axis with --section");

const role = oneOf<Role>("role", values.role, ["human", "agent"]);
const tier = oneOf<Tier>("tier", values.tier, TIERS);
const host = oneOf<HostId>("host", values.host, HOST_IDS);
const issueRepo = values["issue-repo"];
const op = section === undefined ? positionals[positionals.length - 1] : undefined;

function axisOfCall(): Axis {
  if (positionals.length > 1 || op === undefined) {
    const axis = positionals[0];
    return (AXES as readonly string[]).includes(axis) ? (axis as Axis) : fail(1, `unknown axis ${axis}; one of ${AXES.join(", ")}`);
  }
  const axes = axesOf(root, op);
  if (axes.length > 1) fail(2, `${op} is an operation of ${axes.length} axes; name one: ${axes.map((axis) => `\`adapter-op.ts ${axis} ${op}\``).join(" or ")}`);
  return axes[0] ?? fail(1, `unknown operation ${op}`);
}

const axis = axisOfCall();
const optionAxis: [string, unknown, Axis][] = [["role", role, "trackers"], ["issue-repo", issueRepo, "trackers"], ["host", host, "hosts"], ["tier", tier, "vault"]];
for (const [option, value, owner] of optionAxis) {
  if (value === undefined) continue;
  if (explicit) usage(`--${option} picks from the config; leave out the adapter name`);
  if (axis !== owner) usage(`--${option} is for ${owner} operations, not ${axis}`);
}

function requestOf(repoRoot: string): TargetRequest {
  if (axis === "hosts") return { axis, host: host ?? detectHost({ env: process.env }) };
  if (axis === "vault") {
    const vault = resolveVault(repoRoot, process.env);
    return vault.status === "invalid" ? fail(4, `the wiki config is invalid\n${vault.errors.map((error) => `  - ${error}`).join("\n")}`) : { axis, vault, tier };
  }
  const read = readPlatformFile(root, repoRoot);
  for (const notice of read.notices ?? []) console.error(`notice: ${notice}`);
  if (read.status !== "found") {
    const problem = platformProblem(read, root);
    return fail(problem.exit, [`${problem.summary}: ${problem.next}`, ...problem.errors.map((error) => `  - ${error}`)].join("\n"));
  }
  if (axis === "vcs") return { axis, config: read.value };
  const adapter = trackerRoles(read.value)[role ?? "human"];
  if (issueRepo !== undefined) {
    if (adapter !== "github" && adapter !== "gitlab") usage(`--issue-repo is for GitHub and GitLab, not ${adapter}`);
    if (!isIdentifier(issueRepo) || !issueRepo.includes("/")) usage("--issue-repo must be <owner>/<repo>");
  }
  return { axis, config: read.value, sources: trackerAdapterSources(root), role, issueRepo, originHost: adapter === "gitlab" ? originHost(repoRoot) : undefined };
}

function targetOfCall(): Target {
  if (explicit) return { axis, adapter: positionals[1], values: { values: new Map(), problems: new Map() } };
  const result = resolveTarget(requestOf(repoRootOf(resolve(values.repo ?? process.cwd()))));
  return result.ok ? result.target : fail(1, result.error);
}

const target = targetOfCall();
const where = `adapters/${axis}/${target.adapter}.md`;
if (!/^[a-z0-9-]+$/.test(target.adapter) || !existsSync(join(root, where))) fail(1, `unknown adapter ${axis}/${target.adapter}`);
const source = readFileSync(join(root, where), "utf8");
if (section !== undefined) {
  const text = renderSection(source, target, section) ?? fail(1, `${where} has no ## ${section} section`);
  process.stdout.write(`<!-- ${where} · ## ${section} -->\n${text}`);
} else {
  const result = renderOperation(source, target, op as string, { withCli: values["no-cli"] !== true });
  if (!result.ok) fail(1, `${where}: ${result.error}`);
  process.stdout.write(`<!-- ${where} · ${op} -->\n${result.text}`);
}
