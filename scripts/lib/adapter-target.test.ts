import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { axesOf, renderOperation, renderSection, resolveTarget, type Target, type TargetRequest } from "./adapter-target.ts";
import { trackerAdapterSources } from "./platform-read.ts";

const root = join(fileURLToPath(import.meta.url), "..", "..", "..");
const sources = trackerAdapterSources(root);
const NATIVE = { strategy: "native", map: { backlog: "Icebox", todo: "Ready", "in-progress": "Doing", "in-review": "Checking", done: "Shipped" } };

const dual = {
  tracker: "github",
  agent_tracker: "linear",
  vcs: "github",
  github: { owner: "acme", repo: "widgets", project: "1" },
  linear: { team: "DEMO", project: "Agent log" },
  statuses: NATIVE,
};

function targetOf(request: TargetRequest): Target {
  const result = resolveTarget(request);
  assert.ok(result.ok, JSON.stringify(result));
  return result.target;
}

const tracker = (config: Record<string, unknown>, extra: Partial<Extract<TargetRequest, { axis: "trackers" }>> = {}) => targetOf({ axis: "trackers", config, sources, ...extra });

test("in dual tracker mode the human tracker is the default, with the configured statuses", () => {
  for (const target of [tracker(dual), tracker(dual, { role: "human" })]) {
    assert.equal(target.adapter, "github");
    assert.deepEqual(target.statuses, NATIVE);
    assert.equal(target.values.values.get("<REPO>"), "acme/widgets");
    assert.equal(target.values.values.get("<map.todo>"), "Ready");
  }
});

test("the agent tracker has its own adapter, identifiers and default statuses", () => {
  const target = tracker(dual, { role: "agent" });
  assert.equal(target.adapter, "linear");
  assert.equal(target.statuses?.strategy, "native");
  assert.equal(target.values.values.get("<map.todo>"), "Todo");
  assert.equal(target.values.values.get("<KEY>"), "DEMO");
  assert.equal(target.values.values.get("<PROJECT>"), "Agent log");
});

test("in single tracker mode both roles give the one tracker and its configured statuses", () => {
  const single = { ...dual, agent_tracker: "none" };
  assert.deepEqual(tracker(single, { role: "agent" }), tracker(single, { role: "human" }));
  assert.deepEqual(tracker(single, { role: "agent" }).statuses, NATIVE);
});

test("without a statuses block the tracker adapter's default applies", () => {
  const { statuses: _statuses, ...config } = dual;
  const target = tracker({ ...config, tracker: "gitlab", gitlab: { group: "acme", project: "widgets" } });
  assert.equal(target.statuses?.strategy, "label");
  assert.equal(target.statuses?.map["in-review"], "status::in-review");
});

test("no tracker is an error, never another platform", () => {
  const result = resolveTarget({ axis: "trackers", config: { tracker: "none", vcs: "github" }, sources });
  assert.ok(!result.ok && /tracker: none/.test(result.error));
});

test("the VCS comes from vcs, not from the tracker", () => {
  const target = targetOf({ axis: "vcs", config: { ...dual, vcs: "ado", ado: { org: "acme", project: "Web" } } });
  assert.equal(target.adapter, "ado");
  assert.equal(target.statuses, undefined);
  assert.equal(target.values.values.get("<org>"), "acme");
});

test("a host operation takes the named host", () => {
  assert.equal(targetOf({ axis: "hosts", host: "hermes" }).adapter, "hermes");
});

test("the vault tier is the named one, else file when the directory exists and mcp when it does not", () => {
  const vault = { enabled: true, exists: true };
  assert.equal(targetOf({ axis: "vault", vault }).adapter, "file");
  assert.equal(targetOf({ axis: "vault", vault: { ...vault, exists: false } }).adapter, "mcp");
  assert.equal(targetOf({ axis: "vault", vault, tier: "mcp" }).adapter, "mcp");
  const off = resolveTarget({ axis: "vault", vault: { enabled: false, exists: true }, tier: "file" });
  assert.ok(!off.ok && /the wiki is off/.test(off.error));
});

const ADAPTER = `## Issue ID

\`#1\` is an issue in \`<CODE_REPO>\`.

## Operations

| Operation | Command | Notes |
|-----------|---------|-------|
| \`issue.read\` | \`tool <n> -R <REPO>\` | |
| \`issue.create\` | \`tool create -R <REPO>\` | then \`issue.set-status\` with \`backlog\` |

## Bugs

Label in \`<CODE_REPO>\`.
`;

test("an operation that reads or writes a phase says which strategy applies and its five values", () => {
  const target = tracker(dual);
  const create = renderOperation(ADAPTER, target, "issue.create", { withCli: false });
  assert.ok(create.ok);
  assert.equal(
    create.text.split("\n")[0],
    "Status strategy `native`: backlog `Icebox`, todo `Ready`, in-progress `Doing`, in-review `Checking`, done `Shipped`.",
  );
  assert.match(create.text, /tool create -R acme\/widgets/);
  const read = renderOperation(ADAPTER, target, "issue.read", { withCli: false });
  assert.ok(read.ok);
  assert.match(read.text, /^\| Operation/);
});

test("a value that is not filled is named in one line above the operation", () => {
  const unsafe = tracker({ ...dual, github: { owner: "a; touch x", repo: "widgets", project: "1" } });
  const read = renderOperation(ADAPTER, unsafe, "issue.read", { withCli: false });
  assert.ok(read.ok);
  assert.equal(read.text.split("\n")[0], "Not filled: <REPO> (github.owner holds text that is not safe in a shell command)");
  assert.match(read.text, /tool <n> -R <REPO>/);
  assert.doesNotMatch(read.text, /touch/);
});

test("a section is filled, except the one that explains the placeholders", () => {
  const target = tracker(dual);
  assert.match(renderSection(ADAPTER, target, "Bugs") ?? "", /^## Bugs\n\nLabel in `acme\/widgets`\.\n$/);
  assert.match(renderSection(ADAPTER, target, "Issue ID") ?? "", /`<CODE_REPO>`/);
  assert.equal(renderSection(ADAPTER, target, "Nope"), undefined);
});

test("an operation ID names its axis, and auth.check names two", () => {
  assert.deepEqual(axesOf(root, "issue.read"), ["trackers"]);
  assert.deepEqual(axesOf(root, "pr.merge"), ["vcs"]);
  assert.deepEqual(axesOf(root, "page.read"), ["vault"]);
  assert.deepEqual(axesOf(root, "host.detect"), ["hosts"]);
  assert.deepEqual(axesOf(root, "auth.check"), ["trackers", "vcs"]);
  assert.deepEqual(axesOf(root, "issue.nope"), []);
});
