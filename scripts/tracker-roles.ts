import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { checkHumanVoice } from "./lib/human-voice.ts";
import { readPlatformFile } from "./lib/platform-read.ts";
import { humanPart, trackerRoles } from "./lib/tracker-roles.ts";

const USAGE = `usage: node scripts/tracker-roles.ts roles [<repo>]
       node scripts/tracker-roles.ts guard [--part whole|human] [--agent-ref <text>]... [<file>|-]

roles  prints {"mode","human","agent"} for the repo's platform config: mode "dual"
       when agent_tracker names a second tracker, else "single" with agent = human.
       Exit 3 no platform config, 4 invalid config.
guard  checks text nerdway is about to post to the human tracker (its own writes
       only, never text written by people). --part human checks only the part
       before the collapsed <details> block (single-tracker mode); --agent-ref is
       the agent issue key, URL or tracker host that must not appear (repeatable).
       Exit 0 clean, 1 blocked with one reason per line, 2 bad arguments.`;

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const [command, ...rest] = process.argv.slice(2);

function fail(message: string): never {
  console.error(`error: ${message}\n\n${USAGE}`);
  process.exit(2);
}

if (command === "roles") {
  const read = readPlatformFile(pluginRoot, resolve(rest[0] ?? process.cwd()));
  if (read.status !== "found") {
    for (const error of read.errors) console.error(`  - ${error}`);
    process.exit(read.status === "absent" ? 3 : 4);
  }
  console.log(JSON.stringify(trackerRoles(read.value)));
} else if (command === "guard") {
  const agentRefs: string[] = [];
  let part = "whole";
  let source: string | undefined;
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--agent-ref") agentRefs.push(rest[++i] ?? fail("--agent-ref needs a value"));
    else if (arg === "--part") part = rest[++i] ?? fail("--part needs a value");
    else if (source === undefined && (arg === "-" || !arg.startsWith("-"))) source = arg;
    else fail(`unknown argument ${arg}`);
  }
  if (part !== "whole" && part !== "human") fail("--part must be whole or human");
  const text = readFileSync(source === undefined || source === "-" ? 0 : source, "utf8");
  const findings = checkHumanVoice(part === "human" ? humanPart(text) : text, { agentRefs });
  if (findings.length > 0) {
    console.error("blocked: rewrite this as a short, plain reply a support engineer would post");
    for (const item of findings) console.error(`  - ${item.line > 0 ? `line ${item.line}: ` : ""}${item.reason}`);
    process.exit(1);
  }
  console.log("ok");
} else if (command === "--help" || command === "-h") {
  console.log(USAGE);
} else {
  fail(command === undefined ? "a command is required" : `unknown command ${command}`);
}
