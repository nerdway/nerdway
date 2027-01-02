import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { resolveVault } from "./lib/nerdway-config.ts";
import { readPlatformFile, trackerAdapterSources } from "./lib/platform-read.ts";
import { repoRootOf } from "./lib/repo-root.ts";
import { skillNames } from "./lib/setup-checks.ts";
import { loadSkillExtensions, renderLoad, SLOTS, type LoadResult, type Slot } from "./lib/skill-extensions.ts";
import { renderStart, startHost } from "./lib/skill-start.ts";

const USAGE = `usage: node scripts/skill-start.ts <skill> [--ask-tool <name>] [--repo <dir>]

Prints what a skill needs before its first step: the platform config, the tracker roles,
the merge method, the agent host, the vault tier, and the skill extensions of <skill>
that are switched on.
  --ask-tool  the first of SendToUser, clarify, AskUserQuestion, AskQuestion among the
              agent's tools; it tells the host apart where the environment does not
  --repo      the project directory; default: the current one
Exit 0 even without a platform; 2: wrong arguments.`;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OPTIONS = { help: { type: "boolean", short: "h" }, "ask-tool": { type: "string" }, repo: { type: "string" } } as const;

function usage(message: string): never {
  console.error(`error: ${message}\n\n${USAGE}`);
  process.exit(2);
}

function parse() {
  try {
    return parseArgs({ options: OPTIONS, allowPositionals: true });
  } catch (error) {
    return usage((error as Error).message);
  }
}

const { values, positionals } = parse();
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
const [skill] = positionals;
if (positionals.length !== 1 || !skillNames(root).has(skill)) usage("expected the name of one nerdway skill");

const repoRoot = repoRootOf(resolve(values.repo ?? process.cwd()));
const env = process.env;

function extensionsOf(slot: Slot): string {
  let loaded: LoadResult;
  try {
    loaded = loadSkillExtensions({ repoRoot, env, skill, slot });
  } catch (error) {
    loaded = { status: "invalid", errors: [(error as Error).message] };
  }
  return renderLoad(loaded, skill, slot, root);
}

const host = startHost(env, values["ask-tool"]);
const platform = readPlatformFile(root, repoRoot, env);
for (const notice of platform.notices ?? []) console.error(`notice: ${notice}`);
process.stdout.write(
  renderStart({
    pluginRoot: root,
    platform,
    trackerAdapters: trackerAdapterSources(root),
    host,
    vault: resolveVault(repoRoot, env, { host: host.id }),
    extensions: SLOTS.map(extensionsOf),
  }),
);
