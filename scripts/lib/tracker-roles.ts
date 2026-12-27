export type TrackerMode = "single" | "dual";

export type TrackerRoles = { mode: TrackerMode; human: string; agent: string };

export const HUMAN_WRITES = ["report", "reply", "progress-note", "resolution"] as const;
export const AGENT_WRITES = [
  "plan",
  "plan-extension",
  "spec-change",
  "grill-state",
  "parked-question",
  "session-summary",
  "personal-guide",
  "pending-vault",
] as const;

export type HumanWrite = (typeof HUMAN_WRITES)[number];
export type AgentWrite = (typeof AGENT_WRITES)[number];
export type WriteKind = HumanWrite | AgentWrite;

export type WriteRoute = {
  issue: "human" | "agent";
  tracker: string;
  layout: "plain" | "collapsed";
  guard: "whole" | "human-part" | "none";
};

export const SKILL_WRITES: Readonly<Record<string, readonly WriteKind[]>> = {
  "issue-writer": ["report", "reply"],
  "issue-workflow": ["reply", "progress-note", "resolution", "plan", "spec-change", "grill-state", "session-summary", "personal-guide", "pending-vault"],
  "auto-issue-mode": ["progress-note", "resolution", "plan", "plan-extension", "session-summary", "personal-guide", "pending-vault"],
  "nerd-autopilot": ["report", "reply", "grill-state", "parked-question", "session-summary"],
  "issue-close": [],
};

export const MARKER_HEADINGS = [
  "## Implementation plan",
  "## Spec change",
  "## Grill state",
  "## Grill decisions",
  "## Parked issue",
  "## Session summary",
  "## Personal guide",
  "## Pending guide",
  "## Pending checkpoint",
  "## Checkpoint",
] as const;

export const PENDING_GUIDE_PART = /^## Pending guide \(part (\d+)\/(\d+)\)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function trackerRoles(config: unknown): TrackerRoles {
  const raw = isRecord(config) ? config : {};
  const human = typeof raw.tracker === "string" ? raw.tracker : "none";
  const agent = raw.agent_tracker;
  if (typeof agent !== "string" || agent === "none" || agent === human || human === "none") {
    return { mode: "single", human, agent: human };
  }
  return { mode: "dual", human, agent };
}

export function isHumanWrite(kind: WriteKind): kind is HumanWrite {
  return (HUMAN_WRITES as readonly string[]).includes(kind);
}

export function routeWrite(kind: WriteKind, roles: TrackerRoles): WriteRoute {
  if (kind === "report" && roles.mode === "single") return { issue: "human", tracker: roles.human, layout: "collapsed", guard: "human-part" };
  if (isHumanWrite(kind)) return { issue: "human", tracker: roles.human, layout: "plain", guard: "whole" };
  if (roles.mode === "dual") return { issue: "agent", tracker: roles.agent, layout: "plain", guard: "none" };
  return { issue: "human", tracker: roles.human, layout: "collapsed", guard: "human-part" };
}

export type OutgoingText = { author: "nerdway" | "person"; text: string; route?: WriteRoute };

export function guardTarget(write: OutgoingText): string | null {
  if (write.author !== "nerdway" || write.route === undefined) return null;
  if (write.route.guard === "none") return null;
  return write.route.guard === "whole" ? write.text : humanPart(write.text);
}

export function composeCollapsed(humanText: string, agentText: string, marker?: string): string {
  const head = marker === undefined ? [] : [marker, ""];
  return [...head, humanText.trim(), "", "<details>", "<summary>Details</summary>", "", agentText.trim(), "", "</details>", ""].join("\n");
}

function isMarkerHeading(line: string): boolean {
  return (MARKER_HEADINGS as readonly string[]).includes(line) || PENDING_GUIDE_PART.test(line);
}

export function humanPart(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 0 && isMarkerHeading(lines[0].trim())) lines.shift();
  const end = lines.findIndex((line) => line.trim().toLowerCase().startsWith("<details"));
  return (end === -1 ? lines : lines.slice(0, end)).join("\n").trim();
}

/** The record `composeCollapsed` folded away: up to the last closing tag, because the record may hold collapsed blocks of its own. */
export function collapsedRecord(text: string): { record: string } | { missing: "block" | "closing tag" } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const starts = (tag: string) => (line: string): boolean => line.trim().toLowerCase().startsWith(tag);
  const open = lines.findIndex(starts("<details"));
  if (open === -1) return { missing: "block" };
  const close = lines.findLastIndex(starts("</details>"));
  if (close <= open) return { missing: "closing tag" };
  const inside = lines.slice(open + 1, close);
  if (inside.length > 0 && starts("<summary")(inside[0])) inside.shift();
  return { record: inside.join("\n").replace(/^\n+|\n+$/g, "") };
}

export function statusTargets(roles: TrackerRoles): { source: string; mirror: string | null } {
  return { source: roles.human, mirror: roles.mode === "dual" ? roles.agent : null };
}
