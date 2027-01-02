import { join } from "node:path";

import { effectiveStatuses, platformProblem } from "./adapter-target.ts";
import { detectHost, type HostId } from "./host-detect.ts";
import { mergeMethodOf } from "./merge-method.ts";
import type { ResolveVaultResult } from "./nerdway-config.ts";
import { trackerRoles } from "./tracker-roles.ts";
import type { PlatformRead } from "../types/platform-config.ts";

export interface StartHost {
  id: HostId;
  assumed: boolean;
}

export interface StartFacts {
  pluginRoot: string;
  platform: PlatformRead;
  trackerAdapters: ReadonlyMap<string, string>;
  host: StartHost;
  vault: ResolveVaultResult;
  extensions: string[];
}

const LINE_BREAKS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;
const HAS_OTHER_REPOSITORIES = ["github", "gitlab"];

const onOneLine = (text: string): string => text.replace(LINE_BREAKS, " ");

export function startHost(env: NodeJS.ProcessEnv, askTool: string | undefined): StartHost {
  const tools = askTool === undefined ? [] : [askTool];
  const id = detectHost({ env, tools });
  const weakestSignalWins = detectHost({ env, tools: [...tools, "AskQuestion"] }) === "cursor";
  return { id, assumed: id === "claude-code" && weakestSignalWins };
}

function vaultAdapter(vault: ResolveVaultResult): "file" | "mcp" | undefined {
  if (vault.status === "invalid" || !vault.enabled) return undefined;
  if (vault.exists) return "file";
  return vault.connector === null ? undefined : "mcp";
}

function vaultLine(vault: ResolveVaultResult, pluginRoot: string): string {
  if (vault.status === "invalid") return "none, invalid wiki config";
  if (!vault.enabled) return "none, wiki off";
  const connector = vault.connector === null ? undefined : JSON.stringify(vault.connector);
  if (vault.exists) {
    const writes = vault.live || connector === undefined ? "" : `, writes through connector ${connector} when it is connected`;
    return `file, ${onOneLine(vault.path)}, ${vault.live ? "live" : "copy"}${writes}`;
  }
  if (connector !== undefined) return `mcp if connector ${connector} is connected, else none`;
  return `no directory, probe for a connector as \`## Tier\` of ${join(pluginRoot, "adapters", "vault", "mcp.md")} says`;
}

function platformLines({ platform, pluginRoot, trackerAdapters, vault }: StartFacts): string[] {
  if (platform.status !== "found") {
    const problem = platformProblem(platform, pluginRoot);
    return [`platform: ${problem.state}, ${problem.next}`, ...problem.errors.map((error) => `  - ${onOneLine(error)}`), "roles: unknown", "merge: unknown"];
  }
  const config = platform.value;
  const roles = trackerRoles(config);
  const adapter = (axis: string, name: string | undefined) => (name === undefined || name === "none" ? null : join(pluginRoot, "adapters", axis, `${name}.md`));
  const used = [...new Set([roles.human, roles.agent, String(config.vcs)])];
  const value = {
    tracker: config.tracker,
    ...(roles.mode === "dual" ? { agent_tracker: roles.agent } : {}),
    vcs: config.vcs,
    ...Object.fromEntries(used.filter((name) => config[name] !== undefined).map((name) => [name, config[name]])),
    statuses: effectiveStatuses(config, trackerAdapters),
    adapters: { tracker: adapter("trackers", roles.human), vcs: adapter("vcs", String(config.vcs)), vault: adapter("vault", vaultAdapter(vault)) },
  };
  const issueRepo = [roles.human, roles.agent].some((name) => HAS_OTHER_REPOSITORIES.includes(name)) ? "; for an issue in another repository add `--issue-repo <owner>/<repo>` to its operations" : "";
  const named = roles.mode === "dual" ? `dual, human tracker ${roles.human}, agent tracker ${roles.agent} (add \`--role agent\`)` : roles.human === "none" ? "no tracker" : `single, tracker ${roles.human}`;
  const merge = mergeMethodOf(config);
  return [`platform: ${JSON.stringify(value)}`, `roles: ${named}${issueRepo}`, `merge: ${merge.method} (${merge.configured ? "configured" : "default"})`];
}

export function renderStart(facts: StartFacts): string {
  const lines = [...platformLines(facts), `host: ${facts.host.id}${facts.host.assumed ? " (assumed)" : ""}`, `vault: ${vaultLine(facts.vault, facts.pluginRoot)}`];
  return [`${lines.join("\n")}\n`, ...facts.extensions.filter((text) => text !== "")].join("\n");
}
