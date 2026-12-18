import { readSection } from "./config-sections.ts";
import type { ConfigLocationOptions } from "./config-location.ts";

export type IssueGate = { enabled: boolean; exemptPrefixes: string[] };

export type IssueGateRead = { status: "ok"; value: IssueGate } | { status: "invalid"; errors: string[] };

/** What the gate does when no config file sets `issue_gate`. */
export const BUILTIN_ISSUE_GATE: { readonly enabled: boolean; readonly exemptPrefixes: readonly string[] } = Object.freeze({
  enabled: true,
  exemptPrefixes: Object.freeze(["feature/", "hotfix/"]),
});

type Layer = { enabled?: boolean; exemptPrefixes?: string[] } | { errors: string[] };

function readLayer(repoRoot: string, env: NodeJS.ProcessEnv, options: ConfigLocationOptions, layer: "defaults" | "project"): Layer {
  const read = readSection("issue_gate", { ...options, repoRoot, env, layer });
  if (read.status === "invalid") return { errors: read.errors };
  if (read.status !== "found" || typeof read.value !== "object" || read.value === null) return {};
  const value = read.value as { enabled?: boolean; exempt_prefixes?: string[] };
  return { enabled: value.enabled, exemptPrefixes: value.exempt_prefixes };
}

/**
 * Read the `issue_gate` section key by key: the project file over the
 * defaults file over `BUILTIN_ISSUE_GATE`. Each layer is read on its own
 * because the section is a single key, which `readSection` merges whole: a
 * project file that sets only `exempt_prefixes` would otherwise hide an
 * `enabled: false` set for every project in the defaults file.
 */
export function readIssueGate(repoRoot: string, env: NodeJS.ProcessEnv, options: ConfigLocationOptions = {}): IssueGateRead {
  const project = readLayer(repoRoot, env, options, "project");
  const defaults = readLayer(repoRoot, env, options, "defaults");
  if ("errors" in project || "errors" in defaults) {
    return { status: "invalid", errors: [...("errors" in defaults ? defaults.errors : []), ...("errors" in project ? project.errors : [])] };
  }
  return {
    status: "ok",
    value: {
      enabled: project.enabled ?? defaults.enabled ?? BUILTIN_ISSUE_GATE.enabled,
      exemptPrefixes: [...(project.exemptPrefixes ?? defaults.exemptPrefixes ?? BUILTIN_ISSUE_GATE.exemptPrefixes)],
    },
  };
}
