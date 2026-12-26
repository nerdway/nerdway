import { readFileSync } from "node:fs";
import { join } from "node:path";

import { AXES, type Axis } from "./adapter-op.ts";
import { printedCall, resolveTarget, type Call, type TargetRequest } from "./adapter-target.ts";
import { trackerAdapterSources } from "./platform-read.ts";
import { renderStart } from "./skill-start.ts";
import type { FlowDef } from "../types/skill-budget.ts";
import type { GraphContract } from "../types/workflow-graph.ts";

export const EXAMPLE_ROOT = "/home/user/.claude/plugins/cache/nerdway/nerdway/1.0.0";
const EXAMPLE_WIKI = "/home/user/.config/nerdway/wiki";
const NATIVE_MAP = { backlog: "Backlog", todo: "Todo", "in-progress": "In Progress", "in-review": "In Review", done: "Done" };

export const EXAMPLE_PLATFORMS: Record<string, Record<string, unknown>> = {
  linear: { tracker: "linear", vcs: "github", linear: { team: "DEMO", project: "Web shop" }, github: { owner: "acme", repo: "widgets" } },
  github: { tracker: "github", vcs: "github", github: { owner: "acme", repo: "widgets", project: "1" }, statuses: { strategy: "native", map: NATIVE_MAP } },
  gitlab: { tracker: "gitlab", vcs: "gitlab", gitlab: { group: "acme/team", project: "widgets" } },
  ado: { tracker: "ado", vcs: "ado", ado: { org: "acme", project: "Web shop", team: "Core team", board: "Stories", workItemType: "User Story" } },
  jira: { tracker: "jira", vcs: "github", jira: { site: "acme.atlassian.net", project: "DEMO", issueType: "Task" }, github: { owner: "acme", repo: "widgets" } },
};

export type FlowCall = Call & { axis: Axis };

export function flowCalls(root: string, texts: string[], listed: string[]): FlowCall[] {
  const contract = JSON.parse(readFileSync(join(root, "workflow-graph.json"), "utf8")) as GraphContract;
  const known = AXES.flatMap((axis) => (contract.adapters?.[axis]?.operations ?? []).map(({ id }) => ({ axis, op: id })));
  const unknown = listed.find((call) => !call.includes(" --section ") && !known.some(({ op }) => op === call));
  if (unknown !== undefined) throw new Error(`unknown operation ${unknown}`);
  const sources = [...texts, ...listed.map((call) => `\`${call}\``)];
  const named = (axis: Axis, op: string) => sources.some((text) => [`\`${op}\``, `\`${op} --`, `\`${axis} ${op}`].some((form) => text.includes(form)));
  const sections = (axis: Axis) => [...new Set(sources.flatMap((text) => [...text.matchAll(new RegExp(`\`${axis} --section "([^"<]+)"`, "g"))].map((match) => match[1])))];
  return AXES.flatMap((axis) => [
    ...known.filter((call) => call.axis === axis && named(axis, call.op)),
    ...sections(axis).map((section) => ({ axis, section })),
  ]);
}

function exampleRequest(root: string, config: Record<string, unknown>, axis: Axis): TargetRequest {
  switch (axis) {
    case "trackers":
      return { axis, config, sources: trackerAdapterSources(root) };
    case "vcs":
      return { axis, config };
    case "hosts":
      return { axis, host: "claude-code" };
    case "vault":
      return { axis, vault: { enabled: true, exists: true } };
  }
}

export function printCall(root: string, config: Record<string, unknown>, call: FlowCall, withCli: boolean): string {
  const resolved = resolveTarget(exampleRequest(root, config, call.axis));
  if (!resolved.ok) throw new Error(resolved.error);
  const { target } = resolved;
  const printed = printedCall(readFileSync(join(root, "adapters", target.axis, `${target.adapter}.md`), "utf8"), target, call, withCli);
  return printed.ok ? printed.text : `error: ${printed.error}\n`;
}

export function flowPrints(root: string, flow: Pick<FlowDef, "id" | "platform" | "operations">, texts: string[]): string {
  const config = EXAMPLE_PLATFORMS[flow.platform ?? ""];
  if (config === undefined) throw new Error(`flow ${flow.id}: no example platform ${flow.platform}`);
  const start = renderStart({
    pluginRoot: EXAMPLE_ROOT,
    platform: { status: "found", value: config, errors: [], notices: [] },
    trackerAdapters: trackerAdapterSources(root),
    host: { id: "claude-code", assumed: false },
    vault: { status: "ok", path: EXAMPLE_WIKI, source: "default", exists: true, live: true, machine: "workstation", reason: "workstation", connector: null, enabled: true },
    extensions: [],
  });
  const axesWithCli = new Set<Axis>();
  const printed = flowCalls(root, texts, flow.operations ?? []).map((call) => {
    const first = "op" in call && !axesWithCli.has(call.axis);
    if (first) axesWithCli.add(call.axis);
    return printCall(root, config, call, first);
  });
  return [start, ...printed].join("");
}
