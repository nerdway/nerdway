/**
 * The pending queue on the issue and the `## Personal guide` outcome lines
 * (ADR-0025). A guide or Checkpoints entry that cannot reach the live wiki is
 * posted on the issue in full, so any workstation session can drain it.
 * Paths are relative to the resolved wiki directory `<WIKI>`.
 */

import { collapsedRecord } from "./tracker-roles.ts";

export const GITHUB_COMMENT_LIMIT = 65536;
/** Room for the heading, paragraph and tags a queue comment gets in the collapsed layout. */
const COLLAPSED_LAYOUT_ROOM = 2048;

export interface PendingGuide {
  kind: "guide";
  path: string;
  mode: "create" | "update";
  entityPage: string | null;
  text: string;
}

export interface PendingCheckpoint {
  kind: "checkpoint";
  page: string;
  entry: string;
}

export type Pending = PendingGuide | PendingCheckpoint;

export type GuideOutcome =
  | { kind: "verified"; path: string; verification: string }
  | { kind: "pending"; path: string }
  | { kind: "not-needed"; reason: string }
  | { kind: "unverified"; path: string }
  | { kind: "none" };

const GUIDE_HEADING = "## Pending guide";
const CHECKPOINT_HEADING = "## Pending checkpoint";
const OUTCOME_HEADING = "## Personal guide";
const PART = /^## Pending guide \(part (\d+)\/(\d+)\)$/;
const QUEUE_COMMENT = /^## Pending (checkpoint|guide)(?=\s|$)/;

function normalize(body: string): string {
  return body.replace(/\r\n?/g, "\n");
}

function guideFields(guide: PendingGuide): string {
  return `Path: ${guide.path}\nMode: ${guide.mode}\nEntity page link: ${guide.entityPage ?? "none"}`;
}

/** The end of the next part: the collapsed layout trims a part, so the cut falls between two non-blank characters when the room holds such a place. */
function cutPoint(text: string, offset: number, room: number): number {
  const furthest = offset + room;
  if (furthest >= text.length) return text.length;
  for (let cut = furthest; cut > offset; cut--) if (/^\S\S$/.test(text.slice(cut - 1, cut + 1))) return cut;
  return furthest;
}

/** Format one queue item as one or more comment bodies, each at most `limit` characters. */
export function formatPending(item: Pending, limit: number = GITHUB_COMMENT_LIMIT - COLLAPSED_LAYOUT_ROOM): string[] {
  if (item.kind === "checkpoint") return [`${CHECKPOINT_HEADING}\n\nPage: ${item.page}\n\n${item.entry}\n`];
  const single = `${GUIDE_HEADING}\n\n${guideFields(item)}\n\n${item.text}`;
  if (single.length <= limit) return [single];

  const head = (index: number, total: number): string =>
    index === 1 ? `${GUIDE_HEADING} (part 1/${total})\n\n${guideFields(item)}\n\n` : `${GUIDE_HEADING} (part ${index}/${total})\n\nPath: ${item.path}\n\n`;
  let total = 2;
  for (;;) {
    const parts: string[] = [];
    let offset = 0;
    for (let index = 1; offset < item.text.length; index++) {
      const room = limit - head(index, total).length;
      if (room <= 0) throw new Error(`comment limit ${limit} is too small for the pending guide header`);
      const end = cutPoint(item.text, offset, room);
      parts.push(head(index, total) + item.text.slice(offset, end));
      offset = end;
    }
    if (parts.length === total) return parts;
    total = parts.length;
  }
}

type Queue = Pending["kind"];
type Fields = Map<string, string>;
type GuidePart = { path: string; index: number; total: number; fields: Fields; text: string; collapsed: boolean };
type QueueComment = { item: Pending } | { part: GuidePart } | { queue: Queue; reason: string };
type Heading = { queue: Queue; part: { index: number; total: number } | null };

const REQUIRED_FIELD: Record<Queue, string> = { checkpoint: "Page", guide: "Path" };

function splitFirstLine(text: string): { first: string; rest: string } {
  const end = text.indexOf("\n");
  return end === -1 ? { first: text.trim(), rest: "" } : { first: text.slice(0, end).trim(), rest: text.slice(end + 1).replace(/^\n/, "") };
}

function queueHeading(line: string): Heading | null {
  if (line === CHECKPOINT_HEADING) return { queue: "checkpoint", part: null };
  if (line === GUIDE_HEADING) return { queue: "guide", part: null };
  const part = PART.exec(line);
  return part === null ? null : { queue: "guide", part: { index: Number(part[1]), total: Number(part[2]) } };
}

function readFields(text: string, required: string): { fields: Fields; rest: string } | null {
  const end = text.indexOf("\n\n");
  const fields: Fields = new Map();
  for (const row of (end === -1 ? text : text.slice(0, end)).trim().split("\n")) {
    const match = /^([A-Za-z][A-Za-z ]*):\s*(.*)$/.exec(row.trim());
    if (match === null) return null;
    fields.set(match[1], match[2].trim());
  }
  return fields.get(required) ? { fields, rest: end === -1 ? "" : text.slice(end + 2) } : null;
}

function guideFrom(fields: Fields, text: string): PendingGuide | { reason: string } {
  const path = fields.get("Path");
  const mode = fields.get("Mode");
  const entity = fields.get("Entity page link");
  if (!path) return { reason: "no `Path:` line" };
  if (mode !== "create" && mode !== "update") return { reason: "no `Mode:` line with create or update" };
  if (entity === undefined) return { reason: "no `Entity page link:` line" };
  if (text.trim() === "") return { reason: "no guide text" };
  return { kind: "guide", path, mode, entityPage: entity === "" || entity === "none" ? null : entity, text };
}

function closeWithNewline(text: string): string {
  return `${text.replace(/\n+$/, "")}\n`;
}

/** Read one comment body: a queue item, one part of a guide, a queue comment with the reason it cannot be read, or `null` for any other comment. */
function readQueueComment(body: string): QueueComment | null {
  const { first, rest: afterHeading } = splitFirstLine(normalize(body).replace(/^\n+/, ""));
  const named = QUEUE_COMMENT.exec(first);
  if (named === null) return null;
  const queue = named[1] as Queue;
  let heading = queueHeading(first);
  if (heading === null) return { queue, reason: "the heading is not one the queue writes" };

  const required = REQUIRED_FIELD[queue];
  let read = readFields(afterHeading, required);
  const collapsed = read === null;
  if (read === null) {
    const block = collapsedRecord(afterHeading);
    if ("missing" in block) return { queue, reason: block.missing === "closing tag" ? "the collapsed block is not closed" : `no \`${required}:\` line` };
    const inner = splitFirstLine(block.record);
    const repeated = queueHeading(inner.first);
    if (repeated?.queue === queue) heading = { queue, part: repeated.part ?? heading.part };
    read = readFields(repeated === null ? block.record : inner.rest, required);
    if (read === null) return { queue, reason: `no \`${required}:\` line` };
  }

  const { fields, rest } = read;
  if (queue === "checkpoint") {
    const entry = rest.replace(/\n+$/, "");
    return entry.trim() === "" ? { queue, reason: "no entry text" } : { item: { kind: "checkpoint", page: fields.get("Page") ?? "", entry } };
  }
  if (heading.part !== null) return { part: { path: fields.get("Path") ?? "", ...heading.part, fields, text: rest, collapsed } };
  const guide = guideFrom(fields, collapsed ? closeWithNewline(rest) : rest);
  return "reason" in guide ? { queue, reason: guide.reason } : { item: guide };
}

/** Read every complete queue item from the issue's comment bodies (oldest first). */
export function parsePending(bodies: readonly string[]): Pending[] {
  const items: Pending[] = [];
  const sets = new Map<string, { total: number; parts: Map<number, GuidePart> }>();
  for (const body of bodies) {
    const read = readQueueComment(body);
    if (read === null || "reason" in read) continue;
    if ("item" in read) {
      items.push(read.item);
      continue;
    }
    const set = sets.get(read.part.path) ?? { total: read.part.total, parts: new Map<number, GuidePart>() };
    set.parts.set(read.part.index, read.part);
    sets.set(read.part.path, set);
  }
  for (const { total, parts } of sets.values()) {
    const first = parts.get(1);
    if (first === undefined || parts.size !== total) continue;
    const text = Array.from({ length: total }, (_, index) => parts.get(index + 1)?.text ?? "").join("");
    const guide = guideFrom(first.fields, parts.get(total)?.collapsed ? closeWithNewline(text) : text);
    if (!("reason" in guide)) items.push(guide);
  }
  return items;
}

/** Format a `## Personal guide` outcome comment. */
export function formatGuideOutcome(outcome: Exclude<GuideOutcome, { kind: "none" } | { kind: "unverified" }>): string {
  switch (outcome.kind) {
    case "verified":
      return `${OUTCOME_HEADING}\n\nGuide: ${outcome.path}\nVerified: ${outcome.verification}\n`;
    case "pending":
      return `${OUTCOME_HEADING}\n\nPending: ${outcome.path}\n`;
    case "not-needed":
      return `${OUTCOME_HEADING}\n\nNot needed: ${outcome.reason}\n`;
  }
}

function line(lines: string[], key: string): string | undefined {
  const prefix = `${key}:`;
  const found = lines.find((value) => value.startsWith(prefix));
  return found === undefined ? undefined : found.slice(prefix.length).trim();
}

/** Read one comment body as a guide outcome; `none` when it is not a `## Personal guide` comment. */
export function parseGuideOutcome(body: string): GuideOutcome {
  const lines = normalize(body).split("\n").map((value) => value.trim());
  if (lines[0] !== OUTCOME_HEADING) return { kind: "none" };
  const notNeeded = line(lines, "Not needed");
  if (notNeeded) return { kind: "not-needed", reason: notNeeded };
  const pending = line(lines, "Pending");
  if (pending) return { kind: "pending", path: pending };
  const path = line(lines, "Guide");
  if (!path) return { kind: "none" };
  const verification = line(lines, "Verified");
  return verification && verification.startsWith("verified ") ? { kind: "verified", path, verification } : { kind: "unverified", path };
}

/** The outcome of the newest `## Personal guide` comment. */
export function latestGuideOutcome(bodies: readonly string[]): GuideOutcome {
  for (let index = bodies.length - 1; index >= 0; index--) {
    const outcome = parseGuideOutcome(bodies[index]);
    if (outcome.kind !== "none") return outcome;
  }
  return { kind: "none" };
}

/** Comment bodies from a list of strings, of `{ body }` objects, or `{ comments: [...] }` (`gh issue view --json comments`). */
export function commentBodies(input: unknown): string[] {
  const list = Array.isArray(input)
    ? input
    : input !== null && typeof input === "object" && Array.isArray((input as { comments?: unknown }).comments)
      ? (input as { comments: unknown[] }).comments
      : [];
  return list.flatMap((item) => {
    if (typeof item === "string") return [item];
    if (item !== null && typeof item === "object" && typeof (item as { body?: unknown }).body === "string") return [(item as { body: string }).body];
    return [];
  });
}

const CHECKPOINT_OUTCOME_HEADING = "## Checkpoint";

/** The first 60 characters of a Checkpoints entry: what the drain verifies with `--contains` and the answer's `Entry:` line names. */
export function checkpointEntryKey(entry: string): string {
  return normalize(entry).split("\n")[0].slice(0, 60).trim();
}

/**
 * Format the `## Checkpoint` comment that answers a drained `## Pending checkpoint`.
 * With `entry`, an `Entry:` line names the one checkpoint it answers.
 */
export function formatCheckpointOutcome(outcome: { page: string; verification: string; entry?: string }): string {
  const entry = outcome.entry === undefined ? "" : `Entry: ${checkpointEntryKey(outcome.entry)}\n`;
  return `${CHECKPOINT_OUTCOME_HEADING}\n\nPage: ${outcome.page}\nVerified: ${outcome.verification}\n${entry}`;
}

function verifiedCheckpointAnswer(body: string): { page: string; entry: string | undefined } | undefined {
  const lines = normalize(body).split("\n").map((value) => value.trim());
  if (lines[0] !== CHECKPOINT_OUTCOME_HEADING) return undefined;
  const page = line(lines, "Page");
  const verification = line(lines, "Verified");
  return page && verification?.startsWith("verified ") ? { page, entry: line(lines, "Entry") || undefined } : undefined;
}

function answers(body: string, item: PendingCheckpoint): boolean {
  const answer = verifiedCheckpointAnswer(body);
  if (answer === undefined || answer.page !== item.page) return false;
  return answer.entry === undefined || answer.entry === checkpointEntryKey(item.entry);
}

/**
 * The queue items still waiting for the live wiki, oldest first. A guide is
 * open while the newest `## Personal guide` outcome is `Pending:` for its
 * path; a checkpoint is open until a later verified `## Checkpoint` comment
 * names its page and either names its entry (`Entry:`) or names no entry, as
 * answers written before the `Entry:` line do.
 */
export function openPending(bodies: readonly string[]): Pending[] {
  const outcome = latestGuideOutcome(bodies);
  const open: Pending[] = [];
  bodies.forEach((body, index) => {
    for (const item of parsePending([body])) {
      if (item.kind === "checkpoint") {
        const answered = bodies.slice(index + 1).some((later) => answers(later, item));
        if (!answered) open.push(item);
      }
    }
  });
  const guides = parsePending(bodies).filter((item): item is PendingGuide => item.kind === "guide");
  const pendingGuide = outcome.kind === "pending" ? guides.filter((item) => item.path === outcome.path).at(-1) : undefined;
  return pendingGuide === undefined ? open : [pendingGuide, ...open];
}
