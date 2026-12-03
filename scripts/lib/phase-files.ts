// The phase files of a skill split by phase (issue #39): the `### Phase files`
// table in SKILL.md names one file per phase, and every phase file next to
// SKILL.md is named there. Templates (`*-template.md`) and SKILL.md itself are
// not phase files.

export const PHASE_TABLE_HEADING = "### Phase files";

const FILE_CELL_RE = /`([a-z0-9-]+\.md)`/;

export function isPhaseFileName(name: string): boolean {
  return name.endsWith(".md") && name !== "SKILL.md" && !name.endsWith("-template.md");
}

// File names in the second column of the table under PHASE_TABLE_HEADING, in
// table order. An absent heading yields an empty list.
export function phaseFilesFromSkill(skillText: string): string[] {
  const lines = skillText.replace(/\r\n/g, "\n").split("\n");
  const start = lines.indexOf(PHASE_TABLE_HEADING);
  if (start < 0) return [];
  const files: string[] = [];
  for (let i = start + 1; i < lines.length && !/^#{1,3} /.test(lines[i]); i += 1) {
    const line = lines[i];
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    const match = cells.length >= 2 ? FILE_CELL_RE.exec(cells[1]) : null;
    if (match) files.push(match[1]);
  }
  return files;
}

export interface PhaseFileInput {
  skillText: string;
  // Names of the files in the skill directory (not paths).
  dirFiles: readonly string[];
  // Repo-relative path of the skill directory, e.g. "skills/issue-workflow".
  skillDir: string;
  // `ceilings` of skill-budget.json.
  ceilings: Readonly<Record<string, number>>;
}

export function checkPhaseFiles(input: PhaseFileInput): string[] {
  const errors: string[] = [];
  const named = phaseFilesFromSkill(input.skillText);
  if (named.length === 0) errors.push(`${input.skillDir}/SKILL.md: no \`${PHASE_TABLE_HEADING}\` table naming a phase file`);
  const seen = new Set<string>();
  for (const name of named) {
    if (seen.has(name)) errors.push(`${input.skillDir}/SKILL.md: phase file ${name} is named twice`);
    seen.add(name);
    if (!input.dirFiles.includes(name)) errors.push(`${input.skillDir}/SKILL.md: names phase file ${name}, which does not exist`);
  }
  for (const name of input.dirFiles.filter(isPhaseFileName)) {
    if (!seen.has(name)) errors.push(`${input.skillDir}/${name}: phase file not named in the \`${PHASE_TABLE_HEADING}\` table`);
    if (input.ceilings[`${input.skillDir}/${name}`] === undefined) errors.push(`${input.skillDir}/${name}: no ceiling in skill-budget.json`);
  }
  return errors;
}
