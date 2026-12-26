import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { agentSessionVariable } from "./lib/agent-session.ts";
import { toNativeCases } from "./lib/eval-cases.ts";
import { claudeArgs, parseRunArgs, passthroughValue, runShape, type RunArgs } from "./lib/eval-run.ts";
import { caseNames, changedSkills, estimateRun, estimateText, selectCases } from "./lib/eval-select.ts";
import { AGGREGATE_FILE, BASELINE_FILE, compareToBaseline, parseAggregate, recordRun, summarise, withoutVerdict, type Baseline } from "./lib/eval-usage.ts";
import { checkBaselineFile, findEvalsFiles, readEvalsFile, type SkillEvalsFile } from "./types/evals.ts";

const USAGE = `usage: node scripts/run-evals.ts [--skill <name>]... [--case <pattern>]... [--all] [--dry-run] [--keep-cases]
       [--record-baseline | --compare-baseline [--results <dir>]] [claude plugin eval options]

Converts skills/*/evals/evals.json into claude plugin eval cases under eval-cases/<stamp>/,
runs them against this plugin and writes the results to results/<stamp>/. Without --skill, --case
or --all it takes the skills whose files differ from main, uncommitted changes included.
A run costs money and is started by a person: in an agent session only --dry-run and --results work.
  --skill <name>   run only this skill (repeatable, or comma-separated)
  --case <pattern> run only the cases with this name, such as 'issue-close--merge-*' (repeatable)
  --all            run every case of every skill
  --dry-run        write the cases, print the estimated cost and the command, run nothing
  --keep-cases     keep eval-cases/<stamp>/ after the run
  --record-baseline   after the run, write its medians per case and arm to evals-baseline.json,
                      keeping every record the run did not cover (a partial run is refused)
  --compare-baseline  after the run, print the change of each case it covered against evals-baseline.json
  --results <dir>     record or compare an existing results directory instead of running
Every other option goes to claude plugin eval (--runs, 1 by default, --ablation, none by default,
--max-cost-usd, --no-publish, --model, --judge-model, --json, --output-dir, ...). Granting Bash or MCP
tools, --mocks off, --allow-real-servers, --scaffold and --eval-dir are refused.`;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = parseRunArgs(process.argv.slice(2));

if ("error" in args) {
  console.error(`error: ${args.error}\n\n${USAGE}`);
  process.exit(2);
}
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}

/** Records or compares the run in resultsDir; returns false when it could not. */
function useResults(resultsDir: string, record: boolean, model: string): boolean {
  const aggregatePath = join(resultsDir, AGGREGATE_FILE);
  if (!existsSync(aggregatePath)) {
    console.error(`error: no ${relative(root, aggregatePath)}; --json or --output-dir may have moved it, pass --results <dir>`);
    return false;
  }
  const parsed = parseAggregate(JSON.parse(readFileSync(aggregatePath, "utf8")));
  if (!parsed.ok) {
    console.error(`error: cannot read ${relative(root, aggregatePath)}:\n  - ${parsed.errors.join("\n  - ")}`);
    return false;
  }
  const shape = checkBaselineFile(root);
  if (shape !== undefined && shape.length > 0) {
    console.error(`error: ${BASELINE_FILE} is malformed:\n  - ${shape.join("\n  - ")}`);
    return false;
  }
  const baselinePath = join(root, BASELINE_FILE);
  const existing = shape === undefined ? undefined : (JSON.parse(readFileSync(baselinePath, "utf8")) as Baseline);
  const current = summarise(parsed.value);
  const pluginVersion = parsed.value.pluginVersion ?? (JSON.parse(readFileSync(join(root, ".claude-plugin", "plugin.json"), "utf8")) as { version: string }).version;
  const noVerdict = withoutVerdict(parsed.value).map((name) => `  ${name}: ran without a verdict (an error or skipped judges)`);
  if (record) {
    const baseline = recordRun(existing, parsed.value, { pluginVersion, model, recordedAt: new Date().toISOString().slice(0, 10) });
    if (!baseline.ok) {
      console.error(`error: baseline not recorded: ${baseline.errors.join("; ")}`);
      return false;
    }
    writeFileSync(baselinePath, `${JSON.stringify(baseline.value, null, 2)}\n`);
    console.log(`baseline: ${Object.keys(current).length} case(s) of this run written to ${BASELINE_FILE}, which now holds ${Object.keys(baseline.value.cases).length}`);
    for (const line of noVerdict) console.log(line);
    return true;
  }
  if (existing === undefined) {
    console.error(`error: no ${BASELINE_FILE} to compare with; record one first with --record-baseline`);
    return false;
  }
  console.log(`compared with ${BASELINE_FILE}:`);
  if (parsed.value.partial) console.log(`note: this run is partial (${parsed.value.partialReason ?? "no reason given"})`);
  for (const line of compareToBaseline(existing, current, pluginVersion)) console.log(`  ${line}`);
  for (const line of noVerdict) console.log(line);
  return true;
}

const model = passthroughValue(args.passthrough, "--model") ?? "default";
if (args.results !== undefined) {
  process.exit(useResults(resolve(args.results), args.recordBaseline, model) ? 0 : 1);
}

const available = new Map(findEvalsFiles(root).map((path) => [basename(dirname(dirname(path))), path]));
const unknown = args.skills.filter((skill) => !available.has(skill));
if (unknown.length > 0) {
  console.error(`error: no skills/<name>/evals/evals.json for ${unknown.join(", ")}`);
  process.exit(2);
}

function skillsToRun({ skills, cases, all }: RunArgs): string[] {
  if (skills.length > 0) return [...new Set(skills)];
  if (all || cases.length > 0) return [...available.keys()];
  const changed = changedSkills(root);
  if (!changed.ok) {
    console.error(`error: ${changed.error}`);
    process.exit(2);
  }
  return changed.value.filter((skill) => available.has(skill));
}

const selected = skillsToRun(args);
if (selected.length === 0) {
  console.log("no skill with evals differs from main; nothing to run (choose with --skill, --case or --all)");
  process.exit(0);
}
const files: SkillEvalsFile[] = [];
let invalid = false;
for (const skill of selected) {
  const path = available.get(skill) as string;
  const { file, errors } = readEvalsFile(path);
  if (file === undefined) {
    invalid = true;
    console.error(`${relative(root, path)} validation failed:`);
    for (const error of errors) console.error(`  - ${error}`);
    continue;
  }
  files.push(file);
}
const baselineErrors = checkBaselineFile(root) ?? [];
if (baselineErrors.length > 0) {
  invalid = true;
  console.error(`${BASELINE_FILE} validation failed:\n  - ${baselineErrors.join("\n  - ")}`);
}
if (invalid) process.exit(1);

const chosen = selectCases(files, args.cases);
if (chosen.unmatched.length > 0) {
  console.error(`error: no case matches ${chosen.unmatched.join(", ")}`);
  process.exit(2);
}

const baselinePath = join(root, BASELINE_FILE);
const recorded = existsSync(baselinePath) ? (JSON.parse(readFileSync(baselinePath, "utf8")) as Baseline).cases : {};
console.log(estimateText(estimateRun(caseNames(chosen.files), runShape(args.passthrough), recorded)));

const agentVariable = agentSessionVariable(process.env);
if (agentVariable !== undefined && !args.dryRun) {
  const typed = process.argv.slice(2).map((arg) => (/^[\w./:=,@-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`));
  console.error(`error: this is an agent session (${agentVariable} is set), and an agent never starts a paid run. A person can start it in their own terminal, at the estimated cost above:\n\n  ${["node scripts/run-evals.ts", ...typed].join(" ")}`);
  process.exit(2);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const evalDir = `eval-cases/${stamp}`;
const outputDir = join(root, "results", stamp);
let count = 0;
for (const file of chosen.files) {
  for (const item of toNativeCases(file, { evalDir })) {
    const target = join(root, evalDir, item.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, item.content);
    if (item.path.endsWith("/prompt.md")) count += 1;
  }
}

const command = claudeArgs({ root, evalDir, outputDir, passthrough: args.passthrough });
console.log(`${count} case(s) from ${chosen.files.map((file) => file.skill_name).join(", ")} written to ${evalDir}/`);
console.log(`claude ${command.join(" ")}`);

if (args.dryRun) {
  process.exit(0);
}

const result = spawnSync("claude", command, { cwd: root, stdio: "inherit" });
if (!args.keepCases) rmSync(join(root, evalDir), { recursive: true, force: true });
if (result.error !== undefined) {
  console.error(`error: could not start claude: ${result.error.message}`);
  process.exit(2);
}
const resultsDir = resolve(root, passthroughValue(args.passthrough, "--output-dir") ?? outputDir);
console.log(`results: ${relative(root, resultsDir)}/ (unless --json said otherwise)`);
if (args.recordBaseline || args.compareBaseline) useResults(resultsDir, args.recordBaseline, model);
process.exit(result.status ?? 1);
