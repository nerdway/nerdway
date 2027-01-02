import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { originPath } from "../scripts/lib/config-location.ts";
import { renderAllow, renderDeny, type DenyMessages } from "../scripts/lib/hook-decision.ts";
import type { Runtime } from "../scripts/lib/install-check.ts";
import { mcpMerge, shellMerges, type MergeCall } from "../scripts/lib/merge-command.ts";
import { mergeMethodOf, type MergeMethodName } from "../scripts/lib/merge-method.ts";
import { readPlatformFile } from "../scripts/lib/platform-read.ts";
import { commandOf, directoryOf, readInput } from "./require-issue.ts";

export type Event = "shell" | "mcp";

export interface MergeProbe {
  platformFor: (dir: string) => Record<string, unknown> | null;
  originPath: (dir: string) => string;
}

export type Decision = { decision: "allow" } | ({ decision: "deny" } & DenyMessages);

function mergesOf(event: Event, input: Record<string, unknown>, dir: string): MergeCall[] {
  if (event === "shell") return shellMerges(commandOf(input), dir);
  const merge = mcpMerge(typeof input.tool_name === "string" ? input.tool_name : "", input.tool_input, dir);
  return merge === null ? [] : [merge];
}

const REPO_KEYS = { github: ["owner", "repo"], gitlab: ["group", "project"], ado: ["org"] };

function configuredRepo(config: Record<string, unknown>): string | null {
  const vcs = config.vcs as keyof typeof REPO_KEYS;
  const block = config[vcs] as Record<string, string> | undefined;
  return block === undefined ? null : REPO_KEYS[vcs].map((key) => block[key]).join("/");
}

function inThisRepo(merge: MergeCall, config: Record<string, unknown>, probe: MergeProbe): boolean {
  if (merge.repo === null) return true;
  const origin = probe.originPath(merge.dir);
  const own = [configuredRepo(config), merge.vcs === "ado" ? origin.split("/")[0] : origin];
  return own.some((repo) => repo?.toLowerCase() === merge.repo?.toLowerCase());
}

function flagAdvice(merge: MergeCall, method: MergeMethodName): string {
  if (merge.vcs === null) return `call it with the merge method ${method}`;
  if (merge.vcs === "ado") return `run it with --squash ${method === "squash"}`;
  const others = merge.methods.filter((used) => used !== method && !(merge.vcs === "gitlab" && used === "merge")).map((used) => `--${used}`);
  if (merge.vcs === "gitlab" && method === "merge") return `run it without ${others.join(" and ")}`;
  return `run it with --${method}${others.length > 0 ? ` instead of ${others.join(" and ")}` : ""}`;
}

function denyMessages(merge: MergeCall, method: MergeMethodName, source: string): DenyMessages {
  const used = merge.methods.length > 0 ? `merges with ${merge.methods.join(" and ")}` : "names no merge method";
  const advice =
    merge.vcs === "ado" && method === "rebase"
      ? "Azure DevOps has no command that merges with rebase: if the user asked to close this issue, stop and report that."
      : `If the user asked to close this issue, ${flagAdvice(merge, method)}.`;
  const agent =
    `nerdway blocked ${merge.label}: it ${used}, but pr.merge_method of this project is ${method} (${source}).\n` +
    `${advice}\n` +
    "Without such a request do not merge and do not offer it. Do not merge another way " +
    "and do not change pr.merge_method yourself; the user sets it in the nerdway config.";
  return { agent, user: `nerdway: ${merge.label} blocked, it ${used} but pr.merge_method is ${method} (${source}).` };
}

export function decideMerge(event: Event, input: Record<string, unknown>, env: NodeJS.ProcessEnv, cwd: string, probe: MergeProbe): Decision {
  for (const merge of mergesOf(event, input, directoryOf(input, env, cwd))) {
    const config = probe.platformFor(merge.dir);
    if (config === null || (merge.vcs !== null && merge.vcs !== config.vcs)) continue;
    if (!inThisRepo(merge, config, probe)) continue;
    const { method, configured } = mergeMethodOf(config);
    if (merge.methods.length > 0 && merge.methods.every((used) => used === method)) continue;
    return { decision: "deny", ...denyMessages(merge, method, configured ? "configured" : "default") };
  }
  return { decision: "allow" };
}

export function runHook(runtime: Runtime, event: Event, raw: string, env: NodeJS.ProcessEnv, cwd: string, probe: MergeProbe): string {
  try {
    const decision = decideMerge(event, readInput(raw), env, cwd, probe);
    return decision.decision === "deny" ? renderDeny(runtime, decision) : renderAllow(runtime);
  } catch {
    return renderAllow(runtime);
  }
}

function topOf(dir: string): string | null {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim();
  } catch {
    return null;
  }
}

export function mergeProbe(pluginRoot: string, env: NodeJS.ProcessEnv = process.env): MergeProbe {
  return {
    platformFor(dir) {
      const top = topOf(dir);
      if (top === null) return null;
      const read = readPlatformFile(pluginRoot, top, env);
      return read.status === "found" ? read.value : null;
    },
    originPath,
  };
}

function argument(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

const invoked = process.argv[1];
if (invoked !== undefined && import.meta.url === pathToFileURL(resolve(invoked)).href) {
  const args = process.argv.slice(2);
  const runtime: Runtime = argument(args, "--runtime") === "cursor" ? "cursor" : "claude";
  const event: Event = argument(args, "--event") === "mcp" ? "mcp" : "shell";
  const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
  let output: string;
  try {
    output = runHook(runtime, event, readFileSync(0, "utf8"), process.env, process.cwd(), mergeProbe(pluginRoot));
  } catch {
    output = renderAllow(runtime);
  }
  if (output.length > 0) process.stdout.write(`${output}\n`);
}
