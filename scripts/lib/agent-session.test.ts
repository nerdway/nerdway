import { test } from "node:test";
import assert from "node:assert/strict";

import { agentSessionVariable } from "./agent-session.ts";

test("each variable an agent host sets for its shell marks an agent session", () => {
  for (const name of ["AI_AGENT", "CLAUDECODE", "CLAUDE_CODE", "CURSOR_AGENT", "CODEX_THREAD_ID", "CODEX_CI", "GROK_BOT", "HERMES_AGENT", "HERMES_SESSION_ID"]) {
    assert.equal(agentSessionVariable({ PATH: "/bin", [name]: "1" }), name);
  }
});

test("a person's terminal is not an agent session, inside the Cursor editor either", () => {
  assert.equal(agentSessionVariable({ PATH: "/bin", TERM: "xterm-256color", CURSOR_TRACE_ID: "abc", GEMINI_API_KEY: "k" }), undefined);
});

test("an empty variable does not count", () => {
  assert.equal(agentSessionVariable({ CLAUDECODE: "", AI_AGENT: "" }), undefined);
});
