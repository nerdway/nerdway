import assert from "node:assert/strict";
import { test } from "node:test";

import {
  commentBodies,
  formatCheckpointOutcome,
  openPending,
  formatGuideOutcome,
  formatPending,
  latestGuideOutcome,
  parseGuideOutcome,
  parsePending,
  type PendingCheckpoint,
  type PendingGuide,
} from "./pending-vault.ts";
import { composeCollapsed } from "./tracker-roles.ts";

const guide: PendingGuide = {
  kind: "guide",
  path: "guides/acme-app.md",
  mode: "create",
  entityPage: "github-com-acme-app",
  text: "# Acme app\n\n## Steps\n\n1. Run it.\n\nSource: https://github.com/acme/app/issues/7\n",
};

const checkpoint: PendingCheckpoint = {
  kind: "checkpoint",
  page: "entities/projects/github-com-acme-app.md",
  entry: "- 2026-11-23 #7: plan accepted; next: implement",
};

test("a pending guide round-trips through one comment", () => {
  const comments = formatPending(guide);
  assert.equal(comments.length, 1);
  assert.match(comments[0], /^## Pending guide\n\nPath: guides\/acme-app\.md\nMode: create\nEntity page link: github-com-acme-app\n\n# Acme app/);
  assert.deepEqual(parsePending(comments), [guide]);
});

test("a pending guide without an entity page writes `none` and parses back to null", () => {
  const comments = formatPending({ ...guide, entityPage: null, mode: "update" });
  assert.match(comments[0], /Entity page link: none\n/);
  assert.deepEqual(parsePending(comments), [{ ...guide, entityPage: null, mode: "update" }]);
});

test("a pending checkpoint round-trips", () => {
  const comments = formatPending(checkpoint);
  assert.equal(comments[0], `## Pending checkpoint\n\nPage: ${checkpoint.page}\n\n${checkpoint.entry}\n`);
  assert.deepEqual(parsePending(comments), [checkpoint]);
});

test("a guide over the comment limit is split into numbered parts and joined back in any order", () => {
  const text = `${"line of guide text\n".repeat(400)}Source: https://github.com/acme/app/issues/7\n`;
  const long: PendingGuide = { ...guide, text };
  const comments = formatPending(long, 2000);
  assert.ok(comments.length > 1);
  assert.ok(comments.every((comment) => comment.length <= 2000));
  assert.match(comments[0], /^## Pending guide \(part 1\/\d+\)\n/);
  assert.deepEqual(parsePending([...comments].reverse()), [long]);
});

test("an incomplete set of parts is not a pending guide", () => {
  const comments = formatPending({ ...guide, text: "x\n".repeat(3000) }, 2000);
  assert.deepEqual(parsePending(comments.slice(1)), []);
});

test("other comments and malformed queue comments are ignored", () => {
  assert.deepEqual(parsePending(["## Plan\n\nnothing", "## Pending guide\n\nMode: create\n\ntext"]), []);
});

test("guide outcomes format and parse: verified, pending, not needed", () => {
  const verified = { kind: "verified", path: "guides/acme-app.md", verification: "verified guides/acme-app.md 120 bytes sha256:0123456789ab 2026-11-23" } as const;
  const pending = { kind: "pending", path: "guides/acme-app.md" } as const;
  const notNeeded = { kind: "not-needed", reason: "internal refactor, nothing for a person to do" } as const;
  assert.equal(formatGuideOutcome(verified), `## Personal guide\n\nGuide: ${verified.path}\nVerified: ${verified.verification}\n`);
  for (const outcome of [verified, pending, notNeeded]) assert.deepEqual(parseGuideOutcome(formatGuideOutcome(outcome)), outcome);
});

test("a guide line without Verified is not a verified outcome", () => {
  assert.deepEqual(parseGuideOutcome("## Personal guide\n\nGuide: guides/a.md\n"), { kind: "unverified", path: "guides/a.md" });
  assert.deepEqual(parseGuideOutcome("## Personal guide\n\nsomething else\n"), { kind: "none" });
  assert.deepEqual(parseGuideOutcome("## Plan\n\nGuide: guides/a.md\nVerified: x\n"), { kind: "none" });
});

test("the newest Personal guide comment decides, so a drained guide reads verified", () => {
  const comments = [
    formatGuideOutcome({ kind: "pending", path: "guides/a.md" }),
    "## Review\n\nok",
    formatGuideOutcome({ kind: "verified", path: "guides/a.md", verification: "verified guides/a.md 1 bytes sha256:000000000000 2026-11-23" }),
  ];
  assert.equal(latestGuideOutcome(comments).kind, "verified");
  assert.equal(latestGuideOutcome(["## Review\n\nok"]).kind, "none");
});

test("commentBodies reads strings, objects with body, and the gh issue view shape", () => {
  assert.deepEqual(commentBodies(["a"]), ["a"]);
  assert.deepEqual(commentBodies([{ body: "b" }, { other: 1 }]), ["b"]);
  assert.deepEqual(commentBodies({ comments: [{ body: "c" }] }), ["c"]);
  assert.deepEqual(commentBodies(null), []);
});

test("openPending keeps a guide until a verified outcome follows and a checkpoint until a verified Checkpoint comment follows", () => {
  const verifiedLine = "verified guides/acme-app.md 1 bytes sha256:000000000000 2026-11-23";
  const queuedGuide = [...formatPending(guide), formatGuideOutcome({ kind: "pending", path: guide.path })];
  const queuedCheckpoint = formatPending(checkpoint);
  assert.deepEqual(openPending([...queuedGuide, ...queuedCheckpoint]), [guide, checkpoint]);

  const drainedGuide = [...queuedGuide, formatGuideOutcome({ kind: "verified", path: guide.path, verification: verifiedLine })];
  assert.deepEqual(openPending([...drainedGuide, ...queuedCheckpoint]), [checkpoint]);

  const answered = formatCheckpointOutcome({ page: checkpoint.page, verification: "verified entities/projects/github-com-acme-app.md 9 bytes sha256:111111111111 2026-11-23" });
  assert.match(answered, /^## Checkpoint\n\nPage: entities\/projects\/github-com-acme-app\.md\nVerified: verified /);
  assert.deepEqual(openPending([...drainedGuide, ...queuedCheckpoint, answered]), []);
  assert.deepEqual(openPending([answered, ...queuedCheckpoint]), [checkpoint]);
});

test("a Checkpoint answer with an Entry line answers only the checkpoint it names", () => {
  const verification = "verified entities/projects/github-com-acme-app.md 9 bytes sha256:111111111111 2026-12-18";
  const first: PendingCheckpoint = { ...checkpoint, entry: "- 2026-12-01 — #7 · in-review · 7-acme @ abc1234 — next: merge the pull request" };
  const second: PendingCheckpoint = { ...checkpoint, entry: "- 2026-12-02 — #7 · done · main @ def5678 — next: none" };
  const queued = [...formatPending(first), ...formatPending(second)];

  const answerFirst = formatCheckpointOutcome({ page: checkpoint.page, verification, entry: first.entry });
  assert.equal(answerFirst, `## Checkpoint\n\nPage: ${checkpoint.page}\nVerified: ${verification}\nEntry: ${first.entry.slice(0, 60)} sha256:df25f5efa1b1\n`);
  assert.deepEqual(openPending([...queued, answerFirst]), [second]);

  const answerSecond = formatCheckpointOutcome({ page: checkpoint.page, verification, entry: second.entry });
  assert.deepEqual(openPending([...queued, answerSecond, answerFirst]), []);
});

test("a Checkpoint answer without an Entry line still answers every earlier checkpoint of its page", () => {
  const verification = "verified entities/projects/github-com-acme-app.md 9 bytes sha256:111111111111 2026-12-18";
  const other: PendingCheckpoint = { ...checkpoint, entry: "- 2026-12-02 — #7 · done · main @ def5678 — next: none" };
  const elsewhere: PendingCheckpoint = { kind: "checkpoint", page: "entities/projects/github-com-acme-api.md", entry: "- 2026-12-02 — #9 · done · main @ 0a1b2c3 — next: none" };
  const legacy = `## Checkpoint\n\nPage: ${checkpoint.page}\nVerified: ${verification}\n`;
  assert.deepEqual(formatCheckpointOutcome({ page: checkpoint.page, verification }), legacy);
  assert.deepEqual(openPending([...formatPending(checkpoint), ...formatPending(other), ...formatPending(elsewhere), legacy]), [elsewhere]);
});

test("an Entry line names the whole entry by its digest, so a second drain finds nothing to write", () => {
  const verification = "verified entities/projects/github-com-acme-app.md 9 bytes sha256:111111111111 2026-12-18";
  const long: PendingCheckpoint = { ...checkpoint, entry: `- 2026-12-02 — #7 · done · main @ def5678 — next: ${"a long follow-up ".repeat(8)}` };
  const answer = formatCheckpointOutcome({ page: long.page, verification, entry: long.entry });
  assert.equal(answer.split("\n")[4], `Entry: ${long.entry.slice(0, 60)} sha256:291bd7de2d6c`);
  const afterFirstDrain = [...formatPending(long), answer];
  assert.deepEqual(openPending(afterFirstDrain), []);
  assert.deepEqual(openPending(afterFirstDrain), []);
  const unverified = `## Checkpoint\n\nPage: ${long.page}\nVerified: written\nEntry: ${long.entry.slice(0, 60)}\n`;
  assert.deepEqual(openPending([...formatPending(long), unverified]), [long]);
});

test("comments read from a closed issue list its queued checkpoint until the answer names it", () => {
  const verification = "verified entities/projects/github-com-acme-app.md 9 bytes sha256:111111111111 2026-12-18";
  const closed = { number: 7, state: "CLOSED", comments: [{ body: "## Implementation plan\n\n..." }, ...formatPending(checkpoint).map((body) => ({ body }))] };
  assert.deepEqual(openPending(commentBodies(closed)), [checkpoint]);
  const answered = { ...closed, comments: [...closed.comments, { body: formatCheckpointOutcome({ page: checkpoint.page, verification, entry: checkpoint.entry }) }] };
  assert.deepEqual(openPending(commentBodies(answered)), []);
});

const FOOTER = "\n\n---\n_Generated by a tool_\n";

test("a checkpoint in the collapsed layout is open", () => {
  const record = `Page: ${checkpoint.page}\n\n${checkpoint.entry}`;
  for (const paragraph of ["A wiki entry waits here.", "Queued for the wiki: no connector here"]) {
    const body = composeCollapsed(paragraph, record, "## Pending checkpoint");
    assert.deepEqual(openPending([body]), [checkpoint], paragraph);
    assert.deepEqual(openPending([body.replace(/\n/g, "\r\n")]), [checkpoint], "CRLF");
    assert.deepEqual(openPending([body + FOOTER]), [checkpoint], "a signature after the block");
  }
  const pastedWhole = composeCollapsed("A wiki entry waits here.", formatPending(checkpoint)[0], "## Pending checkpoint");
  assert.deepEqual(openPending([pastedWhole]), [checkpoint]);
});

function collapse(body: string, paragraph = "A guide waits here for the wiki."): string {
  const [heading, , ...record] = body.split("\n");
  return composeCollapsed(paragraph, record.join("\n"), heading);
}

test("a guide in the collapsed layout keeps its text", () => {
  const nested = { ...guide, text: "# Acme\n\n<details>\n<summary>Logs</summary>\n\nlog\n\n</details>\n\nSource: https://github.com/acme/app/issues/7\n" };
  const pending = formatGuideOutcome({ kind: "pending", path: guide.path });
  for (const queued of [guide, nested]) {
    const [body] = formatPending(queued);
    assert.deepEqual(openPending([collapse(body), pending]), [queued]);
    assert.deepEqual(openPending([collapse(body) + FOOTER, pending]), [queued]);
    assert.deepEqual(openPending([composeCollapsed("A guide waits.", body, "## Pending guide"), pending]), [queued], "pasted whole");
  }
});

test("collapsed guide parts join back unchanged, in any order", () => {
  const long: PendingGuide = { ...guide, text: `${"some words on a line\n\n".repeat(300)}The end.\n` };
  for (let limit = 500; limit < 540; limit++) {
    const parts = formatPending(long, limit);
    assert.ok(parts.length > 1 && parts.every((part) => part.length <= limit));
    assert.deepEqual(parsePending(parts.map((part) => collapse(part)).reverse()), [long], `limit ${limit}`);
    assert.deepEqual(parsePending(parts.map((part) => composeCollapsed("A part.", part, "## Pending guide"))), [long], `pasted whole, limit ${limit}`);
  }
});

test("a guide without any place for a safe cut is still split", () => {
  const blank: PendingGuide = { ...guide, text: `a${" ".repeat(3000)}b\n` };
  assert.deepEqual(parsePending(formatPending(blank, 1000)), [blank]);
});

test("a formatted part leaves room for the collapsed wrapper below the comment limit", () => {
  const parts = formatPending({ ...guide, text: "x".repeat(200_000) });
  for (const part of parts) assert.ok(collapse(part, "y".repeat(500)).length <= 65_536);
  assert.equal(formatPending({ ...guide, text: "x".repeat(65_300) }).length, 2);
});

test("a pending checkpoint without a Page line is reported, not skipped", () => {
  const entry = "- 2026-12-20 — #7 · todo · acme/seven @ abc1234 — next: implement";
  const noPage = `## Pending checkpoint\n\n${entry}\n\n\n---\n_Generated by a tool_`;
  const answer = formatCheckpointOutcome({ page: checkpoint.page, verification: "verified x" });
  assert.deepEqual(openPending(["## Plan\n\nnothing", noPage, ...formatPending(checkpoint)]), [
    checkpoint,
    { kind: "unreadable", queue: "checkpoint", comment: 2, reason: "no `Page:` line" },
  ]);
  assert.equal(openPending([noPage, answer]).length, 1, "an answer for a page does not close an entry nobody could read");
  assert.deepEqual(parsePending([noPage]), []);
});

test("every unreadable queue comment carries its reason", () => {
  const page = `Page: ${checkpoint.page}`;
  const reasons = (body: string) => openPending([body]).map((item) => (item.kind === "unreadable" ? item.reason : item.kind));
  assert.deepEqual(reasons(`## Pending checkpoint\n\n${page}\n`), ["no entry text"]);
  assert.deepEqual(reasons(`## Pending checkpoint\n\nWaits.\n\n<details>\n<summary>Details</summary>\n\n${page}\n\n${checkpoint.entry}`), ["the collapsed block is not closed"]);
  assert.deepEqual(reasons(composeCollapsed("Waits.", checkpoint.entry, "## Pending checkpoint")), ["no `Page:` line"]);
  assert.deepEqual(reasons("## Pending checkpoint (part 1/2)\n\nx"), ["the heading is not one the queue writes"]);
  assert.deepEqual(reasons("## Pending guide\n\nMode: create\n\ntext"), ["no `Path:` line"]);
  assert.deepEqual(reasons("## Pending guide\n\nPath: guides/a.md\nEntity page link: none\n\ntext"), ["no `Mode:` line with create or update"]);
  assert.deepEqual(reasons("## Pending guide\n\nPath: guides/a.md\nMode: create\n\ntext"), ["no `Entity page link:` line"]);
  assert.deepEqual(reasons("## Pending guide\n\nPath: guides/a.md\nMode: create\nEntity page link: none\n"), ["no guide text"]);
  for (const part of ["1/9999999999", "3/2", "0/2"]) {
    assert.deepEqual(reasons(`## Pending guide (part ${part})\n\nPath: guides/a.md\n\nx`), ["the heading is not one the queue writes"], part);
  }
  assert.deepEqual(reasons("## Pending guidelines\n\ntext"), []);
  assert.deepEqual(reasons("## Pending"), []);
});

test("an unreadable guide is reported until its outcome closes it", () => {
  const broken = "## Pending guide\n\nA guide waits.\n";
  const report = { kind: "unreadable", queue: "guide", comment: 1, reason: "no `Path:` line" };
  const pending = formatGuideOutcome({ kind: "pending", path: guide.path });
  const closing = [
    formatGuideOutcome({ kind: "verified", path: guide.path, verification: "verified guides/acme-app.md 1 bytes sha256:000000000000 2026-12-22" }),
    formatGuideOutcome({ kind: "not-needed", reason: "internal" }),
  ];
  assert.deepEqual(openPending([broken, pending]), [report]);
  for (const outcome of closing) {
    assert.deepEqual(openPending([broken, pending, outcome]), []);
    assert.deepEqual(openPending([outcome, broken]), [{ ...report, comment: 2 }]);
  }
});

test("an incomplete set of guide parts is reported once, with the missing parts", () => {
  const parts = formatPending({ ...guide, text: "word ".repeat(600) }, 1000);
  assert.equal(parts.length, 4);
  const pending = formatGuideOutcome({ kind: "pending", path: guide.path });
  assert.deepEqual(openPending(["## Plan\n\nx", parts[1], parts[3], pending]), [
    { kind: "unreadable", queue: "guide", comment: 2, reason: "missing parts 1, 3 of 4 of guides/acme-app.md" },
  ]);
  const whole = formatPending({ ...guide, text: "short\n" });
  assert.deepEqual(openPending([parts[1], ...whole, pending]), [{ ...guide, text: "short\n" }], "a complete copy queued later replaces the torn set");
  const longer = formatPending({ ...guide, text: `${"word ".repeat(900)}end\n` }, 1000);
  assert.deepEqual(openPending([parts[0], ...longer, pending]), [{ ...guide, text: `${"word ".repeat(900)}end\n` }], "a set with another total is another set");
  const noMode = ["## Pending guide (part 1/2)\n\nPath: guides/a.md\n\nx", "## Pending guide (part 2/2)\n\nPath: guides/a.md\n\ny"];
  assert.deepEqual(openPending(noMode), [{ kind: "unreadable", queue: "guide", comment: 1, reason: "no `Mode:` line with create or update" }]);
});

const SHARED = "- 2026-12-20 — #7 · in-progress · 7-acme-a-long-branch-name @ abc1234 — next: ";

test("an answer with a 60-character Entry line still closes its entry", () => {
  const review: PendingCheckpoint = { ...checkpoint, entry: `${SHARED}review` };
  const posted = (entry: string) => `## Checkpoint\n\nPage: ${checkpoint.page}\nVerified: verified x 1 bytes sha256:000000000000 2026-12-20\nEntry: ${entry}\n`;
  assert.deepEqual(openPending([...formatPending(review), posted("- 2026-12-20 — #7 · in-progress · 7-acme-a-long-branch-name")]), []);
  assert.deepEqual(openPending([...formatPending(checkpoint), posted("- 2026-11-23 #7: plan accepted; next: implement")]), []);
  assert.deepEqual(openPending([...formatPending(checkpoint), posted("- 2026-11-23 #7: plan accepted")]), [checkpoint]);
});

test("a Checkpoint answer in the collapsed layout still closes the entry it names", () => {
  const other: PendingCheckpoint = { ...checkpoint, entry: "- 2026-11-24 #7: merged; next: release" };
  const verification = "verified entities/projects/github-com-acme-app.md 9 bytes sha256:111111111111 2026-11-24";
  const [heading, ...record] = formatCheckpointOutcome({ page: checkpoint.page, verification, entry: checkpoint.entry }).split("\n");
  const folded = composeCollapsed("The queued entry is written now.", record.join("\n"), heading);
  assert.deepEqual(openPending([...formatPending(checkpoint), ...formatPending(other), folded]), [other]);
});

test("one answer closes one of two entries that share 60 characters", () => {
  const verification = "verified x 1 bytes sha256:000000000000 2026-12-22";
  const review: PendingCheckpoint = { ...checkpoint, entry: `${SHARED}review` };
  const merge: PendingCheckpoint = { ...checkpoint, entry: `${SHARED}merge` };
  const queued = [...formatPending(review), ...formatPending(merge)];
  const answer = formatCheckpointOutcome({ page: checkpoint.page, verification, entry: review.entry });
  assert.equal(answer.split("\n")[4], "Entry: - 2026-12-20 — #7 · in-progress · 7-acme-a-long-branch-name sha256:826c934a8a34");
  assert.deepEqual(openPending([...queued, answer]), [merge]);
  assert.deepEqual(openPending([...queued, answer, formatCheckpointOutcome({ page: checkpoint.page, verification, entry: merge.entry })]), []);
  const signed = `## Pending checkpoint\n\nPage: ${review.page}\n\n${review.entry}${FOOTER}`;
  assert.deepEqual(openPending([signed, answer]), [], "a signature below the entry does not change what the answer names");
});

test("an incomplete newer update of a guide is reported and holds back the older text", () => {
  const pending = formatGuideOutcome({ kind: "pending", path: guide.path });
  const old = { ...guide, text: "old\n" };
  const oldParts = formatPending({ ...guide, text: `${"old ".repeat(600)}end\n` }, 1000);
  const newParts = formatPending({ ...guide, text: `${"new ".repeat(600)}end\n` }, 1000);
  assert.equal(oldParts.length, newParts.length);
  const total = newParts.length;
  const missing = Array.from({ length: total - 1 }, (_, at) => at + 2).join(", ");
  const report = (comment: number) => ({ kind: "unreadable", queue: "guide", comment, reason: `missing parts ${missing} of ${total} of ${guide.path}` });
  assert.deepEqual(openPending([...formatPending(old), pending, newParts[0], pending]), [report(3)]);
  assert.deepEqual(openPending([...oldParts, pending, newParts[0], pending]), [report(total + 2)], "parts of two versions are never joined");
  const noMode = `## Pending guide\n\nPath: ${guide.path}\n\nnew`;
  assert.deepEqual(openPending([...formatPending(old), pending, noMode, pending]).map((item) => item.kind), ["unreadable"]);
});

test("the newest complete copy of a guide wins, whole or in parts, also after a torn one", () => {
  const pending = formatGuideOutcome({ kind: "pending", path: guide.path });
  const fresh = { ...guide, text: `${"new ".repeat(600)}end\n` };
  const parts = formatPending(fresh, 1000);
  assert.deepEqual(openPending([parts[0], parts[2], ...parts, pending]), [fresh]);
  assert.deepEqual(openPending([parts[0], ...parts.slice(2), parts[1], pending]), [fresh], "a missing part posted later completes the set");
  assert.deepEqual(openPending([...parts, pending, ...formatPending(guide), pending]), [guide]);
});

test("loose parts of two versions are reported, never joined", () => {
  const pending = formatGuideOutcome({ kind: "pending", path: guide.path });
  const [old, fresh] = ["old ", "new "].map((word) => formatPending({ ...guide, text: `${word.repeat(600)}end\n` }, 1000));
  const rest = fresh.slice(1).reverse();
  assert.deepEqual(openPending([old[0], fresh[0], ...rest, pending]), [
    { kind: "unreadable", queue: "guide", comment: 1, reason: `parts of more than one version of ${guide.path}` },
  ]);
  assert.deepEqual(openPending([fresh[0], fresh[0], ...rest, pending]).map((item) => item.kind), ["guide"], "the same part twice is no conflict");
});

test("a queue comment whose field line runs into the text gets that reason", () => {
  const reason = "the `Page:` line is not at the top in a paragraph of field lines only";
  for (const body of [
    `## Pending checkpoint\n\nPage: ${checkpoint.page}\n${checkpoint.entry}\n`,
    composeCollapsed("Waits.", `Page: ${checkpoint.page}\n${checkpoint.entry}`, "## Pending checkpoint"),
  ]) assert.deepEqual(openPending([body]), [{ kind: "unreadable", queue: "checkpoint", comment: 1, reason }]);
});
