import { extractSection, getSection } from "./config-sections.ts";

export type MergeMethodName = "merge" | "squash" | "rebase";

export interface MergeMethod {
  method: MergeMethodName;
  configured: boolean;
}

const SCHEMA = getSection("pr")?.schema.properties?.merge_method;

export const MERGE_METHODS = (SCHEMA?.enum ?? []) as readonly MergeMethodName[];

export function mergeMethodOf(config: Record<string, unknown>): MergeMethod {
  const value = extractSection("pr", config).merge_method;
  return { method: (value ?? SCHEMA?.default) as MergeMethodName, configured: value !== undefined };
}
