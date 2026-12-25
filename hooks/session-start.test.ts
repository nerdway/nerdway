import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { resolveSlug } from "../scripts/lib/nerdway-config.ts";
import {
  enforceBudget,
  projectConfigured,
  projectDirectory,
  renderSession,
  renderSessionOutput,
  trimPage,
  type SessionOptions,
} from "./session-start.ts";

const ALWAYS_PAGE = [
  "preamble\n",
  "## Purpose\n",
  "why\n",
  "## Gotchas\n",
  "watch this\n",
  "## Stack\n",
  "node\n",
  "## Decisions\n",
  "old\n",
].join("");

function options(root: string, projectDir: string, extra: Partial<SessionOptions> = {}): SessionOptions {
  return {
    vault: join(root, "vault"),
    aliasesPath: join(root, "aliases"),
    killSwitchPath: join(root, "kill"),
    budget: 8192,
    projectDir,
    gitRemote: () => "",
    ...extra,
  };
}

function contextOf(output: string): string {
  assert.equal(output.startsWith('{"additional_context": "'), true);
  assert.equal(output.endsWith("\n"), true);
  const parsed: unknown = JSON.parse(output);
  assert.equal(typeof parsed, "object");
  assert.equal(parsed !== null, true);
  const record = parsed as { additional_context: unknown };
  assert.equal(typeof record.additional_context, "string");
  return record.additional_context;
}

test("trimPage keeps the whitelist and names every other section", () => {
  const path = "/vault/entities/projects/demo.md";
  const trimmed = trimPage(ALWAYS_PAGE, path);
  assert.equal(trimmed.includes("## Purpose\n"), true);
  assert.equal(trimmed.includes("## Stack\n"), true);
  assert.equal(trimmed.includes("## Gotchas"), false);
  assert.equal(trimmed.includes("## Decisions"), false);
  assert.equal(
    trimmed.includes(
      `[omitted: Gotchas, Decisions — read ${path} before debugging or when a decision's rationale matters]`,
    ),
    true,
  );
});

test("enforceBudget leaves a short page intact and drops a cut-off byte", () => {
  const path = "/page.md";
  assert.equal(enforceBudget("abc", 10, path), "abc");
  const marker = `\n[truncated — read full page: ${path}]\n`;
  const budget = Buffer.byteLength(marker) + 6;
  const cut = enforceBudget(`${"x".repeat(5)}ł${"y".repeat(Buffer.byteLength(marker))}`, budget, path);
  assert.equal(cut.startsWith("xxxxx"), true);
  assert.equal(cut.includes("ł"), false);
  assert.equal(cut.includes("\uFFFD"), false);
  assert.equal(cut.endsWith(marker), true);
});

test("a kill switch or a project inside the vault injects nothing", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-"));
  try {
    const project = join(root, "project");
    mkdirSync(project);
    writeFileSync(join(root, "kill"), "");
    assert.equal(contextOf(renderSession(options(root, project))), "");

    rmSync(join(root, "kill"));
    writeFileSync(join(project, ".nerdbrain-disabled"), "");
    assert.equal(contextOf(renderSession(options(root, project))), "");

    rmSync(join(project, ".nerdbrain-disabled"));
    const vault = join(root, "vault");
    const inside = join(vault, "notes");
    mkdirSync(inside, { recursive: true });
    assert.equal(contextOf(renderSession(options(root, inside))), "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("slug comes from the slug file, else the remote, else the directory name", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-"));
  try {
    const project = join(root, "My Project");
    mkdirSync(project);
    writeFileSync(join(project, ".nerdbrain-slug"), "Git Hub/Slug!!!\nsecond\n");
    const fromFile = contextOf(renderSession(options(root, project)));
    assert.equal(fromFile.includes("slug: `itublug`"), true);

    rmSync(join(project, ".nerdbrain-slug"));
    writeFileSync(join(root, "aliases"), "github.com=gh\n");
    const fromRemote = contextOf(
      renderSession(options(root, project, { gitRemote: () => "git@github.com:nerdway/Plugin.git" })),
    );
    assert.equal(fromRemote.includes("slug: `gh-nerdway-plugin`"), true);

    const fromDir = contextOf(renderSession(options(root, project, { gitRemote: () => "" })));
    assert.equal(fromDir.includes("slug: `myproject`"), true);
    assert.equal(fromDir.includes("tier: `none`"), true);
    assert.equal(fromDir.includes("## Project not yet in nerdbrain wiki"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an existing page is trimmed into the inject and a missing vault stays a stub", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-"));
  try {
    const project = join(root, "demo");
    const vault = join(root, "vault");
    mkdirSync(join(vault, "entities", "projects"), { recursive: true });
    mkdirSync(project);
    writeFileSync(join(project, ".nerdbrain-slug"), "demo\n");
    writeFileSync(join(vault, "entities", "projects", "demo.md"), ALWAYS_PAGE);
    const page = contextOf(renderSession(options(root, project)));
    assert.equal(page.includes("tier: `file`"), true);
    assert.equal(page.includes("## Project page from nerdbrain wiki"), true);
    assert.equal(page.includes("## Purpose"), true);
    assert.equal(page.includes("## Gotchas"), false);
    assert.equal(page.includes("[omitted: Gotchas, Decisions — read "), true);
    assert.equal(page.includes("nerdbrain-wiki"), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("in tier file the Claude Code inject carries exactly the Cursor context", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-"));
  try {
    const project = join(root, "demo");
    const vault = join(root, "vault");
    mkdirSync(join(vault, "entities", "projects"), { recursive: true });
    mkdirSync(project);
    writeFileSync(join(project, ".nerdbrain-slug"), "demo\n");
    writeFileSync(
      join(vault, "entities", "projects", "demo.md"),
      ALWAYS_PAGE.replace("why\n", `why ${"ż".repeat(400)}\n`),
    );
    const markers = { 8192: "[omitted: Gotchas, Decisions — read ", 600: "[truncated — read full page: " };
    for (const [budget, marker] of Object.entries(markers)) {
      const shared = options(root, project, { budget: Number(budget) });
      const cursorOutput = renderSessionOutput(shared, "cursor");
      assert.equal(cursorOutput, renderSession(shared));
      const claude: unknown = JSON.parse(renderSessionOutput(shared, "claude"));
      assert.deepEqual(Object.keys(claude as object), ["hookSpecificOutput"]);
      const output = (claude as { hookSpecificOutput: { hookEventName: unknown; additionalContext: unknown } })
        .hookSpecificOutput;
      assert.equal(output.hookEventName, "SessionStart");
      const cursorContext = contextOf(cursorOutput);
      assert.equal(cursorContext.includes("tier: `file`"), true);
      assert.equal(cursorContext.includes(marker), true);
      assert.equal(output.additionalContext, cursorContext);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an empty Claude Code inject writes nothing", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-"));
  try {
    const project = join(root, "project");
    mkdirSync(project);
    writeFileSync(join(root, "kill"), "");
    assert.equal(renderSessionOutput(options(root, project), "claude"), "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("without a vault directory the inject points at the mcp adapter", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-"));
  try {
    const project = join(root, "demo");
    mkdirSync(project);
    writeFileSync(join(project, ".nerdbrain-slug"), "demo\n");
    const text = contextOf(renderSession(options(root, project)));
    assert.equal(text.includes("slug: `demo`"), true);
    assert.equal(text.includes("tier: `none`"), true);
    assert.equal(text.includes("## Project not yet in nerdbrain wiki"), false);
    assert.equal(/mcp__[a-z]/i.test(text), false);
    assert.equal(text.includes("whatever name the user gave it"), true);
    assert.equal(text.includes("names `"), false);
    assert.equal(text.includes("never used on its tools alone"), true);
    assert.equal(text.includes("only after a yes the tier is `mcp`"), true);
    assert.equal(text.includes("Purpose, Stack, Commands, Conventions, Active context"), true);
    assert.equal(text.includes("`<WIKI>/entities/projects/demo.md`"), true);
    assert.equal(text.includes("`page.read-section`"), true);
    assert.equal(text.includes("`adapters/vault/mcp.md`"), true);
    assert.equal(text.includes("`<H1>::<Section>`"), true);
    assert.equal(text.includes("document map (`page.read`), not the slug"), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the mcp hint names the connector the user pinned and no other", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-"));
  try {
    const project = join(root, "demo");
    mkdirSync(project);
    const text = contextOf(renderSession({ ...options(root, project), connector: "team-notes" }));
    assert.equal(text.includes("(`wiki.connector` names `team-notes`)"), true);
    assert.equal(/mcp__[a-z]/i.test(text), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a vault without the project page keeps the create-page stub", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-"));
  try {
    const project = join(root, "demo");
    mkdirSync(join(root, "vault"));
    mkdirSync(project);
    writeFileSync(join(project, ".nerdbrain-slug"), "demo\n");
    const text = contextOf(renderSession(options(root, project)));
    assert.equal(text.includes("tier: `file`"), true);
    assert.equal(text.includes("## Project not yet in nerdbrain wiki"), true);
    assert.equal(text.includes("page.read-section"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("projectDirectory prefers the first workspace root", () => {
  assert.equal(projectDirectory('{"workspace_roots":["/work/app"]}', "/other"), "/work/app");
  assert.equal(projectDirectory("", "/other"), "/other");
  assert.equal(projectDirectory("not-json", "/other"), "/other");
  assert.equal(projectDirectory('{"workspace_roots":[]}', "/other"), "/other");
});

test("projectDirectory takes the Claude Code cwd before any workspace root", () => {
  assert.equal(projectDirectory('{"cwd":"/claude/app"}', "/other"), "/claude/app");
  assert.equal(projectDirectory('{"cwd":"/claude/app","workspace_roots":["/work/app"]}', "/other"), "/claude/app");
  assert.equal(projectDirectory('{"cwd":""}', "/other"), "/other");
});

test("the script prefers NERDWAY_WIKI over NERDBRAIN_VAULT", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-"));
  try {
    const project = join(root, "demo");
    const wiki = join(root, "nerdway-wiki");
    mkdirSync(project);
    mkdirSync(join(wiki, "entities", "projects"), { recursive: true });
    writeFileSync(join(project, ".nerdbrain-slug"), "demo\n");
    writeFileSync(join(wiki, "entities", "projects", "demo.md"), ALWAYS_PAGE);
    const result = spawnSync(process.execPath, ["hooks/session-start.ts", "--runtime", "cursor"], {
      input: JSON.stringify({ cwd: project }),
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: root,
        NERDWAY_WIKI: wiki,
        NERDBRAIN_VAULT: join(root, "missing-vault"),
      },
    });
    assert.equal(result.status, 0);
    const text = contextOf(result.stdout);
    assert.equal(text.includes("tier: `file`"), true);
    assert.equal(text.includes("## Project page from nerdbrain wiki"), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the script reads stdin and writes the stub for a project with no page", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-"));
  try {
    const project = join(root, "demo");
    mkdirSync(project);
    const result = spawnSync(process.execPath, ["hooks/session-start.ts", "--runtime", "cursor"], {
      input: JSON.stringify({ workspace_roots: [project] }),
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: root,
        NERDBRAIN_VAULT: join(root, "missing-vault"),
        NERDBRAIN_ALIASES: join(root, "aliases"),
        NERDBRAIN_INJECT_BUDGET: "8192",
      },
    });
    assert.equal(result.status, 0);
    const text = contextOf(result.stdout);
    assert.equal(text.includes("slug: `demo`"), true);
    assert.equal(text.includes("tier: `none`"), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the script writes the Claude Code envelope for --runtime claude and by default", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-"));
  try {
    const project = join(root, "demo");
    mkdirSync(project);
    for (const args of [["--runtime", "claude"], []]) {
      const result = spawnSync(process.execPath, ["hooks/session-start.ts", ...args], {
        input: JSON.stringify({ cwd: project }),
        encoding: "utf8",
        env: { ...process.env, HOME: root, NERDBRAIN_VAULT: join(root, "missing-vault") },
      });
      assert.equal(result.status, 0);
      const parsed = JSON.parse(result.stdout) as {
        hookSpecificOutput: { hookEventName: string; additionalContext: string };
      };
      assert.equal(parsed.hookSpecificOutput.hookEventName, "SessionStart");
      assert.equal(parsed.hookSpecificOutput.additionalContext.includes("slug: `demo`"), true);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const DRAIN_LINE = "nerdway: this workstation has the live wiki; drain pending guides: `/nerdway:nerd-personal-docs drain`";

function drainSetup(root: string): { project: string; stampPath: string } {
  const project = join(root, "demo");
  mkdirSync(join(root, "vault"), { recursive: true });
  mkdirSync(project);
  writeFileSync(join(project, ".nerdbrain-slug"), "demo\n");
  return { project, stampPath: join(root, "cache", "drain", "demo.stamp") };
}

test("a workstation with the live wiki and a platform config gets the drain line once a day", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-drain-"));
  try {
    const { project, stampPath } = drainSetup(root);
    const now = Date.parse("2026-11-23T08:00:00Z");
    const drain = { workstation: true, configured: true, stampPath, now };
    const first = contextOf(renderSession(options(root, project, { drain })));
    assert.equal(first.includes(DRAIN_LINE), true);
    const again = contextOf(renderSession(options(root, project, { drain: { ...drain, now: now + 60 * 60 * 1000 } })));
    assert.equal(again.includes(DRAIN_LINE), false);
    const nextDay = contextOf(renderSession(options(root, project, { drain: { ...drain, now: now + 25 * 60 * 60 * 1000 } })));
    assert.equal(nextDay.includes(DRAIN_LINE), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("no drain line on a remote machine, without a wiki directory, or without a platform config", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-drain-"));
  try {
    const { project, stampPath } = drainSetup(root);
    const now = Date.parse("2026-11-23T08:00:00Z");
    for (const drain of [
      { workstation: false, configured: true, stampPath, now },
      { workstation: true, configured: false, stampPath, now },
    ]) {
      assert.equal(contextOf(renderSession(options(root, project, { drain }))).includes(DRAIN_LINE), false, JSON.stringify(drain));
    }
    const noWiki = options(root, project, { vault: join(root, "missing"), drain: { workstation: true, configured: true, stampPath, now } });
    assert.equal(contextOf(renderSession(noWiki)).includes(DRAIN_LINE), false);
    assert.equal(contextOf(renderSession(options(root, project))).includes(DRAIN_LINE), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the drain probe counts a user-located or a repo-located project config as configured", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-configured-"));
  try {
    const project = join(root, "demo");
    const configDir = join(root, "config");
    mkdirSync(project);
    writeFileSync(join(project, ".nerdbrain-slug"), "demo\n");
    const env = { NERDWAY_CONFIG_DIR: configDir };
    const aliases = join(root, "aliases");
    assert.equal(projectConfigured(project, env, root, aliases), false);
    mkdirSync(join(project, ".nerdway"));
    writeFileSync(join(project, ".nerdway", "config.yml"), "tracker: none\n");
    assert.equal(projectConfigured(project, env, root, aliases), true);
    rmSync(join(project, ".nerdway"), { recursive: true });
    mkdirSync(join(configDir, "projects", "demo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "demo", "config.yml"), "tracker: none\n");
    assert.equal(projectConfigured(project, env, root, aliases), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const FAKE_TOKEN = "fakesecret123";

test("the context of a repository whose remote carries a token holds no token", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-token-"));
  try {
    const project = join(root, "demo");
    mkdirSync(project);
    for (const remote of [
      `https://x-access-token:${FAKE_TOKEN}@github.com/acme/app.git`,
      `https://${FAKE_TOKEN}@github.com/acme/app.git`,
    ]) {
      const none = contextOf(renderSession(options(root, project, { gitRemote: () => remote })));
      assert.equal(none.includes("tier: `none`"), true);
      assert.equal(none.includes("slug: `github-com-acme-app`"), true, remote);
      assert.equal(none.includes(FAKE_TOKEN), false, remote);
      mkdirSync(join(root, "vault"), { recursive: true });
      const file = contextOf(renderSession(options(root, project, { gitRemote: () => remote })));
      assert.equal(file.includes("tier: `file`"), true);
      assert.equal(file.includes(FAKE_TOKEN), false, remote);
      rmSync(join(root, "vault"), { recursive: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("with the wiki off the hook prints no wiki text in either runtime, drain line included", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-off-"));
  try {
    const { project, stampPath } = drainSetup(root);
    const drain = { workstation: true, configured: true, stampPath, now: Date.parse("2026-11-23T08:00:00Z") };
    const off = options(root, project, { enabled: false, drain });
    assert.equal(renderSessionOutput(off, "claude"), "");
    assert.equal(contextOf(renderSessionOutput(off, "cursor")), "");
    assert.equal(contextOf(renderSession(options(root, project, { enabled: true }))).includes("slug: `demo`"), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the script prints no wiki text on a machine with no wiki configured", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-bare-"));
  try {
    const project = join(root, "demo");
    mkdirSync(project);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NERDWAY_|NERDBRAIN_|XDG_CONFIG_HOME$|APPDATA$)/.test(key)));
    for (const runtime of ["claude", "cursor"]) {
      const result = spawnSync(process.execPath, ["hooks/session-start.ts", "--runtime", runtime], {
        input: JSON.stringify({ cwd: project }),
        encoding: "utf8",
        env: { ...env, HOME: root, USERPROFILE: root, NERDWAY_CONFIG_DIR: join(root, "config") },
      });
      assert.equal(result.status, 0, result.stderr);
      if (runtime === "claude") assert.equal(result.stdout, "");
      else assert.equal(contextOf(result.stdout), "");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function namesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true }).map(String);
}

test("after one run of the hook no output and no file name carries the remote's token", () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "session-start-token-")));
  try {
    const project = join(root, "demo");
    const configDir = join(root, "config");
    const cache = join(root, "cache");
    const wiki = join(root, "wiki");
    mkdirSync(wiki);
    assert.equal(spawnSync("git", ["init", "-q", project]).status, 0);
    const remote = `https://${FAKE_TOKEN}@github.com/acme/app.git`;
    assert.equal(spawnSync("git", ["-C", project, "remote", "add", "origin", remote]).status, 0);
    const legacy = `${FAKE_TOKEN}@github-com-acme-app`;
    mkdirSync(join(configDir, "projects", legacy), { recursive: true });
    writeFileSync(join(configDir, "projects", legacy, "config.yml"), "tracker: github\n");
    mkdirSync(join(cache, "drain"), { recursive: true });
    writeFileSync(join(cache, "drain", `${legacy}.stamp`), "seeded\n");

    const result = spawnSync(process.execPath, [join("hooks", "session-start.ts"), "--runtime", "claude"], {
      input: JSON.stringify({ cwd: project }),
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: root,
        NERDWAY_CONFIG_DIR: configDir,
        NERDWAY_CACHE_DIR: cache,
        NERDWAY_MACHINE: "workstation",
        NERDWAY_WIKI: wiki,
        NERDBRAIN_ALIASES: join(root, "aliases"),
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.includes("github-com-acme-app"), true);
    assert.equal(result.stdout.includes(FAKE_TOKEN), false);
    assert.equal(result.stderr.includes(FAKE_TOKEN), false);
    for (const dir of [configDir, cache]) {
      assert.deepEqual(namesUnder(dir).filter((name) => name.includes(FAKE_TOKEN)), [], dir);
    }
    assert.equal(readFileSync(join(configDir, "projects", "github-com-acme-app", "config.yml"), "utf8"), "tracker: github\n");
    assert.equal(readFileSync(join(cache, "drain", "github-com-acme-app.stamp"), "utf8"), "seeded\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the inject sends the reader to the write triggers the plugin ships, not to the user's own rule files", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-triggers-"));
  try {
    const project = join(root, "demo");
    mkdirSync(join(root, "vault", "entities", "projects"), { recursive: true });
    mkdirSync(project);
    writeFileSync(join(project, ".nerdbrain-slug"), "demo\n");
    const stub = contextOf(renderSession(options(root, project)));
    writeFileSync(join(root, "vault", "entities", "projects", "demo.md"), ALWAYS_PAGE);
    const page = contextOf(renderSession(options(root, project)));
    for (const text of [stub, page]) {
      assert.equal(text.includes("skills/nerdbrain-wiki/triggers.md"), true);
      assert.equal(/CLAUDE\.md|AGENTS\.md|user rules/.test(text), false);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the script prints no wiki text when the config cannot be read, since the wiki state is unknown", () => {
  const root = mkdtempSync(join(tmpdir(), "session-start-invalid-"));
  try {
    const project = join(root, "demo");
    const configDir = join(root, "config");
    mkdirSync(project);
    mkdirSync(configDir);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path:\n    nested: x\n");
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NERDWAY_|NERDBRAIN_|XDG_CONFIG_HOME$|APPDATA$)/.test(key)));
    const result = spawnSync(process.execPath, ["hooks/session-start.ts", "--runtime", "claude"], {
      input: JSON.stringify({ cwd: project }),
      encoding: "utf8",
      env: { ...env, HOME: root, USERPROFILE: root, NERDWAY_CONFIG_DIR: configDir },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("session-start and the config share one slug function", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-shared-slug-"));
  try {
    const project = join(root, "demo");
    mkdirSync(project);
    writeFileSync(join(project, ".nerdbrain-slug"), "shared-slug\n");
    const slug = resolveSlug(project);
    assert.equal(slug, "shared-slug");
    const output = renderSession({
      vault: join(root, "vault"),
      aliasesPath: join(root, "aliases"),
      killSwitchPath: join(root, "kill"),
      budget: 8192,
      projectDir: project,
      gitRemote: () => "should-not-run",
    });
    assert.equal(output.includes("slug: `shared-slug`"), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("session-start and the config share one slug for a remote with a token", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-shared-remote-slug-"));
  try {
    const project = join(root, "demo");
    mkdirSync(project);
    const gitRemote = () => "https://x-access-token:fakesecret123@github.com/acme/app.git";
    assert.equal(resolveSlug(project, { gitRemote }), "github-com-acme-app");
    const output = renderSession({
      vault: join(root, "vault"),
      aliasesPath: join(root, "aliases"),
      killSwitchPath: join(root, "kill"),
      budget: 8192,
      projectDir: project,
      gitRemote,
    });
    assert.equal(output.includes("slug: `github-com-acme-app`"), true);
    assert.equal(output.includes("fakesecret123"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
