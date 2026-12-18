import { compareVersions } from "./version.ts";

const VERSION_HEADING = /^## (\d+\.\d+\.\d+)$/;
const SECTION_HEADING = /^## /;

type Section = { version: string; text: string };

function sections(text: string): Section[] {
  const found: Section[] = [];
  let current: { version: string; lines: string[] } | null = null;
  const close = () => {
    if (current === null) return;
    const lines = [...current.lines];
    while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
    found.push({ version: current.version, text: lines.join("\n") });
    current = null;
  };
  for (const line of text.split(/\r?\n/)) {
    if (SECTION_HEADING.test(line)) {
      close();
      const match = VERSION_HEADING.exec(line);
      if (match) current = { version: match[1], lines: [line] };
      continue;
    }
    current?.lines.push(line);
  }
  close();
  return found;
}

export function changelogVersions(text: string): string[] {
  return sections(text).map((section) => section.version);
}

export function changelogSections(text: string, range: { after: string | null; upTo: string }): string {
  const picked = sections(text).filter(
    (section) =>
      compareVersions(section.version, range.upTo) <= 0 &&
      (range.after === null || compareVersions(section.version, range.after) > 0),
  );
  return picked.length === 0 ? "" : `${picked.map((section) => section.text).join("\n\n")}\n`;
}

export function changelogErrors(text: string | null, version: string): string[] {
  if (text === null) return [`CHANGELOG.md is missing; add it with a \`## ${version}\` section`];
  if (changelogVersions(text).includes(version)) return [];
  return [`CHANGELOG.md: no entry for the manifest version ${version}; add a \`## ${version}\` section`];
}
