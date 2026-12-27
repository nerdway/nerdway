import { readFileSync } from "node:fs";
import { join } from "node:path";

import { AXES, forStrategy, parseAdapter, resolveOperation, strategiesOf, type Axis, type Resolution } from "./adapter-op.ts";
import { adapterValues, fillValues, type AdapterValues, type Filled } from "./adapter-values.ts";
import type { HostId } from "./host-detect.ts";
import { trackerRoles } from "./tracker-roles.ts";
import { adapterStatuses, type PlatformRead, type StatusBlock } from "../types/platform-config.ts";
import { sectionBody, type GraphContract } from "../types/workflow-graph.ts";

export type Role = "human" | "agent";
export const TIERS = ["file", "mcp"] as const;
export type Tier = (typeof TIERS)[number];

export type TargetRequest =
  | { axis: "trackers"; config: Record<string, unknown>; sources: ReadonlyMap<string, string>; role?: Role; issueRepo?: string; originHost?: string }
  | { axis: "vcs"; config: Record<string, unknown> }
  | { axis: "hosts"; host: HostId }
  | { axis: "vault"; vault: { enabled: boolean; exists: boolean }; tier?: Tier };

export interface Target {
  axis: Axis;
  adapter: string;
  statuses?: StatusBlock;
  values: AdapterValues;
}

export type TargetResult = { ok: true; target: Target } | { ok: false; error: string };

const NOTHING_TO_FILL: AdapterValues = { values: new Map(), problems: new Map() };
const EXPLAINS_PLACEHOLDERS = "Issue ID";

export function axesOf(pluginRoot: string, op: string): Axis[] {
  const contract = JSON.parse(readFileSync(join(pluginRoot, "workflow-graph.json"), "utf8")) as GraphContract;
  return AXES.filter((axis) => contract.adapters?.[axis]?.operations.some((operation) => operation.id === op));
}

export function effectiveStatuses(config: Record<string, unknown>, sources: ReadonlyMap<string, string>, role: Role = "human"): StatusBlock | undefined {
  const roles = trackerRoles(config);
  const ownsStatuses = role === "human" || roles.mode === "single";
  return ownsStatuses && config.statuses !== undefined ? (config.statuses as StatusBlock) : adapterStatuses(sources.get(roles[role]));
}

export function resolveTarget(request: TargetRequest): TargetResult {
  switch (request.axis) {
    case "trackers": {
      const { config, sources, role = "human", originHost, issueRepo } = request;
      const adapter = trackerRoles(config)[role];
      if (adapter === "none") return { ok: false, error: "the platform config says tracker: none, so there is no tracker operation to run" };
      const statuses = effectiveStatuses(config, sources, role);
      return { ok: true, target: { axis: "trackers", adapter, statuses, values: adapterValues({ axis: "trackers", adapter, config, map: statuses?.map, originHost, issueRepo }) } };
    }
    case "vcs": {
      const adapter = String(request.config.vcs);
      return { ok: true, target: { axis: "vcs", adapter, values: adapterValues({ axis: "vcs", adapter, config: request.config }) } };
    }
    case "hosts":
      return { ok: true, target: { axis: "hosts", adapter: request.host, values: NOTHING_TO_FILL } };
    case "vault": {
      if (!request.vault.enabled) return { ok: false, error: "the wiki is off, so there is no vault operation to run" };
      return { ok: true, target: { axis: "vault", adapter: request.tier ?? (request.vault.exists ? "file" : "mcp"), values: NOTHING_TO_FILL } };
    }
  }
}

function withNotes({ text, notFilled }: Filled): string {
  if (notFilled.length === 0) return text;
  return `${notFilled.map((line) => `Not filled: ${line}`).join("\n")}\n\n${text}`;
}

export function renderOperation(source: string, target: Target, op: string, options: { withCli: boolean }): Resolution {
  const adapter = parseAdapter(source);
  if (adapter === undefined) return { ok: false, error: "no ## Operations section" };
  const { axis, statuses, values } = target;
  const result = resolveOperation(adapter, op, { ...options, axis, strategy: statuses?.strategy });
  if (!result.ok) return result;
  const phases = Object.keys(statuses?.map ?? {}).map((phase) => `${phase} \`<map.${phase}>\``);
  const strategy = statuses !== undefined && result.dependsOnPhase ? `Status strategy \`${statuses.strategy}\`: ${phases.join(", ")}.\n\n` : "";
  return { ...result, text: withNotes(fillValues(`${strategy}${result.text}`, values)) };
}

export function renderSection(source: string, target: Target, heading: string): string | undefined {
  const body = sectionBody(source, heading);
  if (body === undefined) return undefined;
  const strategy = target.statuses?.strategy;
  const printed = strategy === undefined ? body : forStrategy(body, strategiesOf(source), strategy);
  const text = `## ${heading}\n${printed.trimEnd()}\n`;
  return heading === EXPLAINS_PLACEHOLDERS ? text : withNotes(fillValues(text, target.values));
}

export type Call = { op: string } | { section: string };

export function printedCall(source: string, target: Target, call: Call, withCli: boolean): { ok: true; text: string } | { ok: false; error: string } {
  const where = `adapters/${target.axis}/${target.adapter}.md`;
  if ("section" in call) {
    const text = renderSection(source, target, call.section);
    return text === undefined ? { ok: false, error: `${where} has no ## ${call.section} section` } : { ok: true, text: `<!-- ${where} · ## ${call.section} -->\n${text}` };
  }
  const result = renderOperation(source, target, call.op, { withCli });
  return result.ok ? { ok: true, text: `<!-- ${where} · ${call.op} -->\n${result.text}` } : { ok: false, error: `${where}: ${result.error}` };
}

export interface PlatformProblem {
  exit: 3 | 4 | 5;
  state: string;
  summary: string;
  next: string;
  errors: string[];
}

export function platformProblem(read: Exclude<PlatformRead, { status: "found" }>, pluginRoot: string): PlatformProblem {
  switch (read.status) {
    case "absent":
      return { exit: 3, state: "not configured", summary: "no platform configured", next: "run `/determine-platform`", errors: [] };
    case "invalid":
      return { exit: 4, state: "invalid", summary: "invalid platform config", next: "run `/determine-platform` to fix it", errors: read.errors };
    case "migration-needed":
      return {
        exit: 5,
        state: "needs a decision",
        summary: "a leftover ## Platform section needs a decision",
        next: `ask the user to keep the user config, take the repo values or merge, then run \`node "${join(pluginRoot, "scripts", "validate-platform-config.ts")}" --resolve keep-user|take-repo|merge "$(git rev-parse --show-toplevel)"\``,
        errors: read.errors,
      };
  }
}
