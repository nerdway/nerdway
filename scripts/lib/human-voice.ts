export type VoiceFinding = { rule: string; reason: string; line: number };

export type VoiceOptions = { agentRefs?: readonly string[]; maxChars?: number; maxListItems?: number };

export const DEFAULT_MAX_CHARS = 1500;
export const DEFAULT_MAX_LIST_ITEMS = 6;

const TOOL_NAMES: readonly RegExp[] = [
  /\bClaude\b/,
  /\bAnthropic\b/,
  /\b(?:Chat)?GPT(?:-\w+)?\b/,
  /\bOpenAI\b/,
  /\bCopilot\b/,
  /\bGemini\b/,
  /\bLLMs?\b/,
  /\blanguage model\b/i,
  /\bas an AI\b/i,
  /\bAI (?:assistant|agent|model)\b/i,
  /\bCursor (?:agent|IDE|AI)\b/i,
  /\bGenerated (?:with|by)\b/i,
  /\bCo-authored-by\b/i,
];

const WORKFLOW_TERMS: readonly RegExp[] = [
  /\bimplementation plan\b/i,
  /\bgrill(?:ed|ing)?\b/i,
  /\bcheckpoints?\b/i,
  /\bsession summary\b/i,
  /\breadiness description\b/i,
  /\bcriteria verification\b/i,
  /\bworkflow phase\b/i,
  /\bagent (?:issue|tracker)\b/i,
  /\bsub-?agents?\b/i,
  /\b(?:issue-workflow|issue-writer|issue-close|auto-issue-mode|nerd-personal-docs|nerdbrain-wiki)\b/,
];

function finding(rule: string, reason: string, line: number): VoiceFinding {
  return { rule, reason, line };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function checkHumanVoice(text: string, options: VoiceOptions = {}): VoiceFinding[] {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const maxListItems = options.maxListItems ?? DEFAULT_MAX_LIST_ITEMS;
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const findings: VoiceFinding[] = [];
  let listItems = 0;
  let fenceLines = 0;
  let inFence = false;
  lines.forEach((line, index) => {
    const at = index + 1;
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) {
      fenceLines += 1;
      return;
    }
    if (/^\s{0,3}#{1,6}\s/.test(line)) findings.push(finding("heading", "headings make a reply read like a generated report", at));
    if (/^\s*[-*+]\s+\[[ xX]\]/.test(line)) findings.push(finding("checklist", "checklists belong to the working record, not the conversation", at));
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[index + 1] ?? "")) {
      findings.push(finding("table", "tables are a structured dump; say it in a sentence or two", at));
    }
    if (/<details\b/i.test(line)) findings.push(finding("details", "collapsed blocks are for the working record", at));
    if (/^\s*(?:phase|step|stage)\s*\d+\s*[:.)-]/i.test(line)) findings.push(finding("phase-log", "step-by-step phase logs are the working record", at));
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) listItems += 1;
    for (const pattern of TOOL_NAMES) {
      if (pattern.test(line)) findings.push(finding("tool-name", `names a tool or model (${pattern.exec(line)?.[0]})`, at));
    }
    for (const pattern of WORKFLOW_TERMS) {
      if (pattern.test(line)) findings.push(finding("workflow-term", `uses internal workflow vocabulary (${pattern.exec(line)?.[0]})`, at));
    }
    for (const ref of options.agentRefs ?? []) {
      if (ref.trim().length > 0 && new RegExp(escapeRegExp(ref.trim()), "i").test(line)) {
        findings.push(finding("agent-reference", "references the agent issue or the agent tracker", at));
      }
    }
  });
  if (listItems > maxListItems) findings.push(finding("long-list", `${listItems} list items; a reply this structured reads like a dump`, 0));
  if (fenceLines > 15) findings.push(finding("long-code", `${fenceLines} lines of code; link the change instead of pasting it`, 0));
  if (text.trim().length > maxChars) findings.push(finding("too-long", `${text.trim().length} characters; keep a reply short (at most ${maxChars})`, 0));
  if (text.trim().length === 0) findings.push(finding("empty", "nothing to post", 0));
  return findings;
}
