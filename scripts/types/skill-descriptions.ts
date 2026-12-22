import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { readFrontmatter } from "../lib/yaml.ts";

export interface SkillSource {
  name: string;
  source: string;
}

export const DESCRIPTION_LIMIT = 300;
export const TRIGGERS_FILE = "skill-triggers.json";

type Listing = { name: string; text: string; userOnly: boolean; error?: string };

function listingOf({ name, source }: SkillSource): Listing {
  const { fields, error } = readFrontmatter(source);
  const parts = [fields.description, fields.when_to_use].filter((part): part is string => typeof part === "string");
  const text = parts.join(" ").replace(/\s+/g, " ").trim();
  const missing = typeof fields.description === "string" && text !== "" ? undefined : "no description";
  return { name, text, userOnly: fields["disable-model-invocation"] === true, error: error ?? missing };
}

export function lengthErrors(skills: SkillSource[]): string[] {
  return skills.map(listingOf).flatMap(({ name, text, userOnly, error }) => {
    if (error !== undefined) return [`${name}: ${error}`];
    const length = [...text].length;
    return userOnly || length <= DESCRIPTION_LIMIT ? [] : [`${name}: description is ${length} characters, the limit is ${DESCRIPTION_LIMIT}`];
  });
}

function isTriggerMap(value: unknown): value is Record<string, string[]> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((phrases) => Array.isArray(phrases) && phrases.every((phrase) => typeof phrase === "string" && phrase.trim() !== ""));
}

function holdsPhrase(text: string, phrase: string): boolean {
  const literal = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

export function triggerErrors(skills: SkillSource[], triggers: unknown): string[] {
  if (!isTriggerMap(triggers)) return [`${TRIGGERS_FILE} must map each skill name to a list of non-empty phrases`];
  const listings = skills.map(listingOf);
  const phraseErrors = listings
    .filter(({ userOnly }) => !userOnly)
    .flatMap(({ name, text }) => {
      const phrases = Object.hasOwn(triggers, name) ? triggers[name] : [];
      if (phrases.length === 0) return [`${name}: no trigger phrases in ${TRIGGERS_FILE}`];
      return phrases.filter((phrase) => !holdsPhrase(text, phrase)).map((phrase) => `${name}: the description lacks the trigger phrase "${phrase}"`);
    });
  const entryErrors = Object.keys(triggers).flatMap((name) => {
    const listing = listings.find((candidate) => candidate.name === name);
    if (listing === undefined) return [`${name}: listed in ${TRIGGERS_FILE}, but there is no such skill`];
    return listing.userOnly ? [`${name}: listed in ${TRIGGERS_FILE}, but only the user can start it`] : [];
  });
  return [...phraseErrors, ...entryErrors];
}

export function readSkillDescriptions(repoRoot: string): { skills: SkillSource[]; triggers: unknown } {
  const skills = readdirSync(join(repoRoot, "skills"))
    .map((name) => ({ name, path: join(repoRoot, "skills", name, "SKILL.md") }))
    .filter(({ path }) => existsSync(path))
    .map(({ name, path }) => ({ name, source: readFileSync(path, "utf8") }));
  return { skills, triggers: JSON.parse(readFileSync(join(repoRoot, TRIGGERS_FILE), "utf8")) };
}
