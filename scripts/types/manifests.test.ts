import { test } from "node:test";
import assert from "node:assert/strict";

import { validateClaudeCodeIsolation, validateManifests } from "./manifests.ts";

function claudePlugin(overrides: Record<string, unknown> = {}) {
  return { name: "nerdway", version: "0.29.0", ...overrides };
}

function marketplace(overrides: Record<string, unknown> = {}) {
  return { metadata: { version: "0.29.0" }, ...overrides };
}

function cursorPlugin(overrides: Record<string, unknown> = {}) {
  return {
    name: "nerdway",
    version: "0.29.0",
    skills: "./skills/",
    agents: "./agents/",
    hooks: "./hooks/cursor.hooks.json",
    ...overrides,
  };
}

const AGENT_PLUGINS_SCHEMA = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";

function agentPlugins(overrides: Record<string, unknown> = {}) {
  return {
    $schema: AGENT_PLUGINS_SCHEMA,
    name: "nerdway",
    version: "0.29.0",
    description: "Daily developer workflow automation.",
    ...overrides,
  };
}

function set(overrides: {
  claudePlugin?: Record<string, unknown>;
  marketplace?: Record<string, unknown>;
  cursorPlugin?: Record<string, unknown>;
  cursorMarketplace?: Record<string, unknown>;
  agentPlugins?: Record<string, unknown>;
} = {}) {
  return {
    claudePlugin: overrides.claudePlugin ?? claudePlugin(),
    marketplace: overrides.marketplace ?? marketplace(),
    cursorPlugin: overrides.cursorPlugin ?? cursorPlugin(),
    cursorMarketplace: overrides.cursorMarketplace ?? marketplace(),
    agentPlugins: overrides.agentPlugins ?? agentPlugins(),
  };
}

const REPO = new Set(["skills/", "agents/", "hooks/cursor.hooks.json"]);
const inRepo = (extra: string[] = []) => {
  const files = new Set([...REPO, ...extra]);
  return (path: string) => files.has(path);
};

test("accepts five matching versions and the closed Cursor schema", () => {
  assert.deepEqual(validateManifests(set()), []);
});

test("rejects when any of the four versions is missing", () => {
  const errors = validateManifests(set({ claudePlugin: claudePlugin({ version: "" }) }));
  assert.ok(errors.some((error) => /missing/i.test(error)));
});

test("rejects a Cursor marketplace without metadata.version", () => {
  const errors = validateManifests(set({ cursorMarketplace: { metadata: {} } }));
  assert.ok(errors.some((error) => error.includes(".cursor-plugin/marketplace.json metadata.version: version is missing")));
});

test("rejects a Cursor marketplace whose metadata.version lags the plugin", () => {
  const errors = validateManifests(set({ cursorMarketplace: marketplace({ metadata: { version: "0.28.0" } }) }));
  assert.ok(errors.some((error) => /disagree/i.test(error) && error.includes(".cursor-plugin/marketplace.json metadata.version: 0.28.0")));
});

test("rejects a root manifest whose version lags the plugin", () => {
  const errors = validateManifests(set({ agentPlugins: agentPlugins({ version: "0.28.0" }) }));
  assert.ok(errors.some((error) => /disagree/i.test(error) && error.includes("plugin.json version: 0.28.0")));
});

test("rejects a root manifest whose name differs from the Claude Code plugin", () => {
  const errors = validateManifests(set({ agentPlugins: agentPlugins({ name: "nerdway-plugin" }) }));
  assert.ok(errors.some((error) => error === "plugin.json: name \"nerdway-plugin\" differs from .claude-plugin/plugin.json name \"nerdway\""));
});

test("rejects when the four versions disagree", () => {
  const errors = validateManifests(set({ cursorPlugin: cursorPlugin({ version: "0.30.0" }) }));
  assert.ok(errors.some((error) => /disagree/i.test(error)));
  assert.ok(errors.some((error) => error.includes("0.29.0")));
  assert.ok(errors.some((error) => error.includes("0.30.0")));
});

test("rejects a Cursor Plugin field outside its schema", () => {
  const errors = validateManifests(set({ cursorPlugin: cursorPlugin({ extra: true }) }));
  assert.ok(errors.some((error) => /extra/.test(error) && /cursor plugin/i.test(error)));
});

test("rejects a Cursor Plugin missing name", () => {
  const raw = cursorPlugin();
  delete raw.name;
  const errors = validateManifests(set({ cursorPlugin: raw }));
  assert.ok(errors.some((error) => /name/.test(error) && /cursor plugin/i.test(error)));
});

test("accepts Cursor files kept out of Claude Code's convention paths", () => {
  assert.deepEqual(validateClaudeCodeIsolation(cursorPlugin(), inRepo()), []);
});

const CLAUDE_CODE_HOOKS = {
  hooks: {
    SessionStart: [{ matcher: "startup|resume|clear", hooks: [{ type: "command", command: "x", timeout: 10 }] }],
  },
};
const CURSOR_HOOKS = { version: 1, hooks: { sessionStart: [{ command: "x" }] } };

const readingHooks = (content: unknown) => (path: string) => (path === "hooks/hooks.json" ? content : null);
const readingPluginJson = (content: unknown) => (path: string) => (path === "plugin.json" ? content : null);

test("accepts hooks/hooks.json in Claude Code's own format", () => {
  const errors = validateClaudeCodeIsolation(cursorPlugin(), inRepo(["hooks/hooks.json"]), readingHooks(CLAUDE_CODE_HOOKS));
  assert.deepEqual(errors, []);
});

test("rejects hooks/hooks.json in Cursor's format, which Claude Code auto-discovers and misreads", () => {
  const errors = validateClaudeCodeIsolation(cursorPlugin(), inRepo(["hooks/hooks.json"]), readingHooks(CURSOR_HOOKS));
  assert.ok(errors.some((error) => error.startsWith("hooks/hooks.json:")));
});

test("rejects hooks/hooks.json whose events are not Claude Code's PascalCase names", () => {
  const camel = { hooks: { sessionStart: [{ matcher: "startup", hooks: [{ type: "command", command: "x" }] }] } };
  const errors = validateClaudeCodeIsolation(cursorPlugin(), inRepo(["hooks/hooks.json"]), readingHooks(camel));
  assert.ok(errors.some((error) => error.startsWith("hooks/hooks.json:")));
});

test("accepts a root plugin.json that is an Agent Plugins manifest", () => {
  const errors = validateClaudeCodeIsolation(cursorPlugin(), inRepo(["plugin.json"]), readingPluginJson(agentPlugins()));
  assert.deepEqual(errors, []);
});

test("rejects a root plugin.json in Cursor's shape, which Claude Code would misread", () => {
  const errors = validateClaudeCodeIsolation(cursorPlugin(), inRepo(["plugin.json"]), readingPluginJson(cursorPlugin()));
  assert.ok(errors.some((error) => error.startsWith("plugin.json:")));
});

test("rejects a root plugin.json that carries component paths under an Agent Plugins schema", () => {
  const forged = agentPlugins({ hooks: "./hooks/cursor.hooks.json" });
  const errors = validateClaudeCodeIsolation(cursorPlugin(), inRepo(["plugin.json"]), readingPluginJson(forged));
  assert.ok(errors.some((error) => error.startsWith("plugin.json:")));
});

test("rejects a root plugin.json that carries an extensions block, whose contents the guard cannot see", () => {
  const nested = agentPlugins({ extensions: { "com.example.client": { hooks: "./hooks/cursor.hooks.json" } } });
  const errors = validateClaudeCodeIsolation(cursorPlugin(), inRepo(["plugin.json"]), readingPluginJson(nested));
  assert.ok(errors.some((error) => error.startsWith("plugin.json:")));
});

test("rejects a Cursor manifest pointing hooks at hooks/hooks.json", () => {
  const errors = validateClaudeCodeIsolation(
    cursorPlugin({ hooks: "./hooks/hooks.json" }),
    inRepo(["hooks/hooks.json"]),
  );
  assert.ok(errors.some((error) => /auto-discovers/.test(error)));
});

test("rejects a Cursor manifest without an explicit hooks path", () => {
  const raw = cursorPlugin();
  delete raw.hooks;
  const errors = validateClaudeCodeIsolation(raw, inRepo());
  assert.ok(errors.some((error) => /hooks must name/.test(error)));
});

test("rejects a Cursor manifest path that does not exist", () => {
  const errors = validateClaudeCodeIsolation(cursorPlugin({ agents: "./missing/" }), inRepo());
  assert.ok(errors.some((error) => /agents path "\.\/missing\/" does not exist/.test(error)));
});
