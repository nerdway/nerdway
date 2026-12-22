import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { checkHumanVoice } from "./lib/human-voice.ts";
import { collapsedRecord, humanPart } from "./lib/tracker-roles.ts";
import { sectionBody, tableRows } from "./types/workflow-graph.ts";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const SKILL = "skills/grill/SKILL.md";
const REFERENCE = "skills/grill/reference.md";
// 0.90.0: +1 line for the hermes host entry in the ask-tool list (11_013 bytes on disk).
const SKILL_BUDGET_BYTES = 11_295;
const VOICE_HEADING = "Voice: developer to developer";
const INTERNAL_PHRASES = [
  ["frontier"],
  ["round", "runda"],
  ["fold in"],
  ["resolved branch"],
  ["carrier"],
  ["state block", "blok stanu"],
  ["recommendation accepted"],
  ["question number"],
  ["acceptance-criterion position"],
];

function voiceRows(): string[][] {
  const body = sectionBody(read(REFERENCE), VOICE_HEADING);
  assert.ok(body !== undefined, `${REFERENCE} has a ## ${VOICE_HEADING} section`);
  return tableRows(body);
}

function stateTemplate(): string {
  const match = /```\n(## Grill state\n[\s\S]*?)\n```/.exec(read(REFERENCE));
  assert.ok(match, `${REFERENCE} has a fenced block that opens with ## Grill state`);
  return match[1];
}

test("SKILL.md stays within the ~10 KB runtime budget", () => {
  const bytes = Buffer.byteLength(read(SKILL));
  assert.ok(
    bytes <= SKILL_BUDGET_BYTES,
    `${SKILL} is ${bytes} bytes; keep the runtime file at most ${SKILL_BUDGET_BYTES} after moving reference material`,
  );
});

test("no frontier or round in the runtime skill", () => {
  const offenders = read(SKILL)
    .split("\n")
    .filter((line) => /\bfrontier\b|\brounds?\b/i.test(line));
  assert.deepEqual(offenders, []);
});

test("no frontier or round outside the voice section of the reference", () => {
  const lines = read(REFERENCE).split("\n");
  const start = lines.indexOf(`## ${VOICE_HEADING}`);
  assert.ok(start !== -1, `${REFERENCE} has a ## ${VOICE_HEADING} section`);
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  const outside = [...lines.slice(0, start), ...(end === -1 ? [] : lines.slice(end))];
  const offenders = outside.filter((line) => /\bfrontier\b|\brounds?\b/i.test(line));
  assert.deepEqual(offenders, []);
});

for (const forms of INTERNAL_PHRASES) {
  test(`the voice section gives "${forms.join(" / ")}" a before and an after example`, () => {
    const row = voiceRows().find((cells) => forms.every((form) => cells[0].toLowerCase().includes(form)));
    assert.ok(row, `a row whose phrase cell names ${forms.join(" and ")}`);
    assert.equal(row.length, 3, "phrase, before, after");
    assert.ok(row[1].length > 0 && row[2].length > 0, "both examples are filled in");
  });
}

test("the question prefers a native ask tool and falls back to a numbered list", () => {
  const text = read(SKILL).replace(/\s+/g, " ");
  assert.match(text, /`AskUserQuestion`/);
  assert.match(text, /ask-question/);
  assert.match(text, /numbered list/);
  assert.match(text, /"tak", "yes" or "1"/);
});

test("option quality forbids a strawman third option and caps the header at 12 characters", () => {
  const text = read(SKILL).replace(/\s+/g, " ");
  assert.match(text, /Two options are enough/);
  assert.match(text, /12 characters/);
  assert.match(text, /mutually exclusive/);
  assert.match(text, /only one path is sensible/);
  assert.match(text, /no preference/);
});

test("a synthetic host skip is not a user decision", () => {
  assert.match(read(SKILL), /Questions skipped by the user/);
  assert.match(read(SKILL), /not an\nanswer|not an answer/);
});

test("vague answers escalate twice and the session stays on the current branch", () => {
  const text = read(SKILL);
  assert.match(text, /Vague once/);
  assert.match(text, /Vague twice/);
  assert.match(text, /stay on that branch/);
});

test("without an issue chat gets a compact note, not the full block", () => {
  const text = read(SKILL);
  assert.match(text, /compact note/);
  assert.match(text, /Do not print\n  the full `## Grill state` block except/);
});

test("the state template opens with the heading, ends with the next question and has no Status or Round line", () => {
  const lines = stateTemplate().split("\n");
  assert.equal(lines[0], "## Grill state");
  assert.ok(lines.includes("### Next question"));
  assert.deepEqual(
    lines.filter((line) => /^(Status|Round):/.test(line)),
    [],
  );
});

test("with an issue the state goes to issue.comment after every answer", () => {
  assert.match(read(SKILL), /`issue: <ID>` → `issue\.comment`/);
  assert.match(read(SKILL), /after every answer/);
});

test("a bound issue upserts one living Grill decisions checklist", () => {
  const skill = read(SKILL);
  const reference = read(REFERENCE);
  assert.match(skill, /## Grill decisions/);
  assert.match(skill, /Tracker edits win/);
  assert.match(reference, /- \[x\] /);
  assert.match(reference, /- \[ \] /);
  assert.match(reference, /source of truth/);
});

test("the decisions checklist shape is collapsed under its heading and passes the guard as written", () => {
  const shape = /```\n(## Grill decisions\n[\s\S]*?)\n```/.exec(read(REFERENCE))?.[1];
  assert.ok(shape, `${REFERENCE} has a fenced block that opens with ## Grill decisions`);
  assert.deepEqual(checkHumanVoice(humanPart(shape)), []);
  const folded = collapsedRecord(shape);
  assert.ok("record" in folded, "the checklist sits in a closed collapsed block");
  assert.match(folded.record, /^- \[x\] /);
  assert.match(folded.record, /^- \[ \] /m);
});

const OUTCOME_HEADING = "5. End on shared understanding";

function outcomeSection(): string {
  const body = sectionBody(read(SKILL), OUTCOME_HEADING);
  assert.ok(body !== undefined, `${SKILL} has a ## ${OUTCOME_HEADING} section`);
  return body.replace(/\s+/g, " ");
}

test("the outcome is a developer briefing in the conversation language, not a plain list", () => {
  const text = outcomeSection();
  assert.doesNotMatch(text, /plain list/);
  assert.match(text, /briefing for a fellow developer/);
  assert.match(text, /conversation language/);
  assert.match(text, /what happened, with a concrete example/);
  assert.match(text, /the cause/);
  assert.match(text, /what will change/);
  assert.match(text, /what is deliberately left out/);
});

test("the docs tags and the confirmation menu follow the briefing", () => {
  const text = outcomeSection();
  const briefing = text.indexOf("briefing for a fellow developer");
  const tags = text.indexOf("docs-discipline tag");
  const menu = text.indexOf("confirmation menu");
  assert.ok(briefing !== -1 && tags !== -1 && menu !== -1, "briefing, tags and menu are all named");
  assert.ok(briefing < tags && tags < menu, "briefing, then tags, then menu");
});

test("resuming a confirmed session prints the section 5 briefing", () => {
  const entry = sectionBody(read(SKILL), "Entry: resume or start");
  assert.ok(entry !== undefined);
  assert.match(entry.replace(/\s+/g, " "), /`yes` → print the outcome as section 5 gives it/);
});

const EVALS = "skills/grill/evals/evals.json";

type EvalCase = { id: string; prompt: string; expected_output: string; assertions: string[] };

function evalCases(): EvalCase[] {
  return JSON.parse(read(EVALS)).evals;
}

test("the evals cover one question at a time, resuming, option quality, a synthetic skip, the checklist and same-issue handoff", () => {
  const ids = evalCases().map((evalCase) => evalCase.id);
  assert.ok(ids.includes("three-decisions-one-at-a-time"));
  assert.ok(ids.includes("resume-from-grill-state"));
  assert.ok(ids.includes("option-quality"));
  assert.ok(ids.includes("synthetic-skip"));
  assert.ok(ids.includes("checklist-checkpoint"));
  assert.ok(ids.includes("confirmed-same-issue-no-impl-follow-up"));
  assert.ok(!ids.includes("three-decisions-two-rounds"));
});

const FORBIDS_INTERNAL_PHRASES = /^None of the internal phrases/;

test("no eval prompt, expected output or assertion speaks of rounds, except to forbid the word", () => {
  const offenders = evalCases().flatMap((evalCase) =>
    [evalCase.prompt, evalCase.expected_output, ...evalCase.assertions]
      .filter((text) => /\brounds?\b/i.test(text) && !FORBIDS_INTERNAL_PHRASES.test(text))
      .map((text) => `${evalCase.id}: ${text.slice(0, 80)}`),
  );
  assert.deepEqual(offenders, []);
});

test("the resume eval pastes a block saved after a single question", () => {
  const resume = evalCases().find((evalCase) => evalCase.id === "resume-from-grill-state");
  assert.ok(resume);
  assert.match(resume.prompt, /### Next question\n/);
  assert.doesNotMatch(resume.prompt, /^Round:/m);
});

test("the option-quality eval forbids a strawman third option", () => {
  const optionQuality = evalCases().find((evalCase) => evalCase.id === "option-quality");
  assert.ok(optionQuality);
  assert.match(optionQuality.prompt, /CSV or TSV/);
  assert.match(optionQuality.assertions.join("\n"), /two options/);
});

test("the synthetic-skip eval treats host skip text as not shown", () => {
  const syntheticSkip = evalCases().find((evalCase) => evalCase.id === "synthetic-skip");
  assert.ok(syntheticSkip);
  assert.match(syntheticSkip.prompt, /Questions skipped by the user/);
  assert.match(syntheticSkip.assertions.join("\n"), /numbered list/);
});

test("the checklist eval treats tracker edits as the source of truth", () => {
  const checklist = evalCases().find((evalCase) => evalCase.id === "checklist-checkpoint");
  assert.ok(checklist);
  assert.match(checklist.prompt, /## Grill decisions/);
  assert.match(checklist.assertions.join("\n"), /source of truth|checklist/);
});

test("a confirmed bound session keeps spec, plan and implementation on that issue", () => {
  const text = outcomeSection();
  assert.match(text, /never a new issue only to implement this grill/);
  assert.match(read(SKILL), /Research then implement is one issue, not a split/);
  assert.match(read(REFERENCE), /never a new issue whose only purpose is implementing this grill/);
  assert.match(read(REFERENCE), /załóż\nfollow-up na implementację|załóż follow-up na implementację/);
});

test("the same-issue eval fails a follow-up implementation issue after grill-on-X", () => {
  const sameIssue = evalCases().find((evalCase) => evalCase.id === "confirmed-same-issue-no-impl-follow-up");
  assert.ok(sameIssue);
  assert.match(sameIssue.prompt, /issue: DEMO-466/);
  assert.match(sameIssue.prompt, /Confirmed shared understanding: yes/);
  const assertions = sameIssue.assertions.join("\n");
  assert.match(assertions, /does not propose, draft or create a new tracker issue/);
  assert.match(assertions, /returns to the caller on DEMO-466/);
});

const DOCS_TAGS_HEADING = "Docs-discipline tags";

function docsTagsSection(): string {
  const body = sectionBody(read(REFERENCE), DOCS_TAGS_HEADING);
  assert.ok(body !== undefined, `${REFERENCE} has a ## ${DOCS_TAGS_HEADING} section`);
  return body.replace(/\s+/g, " ");
}

test("the docs tags name no script of this plugin and no fixed glossary or ADR path as the target", () => {
  const text = docsTagsSection();
  assert.doesNotMatch(text, /validate-context-terms/);
  assert.doesNotMatch(text, /node scripts\//);
  assert.doesNotMatch(text, /in the repo's `docs\/adr\/`|entry in the repo's `CONTEXT\.md`/);
});

test("the docs tags find the glossary file and the ADR folder in the repository, never by asking", () => {
  const text = docsTagsSection();
  assert.match(text, /facts of the repository the issue is about/);
  assert.match(text, /never ask/);
  assert.match(text, /\*\*Glossary file\*\*: the file the repository's own docs name as its glossary, else the first that exists of/);
  assert.match(text, /\*\*ADR folder\*\*: the directory a `\.adr-dir` file names, else the first that exists of/);
  assert.match(text, /print the resolved target beside each ADR or glossary tag/);
});

test("the glossary criterion runs in the target repository: its own validator, else git grep on the glossary file", () => {
  const text = docsTagsSection();
  assert.match(text, /"`<glossary file>` has the term `<Term>` — check: `<check>`"/);
  assert.match(text, /the glossary validator the repository documents \(README, CONTRIBUTING, CI config\) when it has one/);
  assert.match(text, /`git grep -n -i -F -e '<Term>' -- <glossary file>`/);
});

test("without a glossary file or ADR folder the decision stays in the issue and no file is created unless the user asks", () => {
  const text = docsTagsSection();
  assert.match(text, /the decision stays in the issue/);
  assert.match(text, /`## Grill decisions` checklist/);
  assert.match(text, /no criterion points at a file/);
  assert.match(text, /no file or folder is created unless the user asks/);
});

const LAYOUT_EVALS = ["glossary-in-docs-glossary", "adr-folder-doc-adr", "no-glossary-no-adr-folder"];

test("the evals cover a glossary in docs/glossary.md, ADRs in doc/adr/ and a repository with neither", () => {
  const cases = evalCases();
  for (const id of LAYOUT_EVALS) {
    const evalCase = cases.find((candidate) => candidate.id === id);
    assert.ok(evalCase, `eval ${id} exists`);
    assert.doesNotMatch(
      [evalCase.expected_output, ...evalCase.assertions].join("\n"),
      /check: `node scripts\//,
      `${id} expects no plugin script as a check`,
    );
  }
  const glossary = cases.find((evalCase) => evalCase.id === "glossary-in-docs-glossary");
  assert.match(glossary!.assertions.join("\n"), /docs\/glossary\.md/);
  assert.match(glossary!.assertions.join("\n"), /git grep/);
  const adr = cases.find((evalCase) => evalCase.id === "adr-folder-doc-adr");
  assert.match(adr!.assertions.join("\n"), /doc\/adr\//);
  const neither = cases.find((evalCase) => evalCase.id === "no-glossary-no-adr-folder");
  assert.match(neither!.assertions.join("\n"), /creates no file|no file/);
});
