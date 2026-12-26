const AGENT_SESSION_VARIABLES = ["AI_AGENT", "CLAUDECODE", "CLAUDE_CODE", "CURSOR_AGENT", "CODEX_THREAD_ID", "CODEX_CI", "GROK_BOT", "HERMES_AGENT", "HERMES_SESSION_ID"];

export function agentSessionVariable(env: Record<string, string | undefined>): string | undefined {
  return AGENT_SESSION_VARIABLES.find((name) => (env[name] ?? "") !== "");
}
