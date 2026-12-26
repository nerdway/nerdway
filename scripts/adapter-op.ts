import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { AXES, parseAdapter, resolveOperation, type Axis } from "./lib/adapter-op.ts";
import { sectionBody } from "./types/workflow-graph.ts";

const USAGE = `usage: node scripts/adapter-op.ts [--no-cli] <axis> <adapter> <operation-id>
       node scripts/adapter-op.ts <axis> <adapter> --section "<heading>"

Prints what a skill needs to run one adapter operation: the Operations row, the recipes
below the table it points to, the sections it names, and the section the axis shares
(## CLI of a tracker or VCS adapter, ## Paths of a vault adapter).
It never runs the operation.
  <axis>      ${AXES.join(", ")}
  <adapter>   the adapter file name without .md, e.g. github, linear, gitlab, jira, ado
  --no-cli    leave out that shared section, when it was already printed in this session
  --section   print one section of the adapter, e.g. "Children on close" or "Magic words"
Exit 1: unknown axis, adapter or operation, an operation the adapter does not support (—),
or a row pointing to a recipe the adapter does not define.`;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
const withCli = !argv.includes("--no-cli");
const sectionAt = argv.indexOf("--section");
const section = sectionAt === -1 ? undefined : argv[sectionAt + 1];
const positional = argv.filter((arg, index) => arg !== "--no-cli" && (sectionAt === -1 || (index !== sectionAt && index !== sectionAt + 1)));
if (sectionAt !== -1 && (section === undefined || positional.length !== 2)) {
  console.error(`error: --section needs <axis> <adapter> and a heading\n\n${USAGE}`);
  process.exit(2);
}
if (sectionAt === -1 && positional.length !== 3) {
  console.error(`error: expected <axis> <adapter> <operation-id>\n\n${USAGE}`);
  process.exit(2);
}
const [axis, name, op] = positional;
if (!(AXES as readonly string[]).includes(axis)) {
  console.error(`error: unknown axis ${axis}; one of ${AXES.join(", ")}`);
  process.exit(1);
}
const path = join(root, "adapters", axis as Axis, `${name}.md`);
if (!/^[a-z0-9-]+$/.test(name) || !existsSync(path)) {
  console.error(`error: unknown adapter ${axis}/${name}`);
  process.exit(1);
}
const source = readFileSync(path, "utf8");
if (section !== undefined) {
  const body = sectionBody(source, section);
  if (body === undefined) {
    console.error(`error: adapters/${axis}/${name}.md has no ## ${section} section`);
    process.exit(1);
  }
  process.stdout.write(`<!-- adapters/${axis}/${name}.md · ## ${section} -->\n## ${section}\n${body.trimEnd()}\n`);
  process.exit(0);
}
const adapter = parseAdapter(source);
if (adapter === undefined) {
  console.error(`error: adapters/${axis}/${name}.md has no ## Operations section`);
  process.exit(1);
}
const result = resolveOperation(adapter, op, { withCli, axis: axis as Axis });
if (!result.ok) {
  console.error(`error: adapters/${axis}/${name}.md: ${result.error}`);
  process.exit(1);
}
process.stdout.write(`<!-- adapters/${axis}/${name}.md · ${op} -->\n${result.text}`);
