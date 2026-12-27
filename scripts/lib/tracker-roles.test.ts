import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { checkHumanVoice } from "./human-voice.ts";
import { formatCheckpointOutcome, formatPending } from "./pending-vault.ts";
import { pluginVocabulary, readPlatformFile, trackerAdapterSources } from "./platform-read.ts";
import {
  AGENT_WRITES,
  collapsedRecord,
  composeCollapsed,
  guardTarget,
  HUMAN_WRITES,
  humanPart,
  routeWrite,
  SKILL_WRITES,
  statusTargets,
  trackerRoles,
  type WriteKind,
} from "./tracker-roles.ts";
import { validatePlatformConfig } from "../types/platform-config.ts";
import { sectionBody, tableRows } from "../types/workflow-graph.ts";

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const vocabulary = pluginVocabulary(pluginRoot);
const adapters = trackerAdapterSources(pluginRoot);

const PAIRS = [
  {
    name: "github human, linear agent",
    config: { tracker: "github", agent_tracker: "linear", vcs: "github", github: { owner: "acme", repo: "widgets" }, linear: { team: "PROJ", project: "uuid" } },
  },
  {
    name: "jira human, github agent",
    config: { tracker: "jira", agent_tracker: "github", vcs: "github", jira: { site: "example.atlassian.net", project: "PROJ" }, github: { owner: "acme", repo: "widgets" } },
  },
] as const;

function errorsOf(config: Record<string, unknown>): string[] {
  return validatePlatformConfig(config, vocabulary, adapters.get(String(config.tracker)));
}

function withConfig(yaml: string, body: (repo: string, env: NodeJS.ProcessEnv) => void): void {
  const root = mkdtempSync(join(tmpdir(), "nerdway-roles-"));
  try {
    const repo = join(root, "repo");
    const configDir = join(root, "config");
    mkdirSync(repo);
    mkdirSync(join(configDir, "demo"), { recursive: true });
    writeFileSync(join(repo, ".nerdbrain-slug"), "demo\n");
    writeFileSync(join(configDir, "demo", "config.yml"), yaml);
    body(repo, { NERDWAY_CONFIG_DIR: configDir });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("config: both dual pairs validate against the real tracker adapters", () => {
  for (const pair of PAIRS) assert.deepEqual(errorsOf({ ...pair.config }), [], pair.name);
});

test("config: agent_tracker must be a known tracker, differ from tracker and need a human tracker", () => {
  const base = { tracker: "github", vcs: "github", github: { owner: "acme", repo: "widgets" } };
  assert.match(errorsOf({ ...base, agent_tracker: "trello" }).join("\n"), /agent_tracker trello is not one of/);
  assert.match(errorsOf({ ...base, agent_tracker: "github" }).join("\n"), /same as tracker/);
  assert.match(errorsOf({ tracker: "none", vcs: "github", agent_tracker: "linear" }).join("\n"), /tracker is none/);
  assert.match(errorsOf({ ...base, agent_tracker: "jira" }).join("\n"), /jira\.site is required when agent_tracker is jira/);
  assert.match(
    errorsOf({ ...base, agent_tracker: "linear", statuses: { strategy: "comment" } }).join("\n"),
    /statuses\.strategy is comment/,
  );
  assert.deepEqual(errorsOf({ ...base, agent_tracker: "none" }), []);
});

test("config: without agent_tracker the read value and the validation are exactly today's", () => {
  withConfig("tracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: widgets\n", (repo, env) => {
    const read = readPlatformFile(pluginRoot, repo, env);
    assert.equal(read.status, "found");
    if (read.status !== "found") return;
    assert.deepEqual(read.value, { tracker: "github", vcs: "github", github: { owner: "acme", repo: "widgets" } });
    assert.deepEqual(read.notices, []);
    assert.deepEqual(trackerRoles(read.value), { mode: "single", human: "github", agent: "github" });
  });
});

test("config: a dual config reads back with agent_tracker and no notice", () => {
  withConfig("tracker: github\nagent_tracker: linear\nvcs: github\ngithub:\n  owner: acme\n  repo: widgets\nlinear:\n  team: PROJ\n  project: uuid\n", (repo, env) => {
    const read = readPlatformFile(pluginRoot, repo, env);
    assert.equal(read.status, "found");
    if (read.status !== "found") return;
    assert.deepEqual(read.notices, []);
    assert.deepEqual(trackerRoles(read.value), { mode: "dual", human: "github", agent: "linear" });
  });
  withConfig("tracker: github\nagent_tracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: widgets\n", (repo, env) => {
    assert.equal(readPlatformFile(pluginRoot, repo, env).status, "invalid");
  });
});

test("roles: none, same tracker or no human tracker fall back to single mode", () => {
  assert.equal(trackerRoles({ tracker: "github", agent_tracker: "none" }).mode, "single");
  assert.equal(trackerRoles({ tracker: "github", agent_tracker: "github" }).mode, "single");
  assert.equal(trackerRoles({ tracker: "none", agent_tracker: "linear" }).mode, "single");
  assert.equal(trackerRoles(undefined).mode, "single");
});

test("routing: every write of every skill in single mode stays on the one issue, working record collapsed", () => {
  for (const pair of PAIRS) {
    const roles = trackerRoles({ tracker: pair.config.tracker });
    for (const [skill, writes] of Object.entries(SKILL_WRITES)) {
      for (const kind of writes) {
        const route = routeWrite(kind, roles);
        assert.equal(route.issue, "human", `${skill} ${kind}`);
        assert.equal(route.tracker, pair.config.tracker, `${skill} ${kind}`);
        const collapsed = kind === "report" || (AGENT_WRITES as readonly string[]).includes(kind);
        assert.equal(route.layout, collapsed ? "collapsed" : "plain", `${skill} ${kind}`);
        assert.equal(route.guard, collapsed ? "human-part" : "whole", `${skill} ${kind}`);
      }
    }
  }
});

test("routing: every write of every skill in dual mode splits between the human and the agent tracker", () => {
  for (const pair of PAIRS) {
    const roles = trackerRoles(pair.config);
    for (const [skill, writes] of Object.entries(SKILL_WRITES)) {
      for (const kind of writes) {
        const route = routeWrite(kind, roles);
        if ((HUMAN_WRITES as readonly string[]).includes(kind)) {
          assert.deepEqual(route, { issue: "human", tracker: pair.config.tracker, layout: "plain", guard: "whole" }, `${pair.name} ${skill} ${kind}`);
        } else {
          assert.deepEqual(route, { issue: "agent", tracker: pair.config.agent_tracker, layout: "plain", guard: "none" }, `${pair.name} ${skill} ${kind}`);
        }
      }
    }
    assert.deepEqual(statusTargets(roles), { source: pair.config.tracker, mirror: pair.config.agent_tracker });
  }
  assert.deepEqual(statusTargets(trackerRoles({ tracker: "github" })), { source: "github", mirror: null });
});

test("routing: the resolution comes from the close-out callers, and no skill writes an agent record to the human tracker in dual mode", () => {
  assert.deepEqual(SKILL_WRITES["issue-close"], []);
  for (const skill of ["issue-workflow", "auto-issue-mode"]) assert.ok(SKILL_WRITES[skill].includes("resolution"), skill);
  const roles = trackerRoles(PAIRS[0].config);
  for (const writes of Object.values(SKILL_WRITES)) {
    for (const kind of writes.filter((write): write is WriteKind => (AGENT_WRITES as readonly string[]).includes(write))) {
      assert.notEqual(routeWrite(kind, roles).tracker, roles.human, kind);
    }
  }
});

const ALLOWED = [
  "Thanks for the report. I can reproduce it on 2.3 with a German locale. Could you tell me which browser you were using?",
  "Quick update: the date parser was reading the day and month the wrong way round. I have a fix up for review and expect it in the next release.",
  "Fixed in 2.4. The export now formats dates with the user's locale instead of a hard-coded US format, so 03/04 stays 3 April for you. Please reopen if you still see it after updating.",
  "Short answer: yes, it is safe to delete the cache folder. It is rebuilt on the next start.\n\n```\nrm -rf ~/.cache/widgets\n```",
];

const BLOCKED: [string, string][] = [
  ["## Implementation plan\n\nWe will change the parser.", "heading"],
  ["Done:\n- [x] parser\n- [ ] docs", "checklist"],
  ["| Step | Result |\n|---|---|\n| parse | ok |", "table"],
  ["I asked Claude to look at the parser and it found the bug.", "tool-name"],
  ["The grill decisions and the session summary are recorded.", "workflow-term"],
  ["Phase 1: planning done. Phase 2: implementation started.", "phase-log"],
  ["Fixed, see PROJ-88 for the details.", "agent-reference"],
  [`Changes:\n${Array.from({ length: 8 }, (_, i) => `- item ${i + 1}`).join("\n")}`, "long-list"],
  [`Fixed. ${"The parser now does the right thing. ".repeat(60)}`, "too-long"],
];

test("guard: plain support-style replies pass", () => {
  for (const text of ALLOWED) assert.deepEqual(checkHumanVoice(text, { agentRefs: ["PROJ-88"] }), [], text);
});

test("guard: plans, checklists, dumps, tool names, workflow words and agent references are blocked with a reason", () => {
  for (const [text, rule] of BLOCKED) {
    const findings = checkHumanVoice(text, { agentRefs: ["PROJ-88"] });
    assert.ok(findings.some((item) => item.rule === rule), `${rule}: ${JSON.stringify(findings)}`);
    assert.ok(findings.every((item) => item.reason.length > 0));
  }
});

test("guard: text written by people is never a guard target, whatever it looks like", () => {
  const agentStyle = "## Summary\n\n- [ ] Generated with an AI assistant\n- [x] Implementation plan attached\n\n<details><summary>Details</summary>\n\nlong dump\n</details>";
  for (const pair of PAIRS) {
    for (const roles of [trackerRoles(pair.config), trackerRoles({ tracker: pair.config.tracker })]) {
      for (const kind of [...HUMAN_WRITES, ...AGENT_WRITES]) {
        assert.equal(guardTarget({ author: "person", text: agentStyle, route: routeWrite(kind, roles) }), null, kind);
      }
    }
  }
  assert.equal(guardTarget({ author: "person", text: agentStyle }), null);
});

test("guard: nerdway's own writes are checked whole, by human part, or not at all on the agent tracker", () => {
  const dual = trackerRoles(PAIRS[0].config);
  const single = trackerRoles({ tracker: "github" });
  const plan = composeCollapsed("I will fix the date parser and add a test for the German locale.", "## Approach\n\n- [ ] parser", "## Implementation plan");
  assert.equal(guardTarget({ author: "nerdway", text: "Fixed in 2.4.", route: routeWrite("resolution", dual) }), "Fixed in 2.4.");
  assert.equal(guardTarget({ author: "nerdway", text: plan, route: routeWrite("plan", dual) }), null);
  const part = guardTarget({ author: "nerdway", text: plan, route: routeWrite("plan", single) });
  assert.equal(part, "I will fix the date parser and add a test for the German locale.");
  assert.deepEqual(checkHumanVoice(part ?? ""), []);
});

test("single-mode layout keeps the marker heading first so the plan gate still finds it", () => {
  const body = composeCollapsed("Short human paragraph.", "Full record.", "## Implementation plan");
  assert.equal(body.split("\n")[0], "## Implementation plan");
  assert.match(body, /\n<details>\n<summary>Details<\/summary>\n\nFull record\.\n\n<\/details>\n$/);
  assert.equal(humanPart(body), "Short human paragraph.");
  assert.equal(humanPart(composeCollapsed("Report.", "Spec.")), "Report.");
});

const SHORT_PARAGRAPH = "The report exports only the rows it shows now.";

function fold(printed: string): string {
  const [heading, ...record] = printed.split("\n");
  return composeCollapsed(SHORT_PARAGRAPH, record.join("\n"), heading);
}

function guardRules(body: string): string[] {
  return checkHumanVoice(humanPart(body)).map((item) => item.rule);
}

test("guard: a collapsed Grill decisions comment passes", () => {
  assert.deepEqual(guardRules(fold("## Grill decisions\n\n- [x] Archived rows — exclude (recommended)\n")), []);
});

test("an autopilot run files bugs, asks the parked question in plain words and keeps its record", () => {
  assert.deepEqual([...(SKILL_WRITES["nerd-autopilot"] ?? [])].sort(), ["grill-state", "parked-question", "reply", "report", "session-summary"]);
});

test("a parked issue is a marked record: collapsed on one tracker, on the agent issue with two", () => {
  assert.deepEqual(routeWrite("parked-question", trackerRoles({ tracker: "github" })), { issue: "human", tracker: "github", layout: "collapsed", guard: "human-part" });
  assert.deepEqual(routeWrite("parked-question", trackerRoles(PAIRS[0].config)), { issue: "agent", tracker: "linear", layout: "plain", guard: "none" });
});

test("guard: a parked question with its options passes above the collapsed record", () => {
  const question = [
    "This one needs your decision before anybody changes the code. The endpoint returns a plain list today, and paging needs a second field that existing clients cannot read.",
    "",
    "Should the response change?",
    "",
    "- Add a second endpoint and leave this one alone (recommended)",
    "- Change this endpoint and tell the clients first",
  ].join("\n");
  const body = composeCollapsed(question, "Reason: breaks compatibility.", "## Parked issue");
  assert.equal(humanPart(body), question);
  assert.deepEqual(guardRules(body), []);
});

test("guard: the collapsed answer to a queued checkpoint passes", () => {
  const verification = "verified entities/projects/acme.md 9 bytes sha256:111111111111 2026-12-22";
  const printed = formatCheckpointOutcome({ page: "entities/projects/acme.md", verification, entry: "- 2026-12-22 #7: plan accepted" });
  assert.deepEqual(guardRules(fold(printed)), []);
});

test("guard: every collapsed part of a long guide passes", () => {
  const text = `# Acme app\n\n${"Run the export again.\n".repeat(300)}`;
  const parts = formatPending({ kind: "guide", path: "guides/acme-app.md", mode: "create", entityPage: null, text }, 2000);
  assert.ok(parts.length > 2);
  for (const part of parts) assert.deepEqual(guardRules(fold(part)), [], part.split("\n")[0]);
});

test("guard: a heading nerdway does not write is still blocked", () => {
  for (const heading of ["## No code in this repo", "## Summary", "## Pending guidelines", "## Pending guide (part one)", "## Grill decisions today"]) {
    assert.ok(guardRules(fold(`${heading}\n\nFull record.\n`)).includes("heading"), heading);
  }
  assert.ok(guardRules("The export is fixed.\n\n## Grill decisions\n").includes("heading"), "a marker heading below the first line");
});

test("every skill with tracker writes points at the tracker-roles recipe", () => {
  const recipe = readFileSync(join(pluginRoot, "adapters", "tracker-roles.md"), "utf8");
  for (const command of ["roles", "guard"]) assert.match(recipe, new RegExp(`scripts/tracker-roles\\.ts" ${command} `), command);
  assert.match(recipe, /written by people/);
  for (const skill of [...Object.keys(SKILL_WRITES), "nerdway-setup", "determine-platform"]) {
    const body = readFileSync(join(pluginRoot, "skills", skill, "SKILL.md"), "utf8");
    assert.ok(body.includes("adapters/tracker-roles.md"), `${skill} must point at adapters/tracker-roles.md`);
  }
});

test("the routing table sends every marker comment to the collapsed layout on a single tracker", () => {
  const recipe = readFileSync(join(pluginRoot, "adapters", "tracker-roles.md"), "utf8");
  const rows = tableRows(sectionBody(recipe, "Where each write goes") ?? "");
  for (const heading of ["## Grill state", "## Grill decisions", "## Parked issue", "## Pending checkpoint", "## Checkpoint"]) {
    const row = rows.find((cells) => cells[0].includes(`\`${heading}\``));
    assert.ok(row, heading);
    assert.match(row[1], /collapsed layout/, heading);
    assert.match(row[2], /agent issue/, heading);
  }
});

test("collapsedRecord reads back what composeCollapsed wrote, and says when there is no closed block", () => {
  assert.deepEqual(collapsedRecord(composeCollapsed("Short paragraph.", "Full\n\nrecord.", "## Pending guide")), { record: "Full\n\nrecord." });
  const nested = "Before\n\n<details>\n<summary>More</summary>\n\ninner\n\n</details>\n\nAfter";
  assert.deepEqual(collapsedRecord(`${composeCollapsed("Short paragraph.", nested)}\n---\n_signature_\n`), { record: nested });
  assert.deepEqual(collapsedRecord("Only a paragraph."), { missing: "block" });
  assert.deepEqual(collapsedRecord("Text\n\n<details>\n<summary>Details</summary>\n\nRecord"), { missing: "closing tag" });
});
