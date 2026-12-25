export interface RunArgs {
  skills: string[];
  cases: string[];
  all: boolean;
  dryRun: boolean;
  keepCases: boolean;
  help: boolean;
  /** Write the finished run's medians to evals-baseline.json. Never passed to claude. */
  recordBaseline: boolean;
  /** Print the finished run's change against evals-baseline.json. Never passed to claude. */
  compareBaseline: boolean;
  /** Read this existing results directory instead of starting a run. Never passed to claude. */
  results: string | undefined;
  passthrough: string[];
}

export interface RunArgsError {
  error: string;
}

const REFUSED_FLAGS = new Map([
  ["--eval-dir", "the runner writes its own eval dir; do not pass --eval-dir"],
  ["--scaffold", "scaffold scripts run bash as you; the converted cases have none, so --scaffold is refused"],
  ["--allow-real-servers", "evals must not reach a real tracker or VCS host; --allow-real-servers is refused"],
]);

const DEFAULT_OPTIONS = [
  ["--runs", "1"],
  ["--ablation", "none"],
];

const GATED_TOOL = /^(Bash|mcp__)/;

function splitFlag(arg: string): [string, string | undefined] {
  const at = arg.indexOf("=");
  return arg.startsWith("--") && at !== -1 ? [arg.slice(0, at), arg.slice(at + 1)] : [arg, undefined];
}

export function parseRunArgs(argv: string[]): RunArgs | RunArgsError {
  const parsed: RunArgs = { skills: [], cases: [], all: false, dryRun: false, keepCases: false, help: false, recordBaseline: false, compareBaseline: false, results: undefined, passthrough: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const [flag, inline] = splitFlag(argv[i]);
    if (flag === "--skill") {
      const value = inline ?? argv[++i];
      if (value === undefined || value.startsWith("-")) return { error: "--skill needs a skill name" };
      parsed.skills.push(...value.split(",").filter((name) => name.length > 0));
      continue;
    }
    if (flag === "--case") {
      const value = inline ?? argv[++i];
      if (value === undefined || value === "" || value.startsWith("-")) return { error: "--case needs a case name or pattern" };
      parsed.cases.push(value);
      continue;
    }
    if (flag === "--all") {
      parsed.all = true;
      continue;
    }
    if (flag === "--dry-run") {
      parsed.dryRun = true;
      continue;
    }
    if (flag === "--keep-cases") {
      parsed.keepCases = true;
      continue;
    }
    if (flag === "--record-baseline") {
      parsed.recordBaseline = true;
      continue;
    }
    if (flag === "--compare-baseline") {
      parsed.compareBaseline = true;
      continue;
    }
    if (flag === "--results") {
      const value = inline ?? argv[++i];
      if (value === undefined || value.startsWith("-")) return { error: "--results needs a results directory" };
      parsed.results = value;
      continue;
    }
    if (flag === "--help" || flag === "-h") {
      parsed.help = true;
      continue;
    }
    const refused = REFUSED_FLAGS.get(flag);
    if (refused !== undefined) return { error: refused };
    if (flag === "--mocks" && (inline ?? argv[i + 1]) === "off") {
      return { error: "evals must not reach a real tracker or VCS host; --mocks off is refused" };
    }
    if (flag === "--allow-tools") {
      const tools = inline !== undefined ? [inline] : argv.slice(i + 1, nextFlag(argv, i + 1));
      if (tools.some((tool) => GATED_TOOL.test(tool))) {
        return { error: "evals must not reach a real tracker or VCS host; granting Bash or MCP tools is refused" };
      }
    }
    parsed.passthrough.push(argv[i]);
  }
  if (parsed.recordBaseline && parsed.compareBaseline) return { error: "--record-baseline and --compare-baseline exclude each other" };
  if (parsed.results !== undefined && !parsed.recordBaseline && !parsed.compareBaseline) {
    return { error: "--results only makes sense with --record-baseline or --compare-baseline" };
  }
  if (parsed.all && parsed.skills.length > 0) return { error: "--all and --skill exclude each other" };
  for (const [flag, value] of DEFAULT_OPTIONS) if (!hasOption(parsed.passthrough, flag)) parsed.passthrough.push(flag, value);
  if (!/^[1-9]\d*$/.test(passthroughValue(parsed.passthrough, "--runs") ?? "")) return { error: "--runs needs a positive whole number" };
  return parsed;
}

function hasOption(passthrough: string[], name: string): boolean {
  return passthrough.some((arg) => splitFlag(arg)[0] === name);
}

export interface RunShape {
  runs: number;
  arms: string[];
}

export function runShape(passthrough: string[]): RunShape {
  return {
    runs: Number(passthroughValue(passthrough, "--runs")),
    arms: passthroughValue(passthrough, "--ablation") === "none" ? ["with"] : ["with", "without"],
  };
}

/** The value of a passthrough option such as --output-dir or --model, if given. */
export function passthroughValue(passthrough: string[], name: string): string | undefined {
  for (let i = 0; i < passthrough.length; i += 1) {
    const [flag, inline] = splitFlag(passthrough[i]);
    if (flag === name) return inline ?? passthrough[i + 1];
  }
  return undefined;
}

function nextFlag(argv: string[], from: number): number {
  const at = argv.findIndex((arg, index) => index >= from && arg.startsWith("-"));
  return at === -1 ? argv.length : at;
}

export interface ClaudeInvocation {
  root: string;
  evalDir: string;
  outputDir: string;
  passthrough: string[];
}

export function claudeArgs({ root, evalDir, outputDir, passthrough }: ClaudeInvocation): string[] {
  return ["plugin", "eval", root, "--eval-dir", evalDir, ...(hasOption(passthrough, "--output-dir") ? [] : ["--output-dir", outputDir]), ...passthrough];
}
