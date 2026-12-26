import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { AXES, parseAdapter, resolveOperation } from "./lib/adapter-op.ts";
import { supportedStrategies } from "./types/platform-config.ts";
import { sectionBody, type GraphContract } from "./types/workflow-graph.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "scripts", "adapter-op.ts");
const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

function adapters(): { where: string; source: string }[] {
  return AXES.flatMap((axis) =>
    readdirSync(join(root, "adapters", axis))
      .filter((file) => file.endsWith(".md"))
      .map((file) => ({ where: `adapters/${axis}/${file}`, source: readFileSync(join(root, "adapters", axis, file), "utf8") })),
  );
}

const SYNTHETIC = `# Example

## CLI

Use \`<REPO>\` from the config.

## Operations

| Operation | Command | Notes |
|-----------|---------|-------|
| \`issue.read\` | \`tool view <n>\` | plain row |
| \`issue.read-branch\` | \`tool view <n>\`, then the branch-name recipe below | |
| \`issue.resolve-from-branch\` | the loop below | |
| \`issue.list-open\` | the open-list recipe below | |
| \`issue.url\` | the recipe in \`## URL\` | |
| \`team.list\` | — | no teams here |
| \`issue.comment\` | the missing recipe below | |

Branch-name recipe for \`issue.read-branch\`:

\`\`\`bash
slug <title>
\`\`\`

\`issue.resolve-from-branch\`:

\`\`\`bash
loop over branches
\`\`\`

Open-list recipe for \`issue.list-open\` — the active-list recipe with one filter less.

Active-list recipe for \`issue.list-active\`:

\`\`\`bash
tool list --active
\`\`\`

## URL

\`https://example.test/<n>\`
`;

const synthetic = () => parseAdapter(SYNTHETIC) as NonNullable<ReturnType<typeof parseAdapter>>;

test("a plain row prints the table header, the row and ## CLI, and nothing else of the adapter", () => {
  const result = resolveOperation(synthetic(), "issue.read", { withCli: true });
  assert.ok(result.ok);
  assert.match(result.text, /^\| Operation \| Command \| Notes \|\n\|---/);
  assert.match(result.text, /\| `issue\.read` \| `tool view <n>` \| plain row \|/);
  assert.match(result.text, /## CLI\n\nUse/);
  assert.doesNotMatch(result.text, /Branch-name recipe|## URL/);
  assert.deepEqual(result.sections, ["CLI"]);
});

test("--no-cli leaves ## CLI out", () => {
  const result = resolveOperation(synthetic(), "issue.read", { withCli: false });
  assert.ok(result.ok);
  assert.doesNotMatch(result.text, /## CLI/);
});

test("--no-cli leaves ## CLI out even when the row names it", () => {
  const named = parseAdapter(SYNTHETIC.replace("| plain row |", "| see `## CLI` and `## URL` |")) as NonNullable<ReturnType<typeof parseAdapter>>;
  const without = resolveOperation(named, "issue.read", { withCli: false });
  assert.ok(without.ok);
  assert.deepEqual(without.sections, ["URL"]);
  const withCli = resolveOperation(named, "issue.read", { withCli: true });
  assert.ok(withCli.ok);
  assert.deepEqual(withCli.sections, ["CLI", "URL"]);
});

test("--no-cli prints no ## CLI for the operations whose adapter text names it", () => {
  for (const [adapter, op] of [["github", "auth.check"], ["gitlab", "auth.check"], ["ado", "issue.read"]]) {
    const result = run("--no-cli", "trackers", adapter, op);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /^## CLI$/m, `${adapter} ${op}`);
  }
});

test("a named recipe below, the loop below and a recipe that points to another are carried along", () => {
  const branch = resolveOperation(synthetic(), "issue.read-branch", { withCli: false });
  assert.ok(branch.ok);
  assert.match(branch.text, /Branch-name recipe for `issue\.read-branch`:\n\n```bash\nslug <title>\n```/);
  assert.doesNotMatch(branch.text, /loop over branches/);
  const loop = resolveOperation(synthetic(), "issue.resolve-from-branch", { withCli: false });
  assert.ok(loop.ok);
  assert.match(loop.text, /loop over branches/);
  const open = resolveOperation(synthetic(), "issue.list-open", { withCli: false });
  assert.ok(open.ok);
  assert.match(open.text, /Open-list recipe/);
  assert.match(open.text, /tool list --active/);
});

test("a row naming a section prints that section", () => {
  const result = resolveOperation(synthetic(), "issue.url", { withCli: false });
  assert.ok(result.ok);
  assert.match(result.text, /## URL\n\n`https:\/\/example\.test\/<n>`/);
});

test("an unknown operation, a — row and a recipe the adapter lacks are errors", () => {
  const unknown = resolveOperation(synthetic(), "issue.nope", { withCli: false });
  assert.ok(!unknown.ok && /unknown operation issue\.nope/.test(unknown.error));
  const unsupported = resolveOperation(synthetic(), "team.list", { withCli: false });
  assert.ok(!unsupported.ok && /not supported by this adapter \(—\): no teams here/.test(unsupported.error));
  const missing = resolveOperation(synthetic(), "issue.comment", { withCli: false });
  assert.ok(!missing.ok && /points to the missing recipe below/.test(missing.error));
});

test("every operation of every adapter resolves, and its output holds each recipe its row points to", () => {
  for (const { where, source } of adapters()) {
    const adapter = parseAdapter(source);
    assert.ok(adapter !== undefined, `${where} has an Operations section`);
    for (const [op, row] of adapter.rows) {
      const result = resolveOperation(adapter, op, { withCli: false });
      if (row.command === "—") {
        assert.ok(!result.ok, `${where} ${op} is a — row`);
        continue;
      }
      assert.ok(result.ok, `${where} ${op}: ${!result.ok ? result.error : ""}`);
      assert.ok(!result.sections.includes("CLI") && !/^## CLI$/m.test(result.text), `${where} ${op}: --no-cli printed ## CLI`);
      const pointed = `${row.command} ${row.notes}`;
      for (const match of pointed.matchAll(/\b([A-Za-z-]+(?: [a-z-]+)?) (recipe|probe) below/g)) {
        const name = match[1].replace(/^(the|that) /i, "");
        const found = adapter.blocks.some((block) => block.name.endsWith(`${name.split(" ").pop()} ${match[2]}`.toLowerCase()) && result.text.includes(block.text));
        assert.ok(found, `${where} ${op}: the output lacks the ${name} ${match[2]} its row points to`);
      }
      if (/\bthe (?:loop|recipe|block) below\b/.test(pointed)) {
        assert.ok(adapter.blocks.some((block) => block.ops.includes(op) && result.text.includes(block.text)), `${where} ${op}: the output lacks the block below the table`);
      }
      for (const match of pointed.matchAll(/`## ([A-Za-z ]+)`/g)) {
        const body = sectionBody(source, match[1]);
        if (body !== undefined && match[1] !== "CLI") assert.ok(result.text.includes(body.trimEnd()), `${where} ${op}: the output lacks ## ${match[1]}`);
      }
    }
  }
});

test("the CLI prints one operation and exits 1 for an unknown axis, adapter or operation, or a — row", () => {
  const ok = run("trackers", "github", "issue.comment");
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^<!-- adapters\/trackers\/github\.md · issue\.comment -->/);
  assert.match(ok.stdout, /## CLI/);
  for (const args of [["nope", "github", "issue.read"], ["trackers", "nope", "issue.read"], ["trackers", "github", "issue.nope"], ["trackers", "github", "team.list"], ["trackers", "../trackers/github", "issue.read"]]) {
    const failed = run(...args);
    assert.equal(failed.status, 1, args.join(" "));
    assert.match(failed.stderr, /^error: /);
  }
  assert.match(run("trackers", "github", "team.list").stderr, /the repo is the container/);
});

test("resolving one operation reads far less than the whole adapter", () => {
  const source = readFileSync(join(root, "adapters", "trackers", "github.md"), "utf8");
  const result = resolveOperation(parseAdapter(source) as NonNullable<ReturnType<typeof parseAdapter>>, "issue.comment", { withCli: true });
  assert.ok(result.ok);
  assert.ok(result.text.length * 3 < source.length, `${result.text.length} vs ${source.length}`);
});

test("a numbered recipe is printed from its heading to the next one", () => {
  const numbered = parseAdapter(`## Operations

| Operation | Recipe | Notes |
|-----------|--------|-------|
| \`graph.links\` | recipe 2 below | |

### Recipe 1: \`vault.search\`

first body

### Recipe 2: \`graph.links\`

second body

### Recipe 3: \`graph.hop1\`

third body
`) as NonNullable<ReturnType<typeof parseAdapter>>;
  const result = resolveOperation(numbered, "graph.links", { withCli: false });
  assert.ok(result.ok);
  assert.match(result.text, /### Recipe 2: `graph\.links`\n\nsecond body/);
  assert.doesNotMatch(result.text, /first body|third body/);
  const missing = resolveOperation(
    parseAdapter("## Operations\n\n| Operation | Recipe | Notes |\n|---|---|---|\n| `graph.links` | recipe 7 below | |\n") as NonNullable<ReturnType<typeof parseAdapter>>,
    "graph.links",
    { withCli: false },
  );
  assert.ok(!missing.ok && /recipe 7 below, which this adapter does not define/.test(missing.error));
});

test("the shared section follows the axis: ## CLI for trackers and VCS, ## Paths for the vault, none for hosts", () => {
  const hop = run("vault", "file", "graph.hop1");
  assert.equal(hop.status, 0, hop.stderr);
  assert.match(hop.stdout, /^### Recipe 4: `graph\.hop1`$/m);
  assert.match(hop.stdout, /^## Paths$/m);
  assert.doesNotMatch(run("--no-cli", "vault", "file", "graph.hop1").stdout, /^## Paths$/m);
  const plan = run("hosts", "claude-code", "post-plan.after-plan");
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /^### Recipe 2: `post-plan\.after-plan`$/m);
  assert.doesNotMatch(plan.stdout, /^## /m);
});

const STRATEGIES = `## Operations

| Operation | Command | Notes |
|-----------|---------|-------|
| \`issue.read-status\` | the read recipe of the resolved strategy in \`## Status strategies\` | |

Board recipe:

\`\`\`bash
tool board
\`\`\`

Notes recipe:

\`\`\`bash
tool notes
\`\`\`

## Status strategies

What every strategy shares.

| Strategy | Read | Write |
|----------|------|-------|
| \`native\` | the column read below | the column write below |
| \`label\` | — | — |
| \`comment\` | the notes recipe of \`issue.read\` | \`tool comment\` |

### native

Column read: \`$(<board recipe>)\`

### comment

Only members count.

## Bugs
`;

test("one strategy prints its row, its own subsection and the recipes those two point to", () => {
  const adapter = parseAdapter(STRATEGIES) as NonNullable<ReturnType<typeof parseAdapter>>;
  const native = resolveOperation(adapter, "issue.read-status", { withCli: false, strategy: "native" });
  assert.ok(native.ok, JSON.stringify(native));
  assert.match(native.text, /## Status strategies\n\nWhat every strategy shares\.\n\n\| Strategy \| Read \| Write \|\n\|[-|]+\|\n\| `native`/);
  assert.match(native.text, /Column read:/);
  assert.match(native.text, /tool board/);
  assert.doesNotMatch(native.text, /`label`|`comment`|tool notes|Only members count|^### /m);
  const comment = resolveOperation(adapter, "issue.read-status", { withCli: false, strategy: "comment" });
  assert.ok(comment.ok);
  assert.match(comment.text, /tool notes[\s\S]*Only members count/);
  assert.doesNotMatch(comment.text, /`native`|Column read|tool board/);
  const whole = resolveOperation(adapter, "issue.read-status", { withCli: false });
  assert.ok(whole.ok);
  assert.match(whole.text, /Column read:[\s\S]*Only members count/);
  assert.match(whole.text, /tool board/);
  const unsupported = resolveOperation(adapter, "issue.read-status", { withCli: false, strategy: "label" });
  assert.ok(!unsupported.ok && /strategy label is not supported by this adapter/.test(unsupported.error));
});

test("every tracker prints the read and write of one supported strategy and nothing of the others", () => {
  for (const file of readdirSync(join(root, "adapters", "trackers"))) {
    const source = readFileSync(join(root, "adapters", "trackers", file), "utf8");
    const adapter = parseAdapter(source) as NonNullable<ReturnType<typeof parseAdapter>>;
    const table = sectionBody(source, "Status strategies") ?? "";
    const subsections = new Map([...table.matchAll(/^### (.+)\n([\s\S]*?)(?=^### |(?![\s\S]))/gm)].map((match) => [match[1], match[2].trim()]));
    const supported = supportedStrategies(source);
    assert.ok([...subsections.keys()].every((name) => supported.includes(name)), `${file}: a subsection per supported strategy only`);
    for (const strategy of supported) {
      for (const op of ["issue.read-status", "issue.set-status"]) {
        const result = resolveOperation(adapter, op, { withCli: false, strategy });
        assert.ok(result.ok, `${file} ${op} ${strategy}`);
        for (const other of ["native", "label", "comment"].filter((name) => name !== strategy)) {
          assert.ok(!result.text.includes(`| \`${other}\` |`), `${file} ${op} under ${strategy} prints the row of ${other}`);
          const body = subsections.get(other);
          if (body !== undefined) assert.ok(!result.text.includes(body), `${file} ${op} under ${strategy} prints the recipe of ${other}`);
        }
        const own = subsections.get(strategy);
        if (own !== undefined) assert.ok(result.text.includes(own), `${file} ${op} lacks the recipe of ${strategy}`);
        for (const pointer of (table.split("\n").find((line) => line.startsWith(`| \`${strategy}\``)) ?? "").matchAll(/\bthe ([a-z- ]+) below\b/gi)) {
          assert.ok(own !== undefined && own.toLowerCase().includes(pointer[1].toLowerCase()), `${file} ${strategy}: "${pointer[1]}" is not in its subsection`);
        }
      }
    }
  }
});

test("the Azure DevOps column recipes come with the board recipe they call", () => {
  const source = readFileSync(join(root, "adapters", "trackers", "ado.md"), "utf8");
  const result = resolveOperation(parseAdapter(source) as NonNullable<ReturnType<typeof parseAdapter>>, "issue.set-status", { withCli: false, strategy: "native" });
  assert.ok(result.ok);
  assert.match(result.text, /^Board recipe/m);
  assert.match(result.text, /^Column write/m);
});

function unquotedPlaceholders(command: string, placeholder: RegExp): string[] {
  const contexts: ("bare" | "single" | "double")[] = ["bare"];
  const found: string[] = [];
  for (let at = 0; at < command.length; at += 1) {
    const context = contexts.at(-1);
    const char = command[at];
    if (context === "single") {
      if (char === "'") contexts.pop();
    } else if (char === "\\") at += 1;
    else if (char === '"') {
      if (context === "double") contexts.pop();
      else contexts.push("double");
    } else if (char === "$" && command[at + 1] === "(") {
      contexts.push("bare");
      at += 1;
    } else if (context === "bare") {
      if (char === "'") contexts.push("single");
      else if (char === "(") contexts.push("bare");
      else if (char === ")" && contexts.length > 1) contexts.pop();
      const match = placeholder.exec(command.slice(at));
      if (match?.index === 0) found.push(match[0]);
    }
  }
  return found;
}

function commandsOf(source: string): string[] {
  const fences = [...source.matchAll(/^```(?:bash|powershell)\n([\s\S]*?)^```$/gm)].map((match) => match[1]);
  const spans = [...source.replace(/^```[\s\S]*?^```$/gm, "").matchAll(/`([^`]+)`/g)].map((match) => match[1].replaceAll("\\|", "|"));
  return [...fences, ...spans.filter((span) => /^(?:gh|glab|linearis|acli|az|git|jq|node|--?[a-z])\b/.test(span))];
}

test("the quote scanner sees through nesting", () => {
  const found = (command: string) => unquotedPlaceholders(command, /<P>/);
  assert.deepEqual(found("tool --p <P>"), ["<P>"]);
  assert.deepEqual(found("tool --p \"<P>\" '<P>' \"a \\\" <P>\""), []);
  assert.deepEqual(found("x=\"$(tool <P>)\""), ["<P>"]);
  assert.deepEqual(found("x=$(tool '<P>') <P>"), ["<P>"]);
});

test("every placeholder whose value may hold spaces is quoted in every adapter command", () => {
  const names: Record<string, string> = {
    "adapters/trackers/linear.md": "PROJECT",
    "adapters/trackers/ado.md": "PROJECT|TEAM|BOARD|TYPE",
    "adapters/trackers/jira.md": "TYPE",
    "adapters/vcs/ado.md": "project",
  };
  const offenders: string[] = [];
  for (const { where, source } of adapters().filter((adapter) => /trackers|vcs/.test(adapter.where))) {
    const placeholder = new RegExp(`<(?:map\\.[a-z-]+${names[where] === undefined ? "" : `|${names[where]}`})>`);
    for (const command of commandsOf(source)) {
      for (const name of unquotedPlaceholders(command, placeholder)) offenders.push(`${where}: ${name} in ${command.slice(0, 80)}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("Linear names the mapped states in its commands, with no placeholder of its own for them", () => {
  const source = readFileSync(join(root, "adapters", "trackers", "linear.md"), "utf8");
  assert.doesNotMatch(source, /<(?:active|open) states>|<backlog state>/);
});

test("no operation prints any text of its signature, so a skill reads as much as before", () => {
  const contract = JSON.parse(readFileSync(join(root, "workflow-graph.json"), "utf8")) as GraphContract;
  for (const { where, source } of adapters()) {
    const adapter = parseAdapter(source);
    assert.ok(adapter !== undefined, where);
    for (const operation of contract.adapters?.[where.split("/")[1]]?.operations ?? []) {
      const result = resolveOperation(adapter, operation.id, { withCli: false });
      if (!result.ok) continue;
      for (const text of [operation.summary, ...Object.values(operation.inputs).map((input) => input.description), operation.output?.description]) {
        if (text !== undefined) assert.ok(!result.text.includes(text), `${where} ${operation.id} prints "${text}"`);
      }
    }
  }
});

test("--section prints one section of the adapter, and exits 1 for a heading it lacks", () => {
  const ok = run("trackers", "github", "--section", "Children on close");
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^<!-- adapters\/trackers\/github\.md · ## Children on close -->\n## Children on close\n/);
  assert.doesNotMatch(ok.stdout, /## Operations/);
  assert.equal(run("trackers", "github", "--section", "Nope").status, 1);
  assert.equal(run("trackers", "github", "--section").status, 2);
});
