import { parseConfig } from "../lib/yaml.ts";
import { hasRecipes, sectionBody, tableRows, UNSUPPORTED } from "./workflow-graph.ts";

export interface PlatformVocabulary {
  trackers: string[];
  vcs: string[];
  strategies: string[];
  phases: string[];
}

export interface PlatformYaml {
  yaml?: string;
  errors: string[];
}

const RESERVED = { open: "backlog", closed: "done" } as const;

export const SHELL_UNSAFE = /['"`$\\\n]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

function yamlBlocks(body: string): string[] {
  return [...body.matchAll(/^```yaml\n([\s\S]*?)\n```$/gm)].map((match) => match[1]);
}

function onlyYamlBlock(body: string, where: string): PlatformYaml {
  const blocks = yamlBlocks(body);
  if (blocks.length !== 1) return { errors: [`${where} must hold exactly one fenced yaml block, found ${blocks.length}`] };
  return { yaml: blocks[0], errors: [] };
}

export function platformYaml(markdown: string): PlatformYaml {
  const body = sectionBody(normalizeNewlines(markdown), "Platform");
  if (body === undefined) return { errors: ["no line-start ## Platform section"] };
  return onlyYamlBlock(body, "## Platform");
}

export function supportedStrategies(adapterSource: string): string[] {
  const table = sectionBody(adapterSource, "Status strategies") ?? "";
  return tableRows(table)
    .filter(hasRecipes)
    .map(([strategy]) => strategy);
}

function validateMap(where: string, strategy: unknown, raw: unknown, vocabulary: PlatformVocabulary, errors: string[]): void {
  if (!isRecord(raw)) {
    errors.push(`${where}.map must map every phase to a value`);
    return;
  }
  for (const phase of vocabulary.phases) {
    const value = raw[phase];
    if (typeof value !== "string" || value.length === 0) {
      errors.push(`${where}.map is missing phase ${phase}`);
    } else if (SHELL_UNSAFE.test(value)) {
      errors.push(`${where}.map.${phase} holds a quote, backtick, $, backslash or newline — adapter recipes interpolate the value into shell commands`);
    }
  }
  for (const key of Object.keys(raw).filter((key) => !vocabulary.phases.includes(key))) {
    errors.push(`${where}.map names ${key}, which is not a canonical phase`);
  }

  const phasesByValue = new Map<string, string[]>();
  for (const phase of vocabulary.phases) {
    const value = raw[phase];
    if (typeof value === "string") phasesByValue.set(value, [...(phasesByValue.get(value) ?? []), phase]);
  }
  for (const [value, phases] of phasesByValue) {
    if (phases.length > 1) errors.push(`${where}.map maps ${value} to ${phases.join(" and ")} — a value read back must name one phase`);
  }

  if (strategy === undefined) return;
  for (const [reserved, phase] of Object.entries(RESERVED)) {
    const users = phasesByValue.get(reserved) ?? [];
    if (users.length === 0) continue;
    if (strategy !== "label") {
      errors.push(`${where}.map uses ${reserved}, which is reserved to the label strategy`);
    } else if (users.some((user) => user !== phase)) {
      errors.push(`${where}.map uses ${reserved} for ${users.join(", ")} — under label it may only map ${phase}`);
    }
  }
  if (strategy === "label" && raw.done !== "closed" && typeof raw.done === "string") {
    errors.push(`${where}.map.done must be closed under label, so a merge that closes the issue lands on done`);
  }
}

function validateStatuses(where: string, raw: unknown, vocabulary: PlatformVocabulary, supported: string[]): string[] {
  const errors: string[] = [];
  if (!isRecord(raw)) return [`${where} must be an object with strategy and map`];
  const strategy = raw.strategy;
  if (typeof strategy !== "string" || !vocabulary.strategies.includes(strategy)) {
    errors.push(`${where}.strategy ${String(strategy)} is not one of ${vocabulary.strategies.join(", ")}`);
  } else if (!supported.includes(strategy)) {
    errors.push(`${where}.strategy ${strategy} is not supported by the tracker adapter (its Status strategies row is ${UNSUPPORTED})`);
  }
  const knownStrategy = typeof strategy === "string" && vocabulary.strategies.includes(strategy) ? strategy : undefined;
  validateMap(where, knownStrategy, raw.map, vocabulary, errors);
  return errors;
}

const ADO_BOARD_KEYS: readonly string[] = ["team", "board"];
const ADO_SHELL_KEYS = ["team", "board", "workItemType"];
const JIRA_REQUIRED_KEYS: readonly string[] = ["site", "project"];
const JIRA_OPTIONAL_KEYS: readonly string[] = ["issueType"];

export interface StatusBlock {
  strategy: string;
  map: Record<string, string>;
}

export function adapterStatuses(adapterSource: string | undefined): StatusBlock | undefined {
  if (adapterSource === undefined) return undefined;
  const block = onlyYamlBlock(sectionBody(normalizeNewlines(adapterSource), "Statuses") ?? "", "## Statuses");
  return block.yaml === undefined ? undefined : (parseConfig(block.yaml).value as StatusBlock | undefined);
}

function validateAdoBlock(raw: Record<string, unknown>, trackerAdapter: string | undefined): string[] {
  const ado = isRecord(raw.ado) ? raw.ado : {};
  const strategy = raw.statuses === undefined ? adapterStatuses(trackerAdapter)?.strategy : isRecord(raw.statuses) ? raw.statuses.strategy : undefined;
  const errors: string[] = [];
  for (const key of ADO_SHELL_KEYS) {
    const value = ado[key];
    if (strategy === "native" && ADO_BOARD_KEYS.includes(key) && (typeof value !== "string" || value.length === 0)) {
      errors.push(`ado.${key} is required under the native strategy — the phases are the columns of that team's board`);
    } else if (typeof value === "string" && SHELL_UNSAFE.test(value)) {
      errors.push(`ado.${key} holds a quote, backtick, $, backslash or newline — adapter recipes interpolate the value into shell commands`);
    }
  }
  return errors;
}

function validateJiraBlock(raw: Record<string, unknown>): string[] {
  const jira = isRecord(raw.jira) ? raw.jira : {};
  const errors: string[] = [];
  for (const key of JIRA_REQUIRED_KEYS) {
    const value = jira[key];
    if (typeof value !== "string" || value.length === 0) {
      errors.push(`jira.${key} is required when the tracker is jira`);
    } else if (SHELL_UNSAFE.test(value)) {
      errors.push(`jira.${key} holds a quote, backtick, $, backslash or newline — adapter recipes interpolate the value into shell commands`);
    }
  }
  for (const key of JIRA_OPTIONAL_KEYS) {
    const value = jira[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.length === 0) {
      errors.push(`jira.${key} must be a non-empty string when set`);
    } else if (SHELL_UNSAFE.test(value)) {
      errors.push(`jira.${key} holds a quote, backtick, $, backslash or newline — adapter recipes interpolate the value into shell commands`);
    }
  }
  return errors;
}

function validateGithubBlock(raw: Record<string, unknown>, trackerAdapter: string | undefined): string[] {
  const github = isRecord(raw.github) ? raw.github : {};
  const strategy = raw.statuses === undefined ? adapterStatuses(trackerAdapter)?.strategy : isRecord(raw.statuses) ? raw.statuses.strategy : undefined;
  const project = github.project;
  const errors: string[] = [];
  if (strategy === "native" && (typeof project !== "string" || project.length === 0)) {
    errors.push("github.project is required under the native strategy — the phases are the Status options of that Project (v2)");
  } else if (typeof project === "string" && SHELL_UNSAFE.test(project)) {
    errors.push("github.project holds a quote, backtick, $, backslash or newline — adapter recipes interpolate the value into shell commands");
  }
  return errors;
}

export function prCollapseDetails(raw: Record<string, unknown>): boolean {
  if (!isRecord(raw.pr) || raw.pr.collapse_details === undefined) return true;
  return raw.pr.collapse_details === true;
}

function validateAgentTracker(raw: Record<string, unknown>, vocabulary: PlatformVocabulary): string[] {
  const agent = raw.agent_tracker;
  if (typeof agent !== "string" || !vocabulary.trackers.includes(agent)) {
    return [`agent_tracker ${String(agent)} is not one of ${vocabulary.trackers.join(", ")}`];
  }
  if (agent === "none") return [];
  const errors: string[] = [];
  if (raw.tracker === "none") errors.push("agent_tracker is set, but tracker is none — dual tracker mode needs a human tracker");
  if (agent === raw.tracker) errors.push(`agent_tracker ${agent} is the same as tracker — omit agent_tracker for single-tracker mode`);
  if (isRecord(raw.statuses) && raw.statuses.strategy === "comment") {
    errors.push("agent_tracker is set, but statuses.strategy is comment — phase marker comments would put workflow text on the human issue");
  }
  const blockOnly = { ...raw, statuses: undefined };
  if (agent === "ado" && raw.tracker !== "ado") errors.push(...validateAdoBlock(blockOnly, undefined));
  if (agent === "jira") errors.push(...validateJiraBlock(raw).map((error) => error.replace("when the tracker is jira", "when agent_tracker is jira")));
  if (agent === "github" && raw.tracker !== "github") errors.push(...validateGithubBlock(blockOnly, undefined));
  return errors;
}

export function validatePlatformConfig(raw: unknown, vocabulary: PlatformVocabulary, trackerAdapter: string | undefined): string[] {
  if (!isRecord(raw)) return ["platform config must be a YAML map"];
  const errors: string[] = [];
  if (typeof raw.tracker !== "string" || !vocabulary.trackers.includes(raw.tracker)) {
    errors.push(`tracker ${String(raw.tracker)} is not one of ${vocabulary.trackers.join(", ")}`);
  }
  if (typeof raw.vcs !== "string" || !vocabulary.vcs.includes(raw.vcs)) {
    errors.push(`vcs ${String(raw.vcs)} is not one of ${vocabulary.vcs.join(", ")}`);
  }
  if (raw.tracker === "ado") errors.push(...validateAdoBlock(raw, trackerAdapter));
  if (raw.tracker === "jira") errors.push(...validateJiraBlock(raw));
  if (raw.tracker === "github") errors.push(...validateGithubBlock(raw, trackerAdapter));
  if (raw.agent_tracker !== undefined) errors.push(...validateAgentTracker(raw, vocabulary));
  if (raw.statuses === undefined) return errors;
  if (raw.tracker === "none") {
    errors.push("statuses is set, but tracker is none — there is no tracker to bind phases to");
  } else if (trackerAdapter === undefined) {
    errors.push(`statuses is set, but adapter trackers/${String(raw.tracker)} is not available to check it against`);
  } else {
    errors.push(...validateStatuses("statuses", raw.statuses, vocabulary, supportedStrategies(trackerAdapter)));
  }
  return errors;
}

export function validateAdapterDefaults(name: string, adapterSource: string, vocabulary: PlatformVocabulary): string[] {
  const where = `adapters/trackers/${name}.md ## Statuses`;
  const source = normalizeNewlines(adapterSource);
  const block = onlyYamlBlock(sectionBody(source, "Statuses") ?? "", where);
  if (block.yaml === undefined) return block.errors;
  const parsed = parseConfig(block.yaml);
  if (parsed.value === undefined) return parsed.errors.map((error) => `${where}: ${error}`);
  return validateStatuses(where, parsed.value, vocabulary, supportedStrategies(source));
}

export type PlatformRead =
  | { status: "found"; value: Record<string, unknown>; errors: []; notices: string[] }
  | { status: "absent"; errors: string[]; notices?: string[] }
  | { status: "invalid"; errors: string[]; notices?: string[] }
  | { status: "migration-needed"; errors: string[]; notices?: string[] };

const LEFTOVER_KEYS: readonly string[] = ["tracker", "vcs"];
const LEFTOVER_KEY_LINE = /^(?:tracker|vcs):/m;

function namesLeftoverKey(block: string): boolean {
  const parsed = parseConfig(block).value;
  if (parsed === undefined) return LEFTOVER_KEY_LINE.test(block);
  return LEFTOVER_KEYS.some((key) => Object.hasOwn(parsed, key));
}

export function readPlatform(
  markdown: string | undefined,
  vocabulary: PlatformVocabulary,
  trackerAdapters: ReadonlyMap<string, string>,
): PlatformRead {
  if (markdown === undefined) return { status: "absent", errors: ["file not found"] };
  const body = sectionBody(normalizeNewlines(markdown), "Platform");
  if (body === undefined) return { status: "absent", errors: ["no line-start ## Platform section"] };
  if (!yamlBlocks(body).some(namesLeftoverKey)) {
    return { status: "absent", errors: ["## Platform section names neither tracker nor vcs"] };
  }
  const section = platformYaml(markdown);
  const parsed = section.yaml === undefined ? { value: undefined, errors: section.errors } : parseConfig(section.yaml);
  if (parsed.value === undefined) return { status: "invalid", errors: parsed.errors };
  const errors = validatePlatformConfig(parsed.value, vocabulary, trackerAdapters.get(String(parsed.value.tracker)));
  if (errors.length > 0) return { status: "invalid", errors };
  return { status: "found", value: parsed.value, errors: [], notices: [] };
}
