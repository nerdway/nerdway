// Detectors for private data in the text of a tracker or VCS write: pure
// functions with no IO. `hooks/private-data.ts` gathers the context (platform
// config, the user's other project configs, the deny-list, the `gh` login) and
// the texts (`scripts/lib/tracker-write.ts`), and denies the call on a finding.

export type FindingKind = "private-address" | "internal-host" | "home-path" | "secret" | "other-tracker" | "other-owner" | "private-term";

export const KIND_LABELS: Readonly<Record<FindingKind, string>> = {
  "private-address": "private network address",
  "internal-host": "internal host name",
  "home-path": "home directory path",
  secret: "secret",
  "other-tracker": "reference to another tracker",
  "other-owner": "repository of another owner",
  "private-term": "private term",
};

export interface Finding {
  kind: FindingKind;
  /** Where the text came from, such as `argument --body`, `file body.md` or `tool_input.body`. */
  source: string;
  /** 1-based line of the match in its text. */
  line: number;
  /** The matched text. A secret is never shown whole: use `displayValue`. */
  value: string;
  start: number;
  end: number;
}

/** Identifiers of the project the write belongs to, from its nerdway platform config. */
export interface ProjectIds {
  /** Repository owners, lower case: `github.owner`, the first segment of `gitlab.group`, `ado.org`. */
  owners: string[];
  /** Tracker keys, upper case: `linear.team`, `jira.project`. */
  keys: string[];
  /** Jira Cloud site hosts, lower case. */
  jiraHosts: string[];
}

export interface ScanContext {
  /** Null without a platform config: the two project-relative detectors stay off. */
  project: ProjectIds | null;
  /** Owners the write itself targets (`-R owner/repo`, `repos/<owner>/...`), lower case. */
  targetOwners: string[];
  /** Tracker keys of the user's other projects, upper case; the project's own keys never count. */
  otherKeys: string[];
  /** The user's deny-list. */
  terms: string[];
  /** The authenticated `gh` user, when looked up. */
  allowed: { login: string | null; email: string | null };
}

export const EMPTY_CONTEXT: ScanContext = { project: null, targetOwners: [], otherKeys: [], terms: [], allowed: { login: null, email: null } };

type Hit = { kind: FindingKind; start: number; end: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function hostOf(site: string): string {
  return site.replace(/^[a-z]+:\/\//i, "").split(/[/:]/)[0].toLowerCase();
}

/** The identifiers a platform config names, in every block present (both trackers of dual tracker mode count). */
export function projectIds(platform: unknown): ProjectIds {
  const config = isRecord(platform) ? platform : {};
  const block = (name: string): Record<string, unknown> => (isRecord(config[name]) ? (config[name] as Record<string, unknown>) : {});
  const owners: string[] = [];
  const keys: string[] = [];
  const jiraHosts: string[] = [];
  const owner = text(block("github").owner);
  if (owner !== null) owners.push(owner.toLowerCase());
  const group = text(block("gitlab").group);
  if (group !== null) owners.push(group.split("/")[0].toLowerCase());
  const org = text(block("ado").org);
  if (org !== null) owners.push(org.toLowerCase());
  const team = text(block("linear").team);
  if (team !== null) keys.push(team.toUpperCase());
  const project = text(block("jira").project);
  if (project !== null) keys.push(project.toUpperCase());
  const site = text(block("jira").site);
  if (site !== null) jiraHosts.push(hostOf(site));
  return { owners, keys, jiraHosts };
}

/** Tracker keys named by the user's other project configs, without the project's own. */
export function otherProjectKeys(configs: readonly unknown[], own: ProjectIds | null): string[] {
  const mine = new Set(own?.keys ?? []);
  const found = new Set<string>();
  for (const config of configs) {
    for (const key of projectIds(config).keys) if (!mine.has(key)) found.add(key);
  }
  return [...found].sort();
}

/** One term per line; `#` starts a comment; blank lines are skipped. */
export function parsePrivateTerms(source: string): string[] {
  const terms: string[] = [];
  for (const raw of source.split(/\r?\n/)) {
    const hash = raw.indexOf("#");
    const term = (hash === -1 ? raw : raw.slice(0, hash)).trim();
    if (term.length > 0 && !terms.includes(term)) terms.push(term);
  }
  return terms;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function* matches(pattern: RegExp, input: string): Generator<RegExpExecArray> {
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  for (let match = global.exec(input); match !== null; match = global.exec(input)) {
    if (match[0].length === 0) global.lastIndex += 1;
    yield match;
  }
}

// --- private network addresses -------------------------------------------

const IPV4 = /(?<![\w.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?(?!\.?\d)(?![A-Za-z_])/;
const IPV6 = /(?<![0-9A-Za-z:])(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):(?:[0-9a-f]{0,4}:){1,6}[0-9a-f]{0,4}(?:%[\w.]+)?(?:\/\d{1,3})?(?![0-9A-Za-z:])/i;

export function isPrivateIpv4(octets: readonly number[]): boolean {
  const [a, b] = octets;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
}

function privateAddresses(input: string): Hit[] {
  const hits: Hit[] = [];
  for (const match of matches(IPV4, input)) {
    const octets = match.slice(1, 5).map(Number);
    if (octets.some((octet) => octet > 255)) continue;
    if (match[5] !== undefined && Number(match[5]) > 32) continue;
    if (isPrivateIpv4(octets)) hits.push({ kind: "private-address", start: match.index, end: match.index + match[0].length });
  }
  for (const match of matches(IPV6, input)) {
    hits.push({ kind: "private-address", start: match.index, end: match.index + match[0].length });
  }
  return hits;
}

// --- internal host names --------------------------------------------------

const INTERNAL_HOST = /(?<![\w.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:local|lan|internal|home\.arpa)(?![\w-]|\.[\w-])/i;
/** Names every container or cloud runtime uses the same way; they say nothing about one machine. */
const GENERIC_INTERNAL = new Set([
  "host.docker.internal",
  "gateway.docker.internal",
  "kubernetes.docker.internal",
  "host.containers.internal",
  "metadata.google.internal",
]);

function internalHosts(input: string): Hit[] {
  const hits: Hit[] = [];
  for (const match of matches(INTERNAL_HOST, input)) {
    if (GENERIC_INTERNAL.has(match[0].toLowerCase())) continue;
    hits.push({ kind: "internal-host", start: match.index, end: match.index + match[0].length });
  }
  return hits;
}

// --- home directory paths -------------------------------------------------

const HOME_PATH = /(?<![\w.~-])(?:\/Users\/|\/home\/|[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2})([^\s/\\:*?"<>|'`()[\]{},;]+)/;
/** Names that stand for any user: placeholders, CI runners and the shared profiles. */
const PLACEHOLDER_USERS = new Set([
  "user",
  "username",
  "user-name",
  "name",
  "runner",
  "you",
  "yourname",
  "your-name",
  "your_name",
  "me",
  "example",
  "someone",
  "shared",
  "public",
  "default",
]);

function placeholderName(name: string): boolean {
  return /^[$%…*.]/.test(name) || PLACEHOLDER_USERS.has(name.toLowerCase());
}

function homePaths(input: string): Hit[] {
  const hits: Hit[] = [];
  for (const match of matches(HOME_PATH, input)) {
    if (placeholderName(match[1])) continue;
    hits.push({ kind: "home-path", start: match.index, end: match.index + match[0].length });
  }
  return hits;
}

// --- secrets --------------------------------------------------------------

const TOKENS: readonly RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bglpat-[A-Za-z0-9_-]{20,}/,
  /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/,
  /\bsk-(?:ant-|proj-)?(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{20,}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\blin_api_[A-Za-z0-9]{20,}\b/,
  /\bnpm_[A-Za-z0-9]{36}\b/,
  /\bpypi-[A-Za-z0-9_-]{50,}/,
  /\bATATT[A-Za-z0-9_=-]{20,}/,
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,
];
const SECRET_URIS: readonly RegExp[] = [
  /\bop:\/\/[^\s"'`)\]>]+/,
  /\barn:aws:(?:secretsmanager|ssm):[^\s"'`)\]>]+/,
  /\b[a-z0-9-]+\.vault\.azure\.net\b[^\s"'`)\]>]*/i,
  /\bprojects\/[^\s/"'`]+\/secrets\/[^\s/"'`)\]>]+/,
];
const URL_CREDENTIALS = /\b[a-z][a-z0-9+.-]*:\/\/([^\s/:@"'`]+):([^\s/@"'`]+)@[^\s/"'`]+/i;
const PLACEHOLDER_SECRET = /^(?:[<${%*]|x+$|password$|pass$|secret$|token$|pat$)/i;

function filler(token: string): boolean {
  const body = token.replace(/^[A-Za-z]+[_-](?:pat_|api_)?/, "");
  return /^(.)\1*$/.test(body);
}

function secrets(input: string): Hit[] {
  const hits: Hit[] = [];
  for (const pattern of TOKENS) {
    for (const match of matches(pattern, input)) {
      if (filler(match[0])) continue;
      hits.push({ kind: "secret", start: match.index, end: match.index + match[0].length });
    }
  }
  for (const pattern of SECRET_URIS) {
    for (const match of matches(pattern, input)) hits.push({ kind: "secret", start: match.index, end: match.index + match[0].length });
  }
  for (const match of matches(URL_CREDENTIALS, input)) {
    const password = match[2];
    if (PLACEHOLDER_SECRET.test(password)) continue;
    const start = match.index + match[0].indexOf(`:${password}@`) + 1;
    hits.push({ kind: "secret", start, end: start + password.length });
  }
  return hits;
}

// --- other trackers -------------------------------------------------------

const LINEAR_ISSUE_URL = /https?:\/\/linear\.app\/[^\s/]+\/issue\/([A-Za-z][A-Za-z0-9_]*)-\d+[^\s)>\]"'`]*/i;
const ATLASSIAN_URL = /https?:\/\/([a-z0-9-]+\.atlassian\.net)(?:\/[^\s)>\]"'`]*)?/i;
const ISSUE_KEY = /(?<![A-Za-z0-9_-])([A-Za-z][A-Za-z0-9_]*)-(\d+)(?![A-Za-z0-9_])/;

function otherTrackers(input: string, context: ScanContext): Hit[] {
  const project = context.project;
  if (project === null) return [];
  const hits: Hit[] = [];
  for (const match of matches(LINEAR_ISSUE_URL, input)) {
    if (project.keys.includes(match[1].toUpperCase())) continue;
    hits.push({ kind: "other-tracker", start: match.index, end: match.index + match[0].length });
  }
  for (const match of matches(ATLASSIAN_URL, input)) {
    if (project.jiraHosts.includes(match[1].toLowerCase())) continue;
    hits.push({ kind: "other-tracker", start: match.index, end: match.index + match[0].length });
  }
  if (context.otherKeys.length > 0) {
    const others = new Set(context.otherKeys.map((key) => key.toUpperCase()));
    for (const match of matches(ISSUE_KEY, input)) {
      const key = match[1].toUpperCase();
      if (!others.has(key) || project.keys.includes(key)) continue;
      if (hits.some((hit) => hit.start <= match.index && match.index < hit.end)) continue;
      hits.push({ kind: "other-tracker", start: match.index, end: match.index + match[0].length });
    }
  }
  return hits;
}

// --- repositories of other owners -----------------------------------------

const SEGMENT = String.raw`[^\s/:#?)>\]"'\x60]+`;
const FORGE_URLS: readonly RegExp[] = [
  new RegExp(String.raw`(?<![\w.-])(?:(?:https?|ssh|git):\/\/)?(?:[\w.-]+@)?(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org|raw\.githubusercontent\.com)[/:](${SEGMENT})\/(${SEGMENT})`, "i"),
  new RegExp(String.raw`(?<![\w.-])(?:https?:\/\/)?api\.github\.com\/repos\/(${SEGMENT})\/(${SEGMENT})`, "i"),
  new RegExp(String.raw`(?<![\w.-])(?:https?:\/\/)?(?:[\w.-]+@)?(?:ssh\.)?dev\.azure\.com[/:](?:v3\/)?(${SEGMENT})(?:\/(${SEGMENT}))?`, "i"),
  new RegExp(String.raw`(?<![\w.-])(?:https?:\/\/)?([a-z0-9-]+)\.visualstudio\.com\b`, "i"),
];
/** First path segments of the forge hosts that name a page, not an owner. */
const FORGE_PAGES = new Set([
  "about", "account", "apps", "codespaces", "collections", "contact", "copilot", "customer-stories", "dashboard",
  "enterprise", "explore", "features", "groups", "help", "issues", "login", "marketplace", "new", "notifications",
  "organizations", "orgs", "pricing", "projects", "pulls", "readme", "search", "security", "settings", "site",
  "sponsors", "team", "topics", "trending", "users", "-", "_apis",
]);
/** Owners that stand for any owner in examples. */
const PLACEHOLDER_OWNERS = new Set([
  "acme", "example", "owner", "org", "organization", "user", "username", "you", "your-org", "your-name", "yourname",
  "your-username", "my-org", "myorg", "me", "someone", "octocat", "octo-org", "foo",
]);

function placeholderOwner(owner: string): boolean {
  return /^[<{$:…*]/.test(owner) || PLACEHOLDER_OWNERS.has(owner.toLowerCase()) || FORGE_PAGES.has(owner.toLowerCase());
}

function otherOwners(input: string, context: ScanContext): Hit[] {
  if (context.project === null) return [];
  const own = new Set([...context.project.owners, ...context.targetOwners, ...(context.allowed.login === null ? [] : [context.allowed.login.toLowerCase()])]);
  const hits: Hit[] = [];
  for (const pattern of FORGE_URLS) {
    for (const match of matches(pattern, input)) {
      const owner = match[1];
      if (placeholderOwner(owner) || own.has(owner.toLowerCase())) continue;
      if (hits.some((hit) => hit.start <= match.index && match.index < hit.end)) continue;
      hits.push({ kind: "other-owner", start: match.index, end: match.index + match[0].length });
    }
  }
  return hits;
}

// --- the user's deny-list -------------------------------------------------

function covered(input: string, start: number, end: number, allowed: readonly string[]): boolean {
  const lower = input.toLowerCase();
  for (const value of allowed) {
    const needle = value.toLowerCase();
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + 1)) {
      if (at <= start && end <= at + needle.length) return true;
    }
  }
  return false;
}

function privateTerms(input: string, context: ScanContext): Hit[] {
  const allowed = [context.allowed.login, context.allowed.email].filter((value): value is string => value !== null && value.length > 0);
  const hits: Hit[] = [];
  for (const term of context.terms) {
    const pattern = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(term)}(?![A-Za-z0-9])`, "i");
    for (const match of matches(pattern, input)) {
      const end = match.index + match[0].length;
      if (covered(input, match.index, end, allowed)) continue;
      hits.push({ kind: "private-term", start: match.index, end });
    }
  }
  return hits;
}

// --- scan -----------------------------------------------------------------

function lineAt(input: string, offset: number): number {
  let line = 1;
  for (let index = input.indexOf("\n"); index !== -1 && index < offset; index = input.indexOf("\n", index + 1)) line += 1;
  return line;
}

const KIND_ORDER: readonly FindingKind[] = ["secret", "private-address", "internal-host", "home-path", "other-tracker", "other-owner", "private-term"];

/** Every finding in one text, ordered by position; a range found twice by the same detector counts once. */
export function scanText(input: string, source: string, context: ScanContext = EMPTY_CONTEXT): Finding[] {
  const hits = [
    ...secrets(input),
    ...privateAddresses(input),
    ...internalHosts(input),
    ...homePaths(input),
    ...otherTrackers(input, context),
    ...otherOwners(input, context),
    ...privateTerms(input, context),
  ];
  const seen = new Set<string>();
  const findings: Finding[] = [];
  for (const hit of hits.sort((a, b) => a.start - b.start || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))) {
    const key = `${hit.kind}:${hit.start}:${hit.end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({ kind: hit.kind, source, line: lineAt(input, hit.start), value: input.slice(hit.start, hit.end), start: hit.start, end: hit.end });
  }
  return findings;
}

const DISPLAY_LIMIT = 80;

/** The value as the deny message shows it: a secret by its first four characters and its length only. */
export function displayValue(finding: Finding): string {
  if (finding.kind === "secret") return `${finding.value.slice(0, 4)}… (${finding.value.length} characters)`;
  const flat = finding.value.replace(/\s+/g, " ");
  return flat.length > DISPLAY_LIMIT ? `${flat.slice(0, DISPLAY_LIMIT)}…` : flat;
}

/** `<source> line <n>: <kind> <value>`. */
export function findingLine(finding: Finding): string {
  return `${finding.source} line ${finding.line}: ${KIND_LABELS[finding.kind]} ${displayValue(finding)}`;
}
