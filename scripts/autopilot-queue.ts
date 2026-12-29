import { readFileSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  nextAction,
  openRun,
  parseReport,
  parseRequest,
  PHASES,
  queueFile,
  readQueue,
  recordFiled,
  recordReport,
  reopen,
  reportFromPhase,
  summary,
  writeQueue,
  type IssueFact,
  type Parsed,
  type PhaseReading,
  type QueueItem,
  type QueueState,
} from "./lib/autopilot-queue.ts";
import { repoRootOf } from "./lib/repo-root.ts";

const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const EXIT_NO_RUN = 3;

const USAGE = `usage: node scripts/autopilot-queue.ts start < request.json
       node scripts/autopilot-queue.ts next ['<ID>' <phase>]
       node scripts/autopilot-queue.ts record '<ID>' < report.json
       node scripts/autopilot-queue.ts record '<ID>' --phase <phase>
       node scripts/autopilot-queue.ts filed <key> '<ID>' --trusted
       node scripts/autopilot-queue.ts reopen '<ID>'... [--named '<ID>']...
       node scripts/autopilot-queue.ts status

Keeps the queue of one autopilot run in <config dir>/projects/<slug>/autopilot.json. Every
command but status prints the next action: file-bugs, read-phase, dispatch, finished or stop.
start   {"scope":"all"|"named","visibility":"public"|"private"|"unknown",
        "issues":[{"id","phase","named"?,"trusted"?,"blockedBy"?}]}, in the order of the
        tracker. trusted: the author, and the last editor where the tracker shows one, are
        confirmed to have write access to the project; an issue neither named nor trusted
        is skipped with that reason. Scope all goes on with an unfinished run; a new run
        renames the file of the one before it and takes over the bugs that one could not
        file, the questions nobody has answered, the answered issues it did not run and, when it
        was interrupted, the merged issues with decisions and the security bugs kept private.
next    with an ID and its phase answers a read-phase action.
record  takes the report of the issue runner, or the phase when there is no valid report.
filed   names the issue that holds the bug <key>; --trusted: this run filed it, or it is
        trusted as in start. Without it only a named or trusted issue of the queue is
        accepted.
reopen  puts parked, failed, skipped or blocked issues back in the queue because the user
        answered or named them in the session; a run that had ended goes on. One that
        stopped on a broken default branch keeps the issues and prints stop again, until
        the reply names the issue that repairs it; the reason says which. --named: the
        reply gave this ID alone. Only that runs an issue whose author or last editor is
        not confirmed; an answer to its old question does not.
status  prints every issue, with the decisions taken in it or its open question, and every
        reported bug of the run.
--repo <dir>  the project directory; default: the current one.
Quote every ID: an unquoted #12 is a comment to the shell.
Exit 0 done, 1 refused input or queue file, 2 wrong arguments, 3 no run.`;

function stop(code: number, message: string): never {
  console.error(`error: ${message}${code === EXIT_USAGE ? `\n\n${USAGE}` : ""}`);
  process.exit(code);
}

function parse() {
  try {
    return parseArgs({ options: { help: { type: "boolean", short: "h" }, named: { type: "string", multiple: true }, phase: { type: "string" }, trusted: { type: "boolean" }, repo: { type: "string" } }, allowPositionals: true });
  } catch (error) {
    return stop(EXIT_USAGE, (error as Error).message);
  }
}

function phaseOf(text: string): IssueFact["phase"] {
  if (text === "unknown" || (PHASES as readonly string[]).includes(text)) return text as IssueFact["phase"];
  return stop(EXIT_USAGE, `${text} is not a phase: ${[...PHASES, "unknown"].join(", ")}`);
}

function readInput<T>(parseInput: (raw: unknown) => Parsed<T>): T {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(0, "utf8"));
  } catch (error) {
    return stop(EXIT_REFUSED, `the input is not valid JSON: ${(error as Error).message}`);
  }
  const parsed = parseInput(raw);
  return "errors" in parsed ? stop(EXIT_REFUSED, parsed.errors.join("\n")) : parsed.value;
}

function existingRun(path: string): QueueState | undefined {
  const read = readQueue(path);
  if (read.status === "invalid") stop(EXIT_REFUSED, `${path} is no valid queue; repair it or move it away:\n${read.errors.join("\n")}`);
  return read.status === "found" ? read.state : undefined;
}

function start(path: string): void {
  const existing = existingRun(path);
  const { state, resumed } = openRun(existing, { ...readInput(parseRequest), startedAt: new Date().toISOString() });
  if (existing !== undefined && !resumed) renameSync(path, join(dirname(path), `autopilot-${existing.startedAt.replace(/[^0-9TZ]/g, "-")}.json`));
  const idsOf = (items: QueueItem[]) => items.map((item) => item.id);
  const withStatus = (wanted: QueueItem["status"]) => state.items.filter(({ status }) => status === wanted);
  const queue = state.items.filter(({ status }) => status === "waiting" || status === "running");
  save(path, state, { run: resumed ? "resumed" : "new", queue: idsOf(queue), parked: idsOf(withStatus("parked")), skipped: idsOf(withStatus("skipped")) });
}

function save(path: string, changed: QueueState, extra: Record<string, unknown> = {}, reading?: PhaseReading): void {
  const { state, action } = nextAction(changed, reading);
  writeQueue(path, state);
  console.log(JSON.stringify({ ...extra, ...action }));
}

function main(): void {
  const { values, positionals } = parse();
  if (values.help) return console.log(USAGE);
  const [command, first, second] = positionals;
  const isReopen = command === "reopen" && (positionals.length > 1 || values.named !== undefined);
  const form = `${command}/${positionals.length - 1}`;
  if (!isReopen && !["start/0", "next/0", "next/2", "record/1", "filed/2", "status/0"].includes(form)) stop(EXIT_USAGE, "expected one of the forms below");
  if (values.phase !== undefined && command !== "record") stop(EXIT_USAGE, "--phase belongs to record");
  if (values.named !== undefined && command !== "reopen") stop(EXIT_USAGE, "--named belongs to reopen");
  if (values.trusted !== undefined && command !== "filed") stop(EXIT_USAGE, "--trusted belongs to filed");

  const path = queueFile(repoRootOf(resolve(values.repo ?? process.cwd())), process.env);
  if (command === "start") return start(path);
  const reading = form === "next/2" ? { id: first, phase: phaseOf(second) } : undefined;
  const state = existingRun(path) ?? stop(EXIT_NO_RUN, "no autopilot run for this project");
  if (command === "status") return console.log(JSON.stringify(summary(state), null, 2));
  if (command === "next") return save(path, state, {}, reading);
  if (isReopen) return save(path, reopen(state, positionals.slice(1), values.named));
  if (command === "filed") return save(path, recordFiled(state, first, second, values.trusted));
  const report = values.phase === undefined ? readInput(parseReport) : reportFromPhase(phaseOf(values.phase));
  save(path, recordReport(state, first, report));
}

try {
  main();
} catch (error) {
  stop(EXIT_REFUSED, (error as Error).message);
}
