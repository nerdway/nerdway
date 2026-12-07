import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface SourceFile {
  path: string;
  source: string;
}

const PRIVATE_ORG = ["nerd", "4rent"].join("");

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const PRIVATE_ORG_PATTERN = escapeRegExp(PRIVATE_ORG);

export const SCRUB_PATTERN_SOURCE = `NER-|GRO-|Proxmox|Coder|pve|linear\\.app/${PRIVATE_ORG_PATTERN}|${PRIVATE_ORG_PATTERN}`;

export const EXEMPT_PATHS = [
  "docs/DUAL-TRACK.md",
  "scripts/types/scrub-check.ts",
  "scripts/types/scrub-check.test.ts",
  "scripts/scrub-check.ts",
];

function isExempt(path: string): boolean {
  return EXEMPT_PATHS.some((prefix) => path === prefix || path.startsWith(prefix));
}

// The text mode reads prose, where "decoder" must not match "Coder": the three generic words need word boundaries.
const TEXT_PRIVATE_TRACK_SOURCE = `NER-|GRO-|\\bProxmox\\b|\\bCoder\\b|\\bpve\\d*\\b|linear\\.app/${PRIVATE_ORG_PATTERN}|${PRIVATE_ORG_PATTERN}`;

function lineHasPrivateTrackString(line: string): boolean {
  return new RegExp(SCRUB_PATTERN_SOURCE, "i").test(line);
}

export function scrubCheckErrors(files: SourceFile[], local: LocalTerm[] = []): string[] {
  const errors: string[] = [];
  for (const file of files) {
    if (isExempt(file.path)) continue;
    file.source.split("\n").forEach((line, index) => {
      if (lineHasPrivateTrackString(line)) {
        errors.push(
          `${file.path}:${index + 1}: private-track string in the public tree; strip it in the export rewrite, or add the path to EXEMPT_PATHS only if the file's job is to name the scrub patterns`,
        );
      }
      for (const term of local) {
        if (term.matches(line)) errors.push(`${file.path}:${index + 1}: matches the local deny-list (${term.source})`);
      }
    });
  }
  return errors;
}

export function scrubCheckSources(repoRoot: string): SourceFile[] {
  return execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "")
    .map((path) => ({ path, source: readFileSync(join(repoRoot, path), "utf8") }));
}

export function validateScrubCheck(repoRoot: string, local: LocalTerm[] = []): string[] {
  return scrubCheckErrors(scrubCheckSources(repoRoot), local);
}

export interface TextRule {
  id: string;
  /** Names the rule in the report and tells the author what to do. */
  message: string;
  matches: (line: string) => boolean;
}

function regexRule(id: string, message: string, pattern: RegExp): TextRule {
  return { id, message, matches: (line) => pattern.test(line) };
}

const HOME_PLACEHOLDERS = "(?:user|username|you|name|me|runner|example|root)(?![A-Za-z0-9_-])|[$<{%~.]";
const KEY_ALLOWED_PREFIXES = new Set([
  "ADR", "UTF", "ISO", "SHA", "CVE", "RFC", "HTTP", "TLS", "SSL", "AES", "RSA", "MD", "PEP", "GPT", "NFC", "NFD", "NFKC", "ECMA", "IEEE", "ES", "TS", "JS", "X", "H", "WPA", "SO", "WCAG",
]);
const PERSON_NOUN = "(?:my|his|her|their|the owner'?s?|the maintainer'?s?)";
const GO_AHEAD = "(?:ok|okay|approval|go-ahead|consent|permission|sign-off|say-so)";

function hasPersonalKey(line: string): boolean {
  for (const match of line.matchAll(/(?<![A-Za-z0-9_-])([A-Z][A-Z0-9]{1,9})-(\d+)(?![A-Za-z0-9_])/g)) {
    if (!KEY_ALLOWED_PREFIXES.has(match[1])) return true;
  }
  return false;
}

function hasEmail(line: string): boolean {
  for (const match of line.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g)) {
    const local = match[0].slice(0, match[0].indexOf("@")).toLowerCase();
    const host = match[1].toLowerCase();
    if (local === "git" || local.startsWith("noreply") || local.endsWith(".noreply") || host.endsWith("noreply.github.com")) continue;
    if (/(^|\.)example\.(com|org|net)$/.test(host) || host === "localhost") continue;
    return true;
  }
  return false;
}

/**
 * Generic, public-safe rules for text posted to GitHub: an issue, a pull request
 * description or a comment. No rule names a private person, host or organisation;
 * those terms come from the optional local deny-list.
 */
export const TEXT_RULES: TextRule[] = [
  {
    id: "private-track",
    message: "string of the private track (the file check's pattern, with word boundaries)",
    matches: (line) => new RegExp(TEXT_PRIVATE_TRACK_SOURCE, "i").test(line),
  },
  regexRule(
    "private-ip",
    "private or shared-address-space IPv4 address, or an internal host suffix",
    /(?<![\d.])(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})(?![\d])|\.(?:ts\.net|home\.arpa|lan)(?![A-Za-z0-9-])/i,
  ),
  regexRule(
    "home-path",
    "absolute path under a user's home directory; use a placeholder such as /home/user",
    new RegExp(
      `(?<![\\w.\\-/])/(?:Users|home)/(?!${HOME_PLACEHOLDERS})[A-Za-z0-9._-]+|[A-Za-z]:\\\\Users\\\\(?!${HOME_PLACEHOLDERS})[A-Za-z0-9._-]+`,
      "i",
    ),
  ),
  {
    id: "tracker-key",
    message: "issue-tracker key (ABC-123); link the public issue or leave it out",
    matches: hasPersonalKey,
  },
  regexRule("tracker-url", "issue-tracker URL", /linear\.app\/|atlassian\.net\/(?:browse|jira)|dev\.azure\.com\//i),
  { id: "email", message: "email address", matches: hasEmail },
  regexRule(
    "secret",
    "token, key or secret reference",
    /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bsk-[A-Za-z0-9_-]{20,}|\bxox[baprs]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bop:\/\/[^\s)]+|-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  ),
  regexRule(
    "personal-go-ahead",
    "wording that ties an action to one person's go-ahead; state the project rule instead",
    new RegExp(
      `\\b(?:with|without|after|before|on|only with|only after)\\s+${PERSON_NOUN}\\s+${GO_AHEAD}\\b|\\b(?:my|his|her)\\s+${GO_AHEAD}\\b|\\b(?:ask|check with|wait for)\\s+(?:my|his|her)\\b`,
      "i",
    ),
  ),
  {
    id: "named-go-ahead",
    message: "wording that ties an action to a named person's go-ahead; state the project rule instead",
    matches: (line) =>
      /\b[Aa]pproval (?:of|from|by) [A-Z]\p{L}+/u.test(line) ||
      /\b[A-Z]\p{Ll}+['\u2019]s (?:ok|okay|approval|go-ahead|consent|permission|sign-off)\b/u.test(line),
  },
  regexRule(
    "own-setup",
    "mention of one's own machines, tooling or assistants as actors; describe the code change instead",
    /\b(?:my|our|his|her)\s+(?:bots?|assistants?|agents?|laptop|desktop|workstation|homelab|home server|machines?|mac|macbook|imac)\b|\b(?:the|this)\s+(?:bot|assistant)\s+(?:keeps?|kept|asked|decided|ran|did|wrote|opened|merged|created|posted|put|pushed|should|must|will|forgot|missed|broke)\b|\b(?:homelab|tailnet)\b/i,
  ),
  regexRule(
    "ai-attribution",
    "AI attribution; this repository takes none",
    /^\s*co-authored-by:|\bgenerated (?:with|by) (?:claude|chatgpt|gpt|copilot|cursor|gemini|grok|an? ai\b)|\u{1F916}/iu,
  ),
  regexRule("non-english", "non-English letters; issues and pull requests are English only", /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/),
];

export const LOCAL_FILE_NAME = ".scrub-local.txt";
export const LOCAL_ENV_VAR = "NERDWAY_SCRUB_LOCAL";

export interface LocalTerm {
  source: string;
  matches: (line: string) => boolean;
}

/**
 * One term per line. A literal is matched case-insensitively anywhere in the line;
 * `re:<pattern>` is a case-insensitive regular expression. `#` starts a comment line.
 */
export function parseLocalTerms(source: string, origin = LOCAL_FILE_NAME): { terms: LocalTerm[]; errors: string[] } {
  const terms: LocalTerm[] = [];
  const errors: string[] = [];
  source.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    const where = `${origin}:${index + 1}`;
    if (line.startsWith("re:")) {
      const pattern = line.slice(3);
      try {
        const regex = new RegExp(pattern, "i");
        terms.push({ source: where, matches: (text) => regex.test(text) });
      } catch {
        errors.push(`${where}: not a valid regular expression: ${pattern}`);
      }
      return;
    }
    const needle = line.toLowerCase();
    terms.push({ source: where, matches: (text) => text.toLowerCase().includes(needle) });
  });
  return { terms, errors };
}

/** Reads the deny-list named by NERDWAY_SCRUB_LOCAL, else `.scrub-local.txt` at the repository root. A missing default file is not an error. */
export function loadLocalTerms(
  repoRoot: string,
  env: Record<string, string | undefined> = process.env,
): { terms: LocalTerm[]; errors: string[] } {
  const named = env[LOCAL_ENV_VAR];
  const path = named !== undefined && named !== "" ? named : join(repoRoot, LOCAL_FILE_NAME);
  if (!existsSync(path)) {
    return { terms: [], errors: named !== undefined && named !== "" ? [`${LOCAL_ENV_VAR} names ${path}, which does not exist`] : [] };
  }
  return parseLocalTerms(readFileSync(path, "utf8"), named !== undefined && named !== "" ? path : LOCAL_FILE_NAME);
}

function excerpt(line: string): string {
  const flat = line.trim();
  return flat.length > 160 ? `${flat.slice(0, 157)}...` : flat;
}

/** Checks one text, such as an issue body. Every line that breaks a rule is reported once per rule. */
export function scrubTextErrors(label: string, text: string, local: LocalTerm[] = []): string[] {
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    for (const rule of TEXT_RULES) {
      if (rule.matches(line)) errors.push(`${label}:${index + 1}: [${rule.id}] ${rule.message}: ${excerpt(line)}`);
    }
    for (const term of local) {
      if (term.matches(line)) errors.push(`${label}:${index + 1}: [local-deny-list] matches ${term.source}: ${excerpt(line)}`);
    }
  });
  return errors;
}
