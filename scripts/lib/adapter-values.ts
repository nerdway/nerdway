import { SHELL_UNSAFE } from "../types/platform-config.ts";

export interface FillRequest {
  axis: "trackers" | "vcs";
  adapter: string;
  config: Record<string, unknown>;
  map?: Record<string, string>;
  originHost?: string;
  issueRepo?: string;
}

export interface AdapterValues {
  values: ReadonlyMap<string, string>;
  problems: ReadonlyMap<string, string>;
}

export interface Filled {
  text: string;
  notFilled: string[];
}

interface Source {
  key: string;
  value: unknown;
  safe: (value: string) => boolean;
}

interface Entry {
  placeholder: string;
  sources: Source[];
  build: (...parts: string[]) => string;
}

const IDENTIFIER = /^[A-Za-z0-9_.][A-Za-z0-9._/-]*$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const PLACEHOLDER = /<[A-Za-z][A-Za-z_.-]*>/g;

export function isIdentifier(value: string): boolean {
  return IDENTIFIER.test(value) && !value.includes("..");
}

export function isQuotedName(value: string): boolean {
  return !value.startsWith("-") && !CONTROL.test(value) && !SHELL_UNSAFE.test(value);
}

function blockOf(config: Record<string, unknown>, name: string): Record<string, unknown> {
  const block = config[name];
  return typeof block === "object" && block !== null ? (block as Record<string, unknown>) : {};
}

function entriesOf(request: FillRequest): Entry[] {
  const source = (block: string, key: string, safe: Source["safe"]): Source => ({ key: `${block}.${key}`, value: blockOf(request.config, block)[key], safe });
  const id = (block: string, key: string) => source(block, key, isIdentifier);
  const name = (block: string, key: string) => source(block, key, isQuotedName);
  const one = (placeholder: string, from: Source): Entry => ({ placeholder, sources: [from], build: (value) => value });
  const joined = (placeholder: string, sources: Source[], build: (path: string) => string = (path) => path): Entry => ({ placeholder, sources, build: (...parts) => build(parts.join("/")) });
  const issueRepo = (code: Source[]): Source[] => (request.issueRepo === undefined ? code : [{ key: "--issue-repo", value: request.issueRepo, safe: isIdentifier }]);

  if (request.axis === "vcs") {
    if (request.adapter === "github") return [one("<owner>", id("github", "owner")), one("<repo>", id("github", "repo"))];
    if (request.adapter === "ado") return [one("<org>", id("ado", "org")), one("<project>", name("ado", "project"))];
    return [];
  }
  switch (request.adapter) {
    case "github": {
      const code = [id("github", "owner"), id("github", "repo")];
      return [joined("<REPO>", issueRepo(code)), joined("<CODE_REPO>", code), one("<github.owner>", id("github", "owner")), one("<github.project>", id("github", "project"))];
    }
    case "gitlab": {
      const host: Source = { key: "the origin host", value: request.originHost?.includes("gitlab") ? request.originHost : "gitlab.com", safe: isIdentifier };
      const code = [id("gitlab", "group"), id("gitlab", "project")];
      const encoded = (path: string) => path.replaceAll("/", "%2F");
      return [
        one("<HOST>", host),
        joined("<PROJECT>", issueRepo(code)),
        joined("<REPO>", [host, ...issueRepo(code)]),
        joined("<ENC>", issueRepo(code), encoded),
        joined("<CODE_PROJECT>", code),
        joined("<CODE_ENC>", code, encoded),
      ];
    }
    case "linear":
      return [one("<KEY>", id("linear", "team")), one("<PROJECT>", name("linear", "project"))];
    case "jira":
      return [one("<SITE>", id("jira", "site")), one("<PROJECT>", id("jira", "project")), one("<TYPE>", name("jira", "issueType"))];
    case "ado":
      return [
        { placeholder: "<ORG>", sources: [id("ado", "org")], build: (org) => `https://dev.azure.com/${org}` },
        one("<PROJECT>", name("ado", "project")),
        one("<TEAM>", name("ado", "team")),
        one("<BOARD>", name("ado", "board")),
        one("<TYPE>", name("ado", "workItemType")),
      ];
    default:
      return [];
  }
}

function problemOf({ key, value, safe }: Source): string | undefined {
  if (typeof value !== "string" || value.length === 0) return `${key} is not in the platform config`;
  return safe(value) ? undefined : `${key} holds text that is not safe in a shell command`;
}

export function adapterValues(request: FillRequest): AdapterValues {
  const phases = Object.entries(request.map ?? {}).map(
    ([phase, value]): Entry => ({ placeholder: `<map.${phase}>`, sources: [{ key: `statuses.map.${phase}`, value, safe: isQuotedName }], build: (text) => text }),
  );
  const values = new Map<string, string>();
  const problems = new Map<string, string>();
  for (const { placeholder, sources, build } of [...entriesOf(request), ...phases]) {
    const problem = sources.map(problemOf).find((found) => found !== undefined);
    if (problem === undefined) values.set(placeholder, build(...sources.map((source) => source.value as string)));
    else problems.set(placeholder, problem);
  }
  return { values, problems };
}

export function fillValues(text: string, { values, problems }: AdapterValues): Filled {
  const byProblem = new Map<string, string[]>();
  const filled = text.replace(PLACEHOLDER, (placeholder) => {
    const problem = problems.get(placeholder);
    if (problem !== undefined) byProblem.set(problem, [...new Set([...(byProblem.get(problem) ?? []), placeholder])]);
    return values.get(placeholder) ?? placeholder;
  });
  return { text: filled, notFilled: [...byProblem].map(([problem, placeholders]) => `${placeholders.join(", ")} (${problem})`) };
}
