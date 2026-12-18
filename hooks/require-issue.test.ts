import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import type { IssueGate } from "../scripts/lib/issue-gate.ts";
import {
  branchHasIssue,
  commitMessageSource,
  decideGate,
  exemptBranch,
  gitInvocations,
  messageHasIssue,
  pushRefs,
  tagOnlyPush,
  reminderText,
  runHook,
  stampPath,
  STAMP_MAX_AGE_MS,
  writeStamp,
  type Platform,
  type Probe,
} from "./require-issue.ts";

const LINEAR: Platform = { tracker: "linear", vcs: "github", linear: { team: "DEMO", project: "x" } };
const JIRA: Platform = { tracker: "jira", vcs: "github", jira: { site: "acme.atlassian.net", project: "PROJ" } };
const GITHUB: Platform = { tracker: "github", vcs: "github", github: { owner: "acme", repo: "app" } };
const GITLAB: Platform = { tracker: "gitlab", vcs: "gitlab" };
const ADO: Platform = { tracker: "ado", vcs: "ado" };
const NONE: Platform = { tracker: "none", vcs: "github" };

const DEFAULT_GATE: IssueGate = { enabled: true, exemptPrefixes: ["feature/", "hotfix/"] };

type ProbeOptions = { gate?: IssueGate | null; files?: Record<string, string>; sessions?: Set<string> };

function probe(platform: Platform | null, branch: string | null, refs: string[] = [], options: ProbeOptions = {}): Probe {
  const files = options.files ?? {};
  const sessions = options.sessions ?? new Set<string>();
  return {
    platformFor: () => platform,
    gateFor: () => (options.gate === undefined ? DEFAULT_GATE : options.gate),
    branchFor: () => branch,
    refExists: (_dir, ref) => refs.includes(ref),
    readFile: (path) => files[path] ?? null,
    reminded: (session) => sessions.has(session),
    remember: (session) => {
      sessions.add(session);
    },
  };
}

function gate(command: string, platform: Platform | null, branch: string | null, env: NodeJS.ProcessEnv = {}, refs: string[] = [], options: ProbeOptions = {}) {
  return decideGate(command, "/repo", env, probe(platform, branch, refs, options)).decision;
}

const TAGS = ["refs/tags/v1.2.3", "refs/tags/acme-app--v0.18.0", "refs/tags/both", "refs/heads/both"];
const isTag = (name: string) => TAGS.includes(`refs/tags/${name}`) && !TAGS.includes(`refs/heads/${name}`);

test("Linear: the team key from the config, any letter case, anywhere in the branch", () => {
  assert.equal(branchHasIssue("demo-432-plugin-hook", LINEAR), true);
  assert.equal(branchHasIssue("DEMO-432", LINEAR), true);
  assert.equal(branchHasIssue("feature/demo-12-x", LINEAR), true);
  assert.equal(branchHasIssue("sprint-24-demo-456-fix", LINEAR), true);
});

test("Linear: another team key, a key glued to letters or a bare word is no issue ID", () => {
  assert.equal(branchHasIssue("eng-12-x", LINEAR), false);
  assert.equal(branchHasIssue("xdemo-12", LINEAR), false);
  assert.equal(branchHasIssue("main", LINEAR), false);
  assert.equal(branchHasIssue("demo-fix", LINEAR), false);
});

test("Linear without a team key accepts any letters-digits ID", () => {
  const platform: Platform = { tracker: "linear", vcs: "github" };
  assert.equal(branchHasIssue("eng-12-x", platform), true);
  assert.equal(branchHasIssue("main", platform), false);
});

test("Jira: the project key from the config, any letter case, anywhere in the branch", () => {
  assert.equal(branchHasIssue("proj-123-plugin-hook", JIRA), true);
  assert.equal(branchHasIssue("PROJ-123", JIRA), true);
  assert.equal(branchHasIssue("feature/proj-12-x", JIRA), true);
  assert.equal(branchHasIssue("sprint-24-proj-456-fix", JIRA), true);
});

test("Jira: another project key, a key glued to letters or a bare word is no issue ID", () => {
  assert.equal(branchHasIssue("eng-12-x", JIRA), false);
  assert.equal(branchHasIssue("xproj-12", JIRA), false);
  assert.equal(branchHasIssue("main", JIRA), false);
  assert.equal(branchHasIssue("proj-fix", JIRA), false);
  assert.equal(branchHasIssue("123-short-title", JIRA), false);
});

test("Jira without a project key accepts any letters-digits ID", () => {
  const platform: Platform = { tracker: "jira", vcs: "github" };
  assert.equal(branchHasIssue("eng-12-x", platform), true);
  assert.equal(branchHasIssue("main", platform), false);
});

test("GitHub, GitLab and Azure DevOps: the leading number of the branch", () => {
  for (const platform of [GITHUB, GITLAB, ADO]) {
    assert.equal(branchHasIssue("123-fix-login", platform), true);
    assert.equal(branchHasIssue("42", platform), true);
    assert.equal(branchHasIssue("fix-123", platform), false);
    assert.equal(branchHasIssue("main", platform), false);
  }
});

test("GitHub, GitLab and Azure DevOps: the number may start a later path segment or follow the word issue", () => {
  for (const platform of [GITHUB, GITLAB, ADO]) {
    for (const branch of ["fix/123-login", "bugfix/123-login", "jane/123-login", "jane/fix/7", "issue-123", "issue_123", "issue123", "Issue-9-x", "fix/issue-123-x", "fix-issue-123", "issue/123", "issue#123-x", "123-404-page", "refs/heads/123-x", "2026-13-x", "2026-1-x"]) {
      assert.equal(branchHasIssue(branch, platform), true, branch);
    }
  }
});

test("GitHub, GitLab and Azure DevOps: a version, a year-month or a number inside a word is no issue ID", () => {
  for (const platform of [GITHUB, GITLAB, ADO]) {
    for (const branch of ["release/1.4", "release/1.4.2", "1.4-notes", "2026-12-fix", "2026-12", "docs/2026-01-plan", "1999-01-x", "fix-123", "fix123", "tissue-12", "main", "docs/readme", "dependabot/npm/lodash-4.17.21", "claude/session-abc"]) {
      assert.equal(branchHasIssue(branch, platform), false, branch);
    }
  }
});

test("an issue ID in the commit message counts: KEY-123 on Linear and Jira, #123 or AB#123 elsewhere", () => {
  assert.equal(messageHasIssue("Poprawka (DEMO-432)", LINEAR), true);
  assert.equal(messageHasIssue("Poprawka", LINEAR), false);
  assert.equal(messageHasIssue("Poprawka (PROJ-88)", JIRA), true);
  assert.equal(messageHasIssue("Poprawka (ENG-88)", JIRA), false);
  assert.equal(messageHasIssue("Fix login #123", GITHUB), true);
  assert.equal(messageHasIssue("Fix AB#77", ADO), true);
  assert.equal(messageHasIssue("Fix login", GITLAB), false);
});

test("gitInvocations finds commit and push only, through chains, env prefixes and git options", () => {
  assert.deepEqual(
    gitInvocations("npm test && FOO=1 git -C sub commit -m 'a b'; git push").map((item) => [item.subcommand, item.dir]),
    [
      ["commit", "sub"],
      ["push", null],
    ],
  );
  assert.deepEqual(gitInvocations("git status && git log --oneline"), []);
  assert.deepEqual(gitInvocations('echo "git commit -m x"'), []);
  assert.deepEqual(gitInvocations("git commit-tree HEAD^{tree}"), []);
  assert.deepEqual(gitInvocations("grep -r 'git push' docs"), []);
  assert.equal(gitInvocations("x=$(git commit -m y)").length, 1);
  assert.equal(gitInvocations("/usr/bin/git --no-pager -c core.editor=true commit --amend").length, 1);
});

test("commitMessageSource reads -m, -am, -mText and --message as text", () => {
  assert.deepEqual(commitMessageSource(["-m", "one", "-m", "two"]), { kind: "text", text: "one\ntwo" });
  assert.deepEqual(commitMessageSource(["-am", "all"]), { kind: "text", text: "all" });
  assert.deepEqual(commitMessageSource(["-mglued"]), { kind: "text", text: "glued" });
  assert.deepEqual(commitMessageSource(["--message=eq", "--message", "sp"]), { kind: "text", text: "eq\nsp" });
});

test("commitMessageSource reads -F, --file, --file= and -Fpath as a file", () => {
  assert.deepEqual(commitMessageSource(["-F", "msg.txt"]), { kind: "file", path: "msg.txt" });
  assert.deepEqual(commitMessageSource(["--file", "a/msg.txt"]), { kind: "file", path: "a/msg.txt" });
  assert.deepEqual(commitMessageSource(["--file=msg.txt"]), { kind: "file", path: "msg.txt" });
  assert.deepEqual(commitMessageSource(["-Fmsg.txt"]), { kind: "file", path: "msg.txt" });
  assert.deepEqual(commitMessageSource(["-aF", "msg.txt"]), { kind: "file", path: "msg.txt" });
  assert.deepEqual(commitMessageSource(["-q", "--file", "msg.txt", "--", "src"]), { kind: "file", path: "msg.txt" });
});

test("commitMessageSource: no message argument, -F -, -C, --fixup and the values of other options are unknown", () => {
  for (const args of [[], ["--amend", "--no-edit"], ["--amend"], ["-F", "-"], ["--file=-"], ["-C", "HEAD"], ["-c", "HEAD"], ["--fixup", "HEAD"], ["--fixup=HEAD"], ["--reuse-message=HEAD"], ["-a"], ["--", "-m"], ["--author", "-m x", "--date", "now"], ["-SKEYmF"]]) {
    assert.deepEqual(commitMessageSource(args), { kind: "unknown" }, args.join(" "));
  }
});

test("pushRefs takes the refspecs after the remote, both sides of a colon", () => {
  assert.deepEqual(pushRefs(["-u", "origin", "demo-1-x"]), ["demo-1-x"]);
  assert.deepEqual(pushRefs(["origin", "+HEAD:refs/heads/demo-2"]), ["HEAD", "refs/heads/demo-2"]);
  assert.deepEqual(pushRefs([]), []);
});

test("pushRefs skips the values of push options that take one", () => {
  assert.deepEqual(pushRefs(["-o", "ci.skip", "origin", "main"]), ["main"]);
  assert.deepEqual(pushRefs(["--push-option", "demo-5", "origin", "main"]), ["main"]);
  assert.deepEqual(pushRefs(["--receive-pack", "git-receive-pack", "origin", "x"]), ["x"]);
});

test("tagOnlyPush: refs/tags refspecs, tag <name>, --tags and names that are tags push tags only", () => {
  assert.equal(tagOnlyPush(["origin", "refs/tags/x"], isTag), true);
  assert.equal(tagOnlyPush(["origin", "+refs/tags/x"], isTag), true);
  assert.equal(tagOnlyPush(["origin", "refs/tags/a", "refs/tags/b"], isTag), true);
  assert.equal(tagOnlyPush(["--tags"], isTag), true);
  assert.equal(tagOnlyPush(["origin", "--tags"], isTag), true);
  assert.equal(tagOnlyPush(["--tags", "origin", "refs/tags/x"], isTag), true);
  assert.equal(tagOnlyPush(["origin", "v1.2.3"], isTag), true);
  assert.equal(tagOnlyPush(["origin", "tag", "v9.9.9"], isTag), true);
  assert.equal(tagOnlyPush(["origin", "v1.2.3:refs/tags/v1.2.3"], isTag), true);
  assert.equal(tagOnlyPush(["origin", "v1.2.3:v1.2.3"], isTag), true);
  assert.equal(tagOnlyPush(["origin", "HEAD:refs/tags/v2"], isTag), true);
  assert.equal(tagOnlyPush(["origin", ":refs/tags/old"], isTag), true);
  assert.equal(tagOnlyPush(["origin", "--delete", "v1.2.3"], isTag), true);
});

test("tagOnlyPush: a branch, a name that is no tag, a name that is both, the default push or --all push more than tags", () => {
  assert.equal(tagOnlyPush([], isTag), false);
  assert.equal(tagOnlyPush(["origin"], isTag), false);
  assert.equal(tagOnlyPush(["origin", "main"], isTag), false);
  assert.equal(tagOnlyPush(["origin", "v7.7.7"], isTag), false);
  assert.equal(tagOnlyPush(["origin", "both"], isTag), false);
  assert.equal(tagOnlyPush(["origin", "main", "refs/tags/x"], isTag), false);
  assert.equal(tagOnlyPush(["--tags", "origin", "main"], isTag), false);
  assert.equal(tagOnlyPush(["origin", "v1.2.3:refs/heads/main"], isTag), false);
  assert.equal(tagOnlyPush(["origin", "main:v1.2.3"], isTag), false);
  assert.equal(tagOnlyPush(["--all", "--tags", "origin"], isTag), false);
  assert.equal(tagOnlyPush(["--mirror", "origin"], isTag), false);
});

test("--follow-tags adds no tag-only meaning: the refspecs decide, the default push pushes the branch", () => {
  assert.equal(tagOnlyPush(["--follow-tags"], isTag), false);
  assert.equal(tagOnlyPush(["--follow-tags", "origin", "main"], isTag), false);
  assert.equal(tagOnlyPush(["--follow-tags", "origin", "refs/tags/x"], isTag), true);
});

test("exemptBranch: a configured list, an entry without a trailing slash also matching the whole name, an empty list exempting nothing", () => {
  assert.equal(exemptBranch("main", ["main"]), true);
  assert.equal(exemptBranch("refs/heads/main", ["main"]), true);
  assert.equal(exemptBranch("dependabot/npm/lodash-4.17.21", ["dependabot/", "renovate/"]), true);
  assert.equal(exemptBranch("claude/session-abc", ["claude/"]), true);
  assert.equal(exemptBranch("claude", ["claude/"]), false);
  assert.equal(exemptBranch("feature/foo", ["dependabot/"]), false);
  assert.equal(exemptBranch("feature/foo", []), false);
});

test("exemptBranch: the feature/ and hotfix/ prefixes, also as refs/heads/, nothing else", () => {
  assert.equal(exemptBranch("feature/foo"), true);
  assert.equal(exemptBranch("hotfix/bar"), true);
  assert.equal(exemptBranch("refs/heads/feature/foo"), true);
  assert.equal(exemptBranch("feature"), false);
  assert.equal(exemptBranch("my-feature/foo"), false);
  assert.equal(exemptBranch("bugfix/x"), false);
  assert.equal(exemptBranch("main"), false);
});

test("the gate denies commit and push on a branch without an issue ID", () => {
  assert.equal(gate("git commit -m 'Poprawka'", LINEAR, "main"), "deny");
  assert.equal(gate("git push", LINEAR, "main"), "deny");
  assert.equal(gate("git push origin main", GITHUB, "fix-login"), "deny");
});

test("the gate allows commit and push on an issue branch", () => {
  assert.equal(gate("git commit -m 'Poprawka'", LINEAR, "demo-432-hook"), "allow");
  assert.equal(gate("git commit -m 'Poprawka'", JIRA, "proj-88-jira-adapter"), "allow");
  assert.equal(gate("git push -u origin 123-fix", GITHUB, "123-fix"), "allow");
});

test("the gate allows a commit whose message names the issue and a push of an issue branch", () => {
  assert.equal(gate("git commit -m 'Poprawka (DEMO-432)'", LINEAR, "main"), "allow");
  assert.equal(gate("git push -u origin demo-432-hook", LINEAR, "main"), "allow");
  assert.equal(gate("git commit -m 'Fix #12'", GITHUB, "main"), "allow");
});

test("the gate allows a push of tags only from main or master, whatever the branch", () => {
  for (const branch of ["main", "master", "fix-login"]) {
    assert.equal(gate("git push origin refs/tags/x", LINEAR, branch), "allow", branch);
    assert.equal(gate("git push --tags", LINEAR, branch), "allow", branch);
    assert.equal(gate("git push origin --tags", GITHUB, branch), "allow", branch);
    assert.equal(gate("git push origin v1.2.3", LINEAR, branch, {}, TAGS), "allow", branch);
    assert.equal(gate("git push origin acme-app--v0.18.0", LINEAR, branch, {}, TAGS), "allow", branch);
  }
});

test("the gate still denies a push that is not tags only from a branch without an issue ID", () => {
  assert.equal(gate("git push origin v1.2.3", LINEAR, "main"), "deny");
  assert.equal(gate("git push origin main refs/tags/x", LINEAR, "main"), "deny");
  assert.equal(gate("git push origin main v1.2.3", LINEAR, "master", {}, TAGS), "deny");
  assert.equal(gate("git push --tags origin main", LINEAR, "main"), "deny");
  assert.equal(gate("git push --follow-tags", LINEAR, "main", {}, TAGS), "deny");
  assert.equal(gate("git push --follow-tags origin master", LINEAR, "master", {}, TAGS), "deny");
  assert.equal(gate("git push origin refs/tags/x && git push", LINEAR, "main"), "deny");
});

test("the gate allows a push from feature/ and hotfix/ branches and of such a branch, and only a push", () => {
  assert.equal(gate("git push -u origin feature/foo", LINEAR, "feature/foo"), "allow");
  assert.equal(gate("git push", LINEAR, "hotfix/bar"), "allow");
  assert.equal(gate("git push --follow-tags", GITHUB, "hotfix/bar"), "allow");
  assert.equal(gate("git push -u origin feature/foo", LINEAR, "main"), "allow");
});

test("the gate allows a commit on feature/ and hotfix/ branches and still denies it on other branches without an issue ID", () => {
  assert.equal(gate("git commit -m 'Poprawka'", LINEAR, "feature/foo"), "allow");
  assert.equal(gate("git commit -m 'Poprawka'", GITHUB, "hotfix/bar"), "allow");
  assert.equal(gate("git commit -m 'Poprawka'", LINEAR, "bugfix/x"), "deny");
  assert.equal(gate("git commit -m 'Poprawka'", LINEAR, "fix-login"), "deny");
  assert.equal(gate("git commit -m 'Poprawka'", LINEAR, "main"), "deny");
  assert.equal(gate("git commit -m 'Poprawka'", LINEAR, "demo-449-tags"), "allow");
});

test("the gate allows commit and push on fix/123-x, jane/123-x and issue-123 branches of a number tracker", () => {
  for (const branch of ["fix/123-login", "jane/123-login", "issue-123"]) {
    assert.equal(gate("git commit -m 'Fix login'", GITHUB, branch), "allow", branch);
    assert.equal(gate("git push", GITHUB, branch), "allow", branch);
  }
  assert.equal(gate("git commit -m 'Notes'", GITHUB, "release/1.4"), "deny");
  assert.equal(gate("git push", GITLAB, "2026-12-fix"), "deny");
});

test("issue_gate.enabled false allows everything and silences the reminder before the platform or branch is read", () => {
  const off: IssueGate = { enabled: false, exemptPrefixes: ["feature/", "hotfix/"] };
  const untouched: Probe = {
    ...probe(LINEAR, "main", [], { gate: off }),
    platformFor: () => assert.fail("platform read"),
    branchFor: () => assert.fail("branch read"),
  };
  assert.equal(decideGate("git commit -m x && git push", "/repo", {}, untouched).decision, "allow");
  assert.equal(reminderText("/repo", {}, untouched), "");
});

test("the exempt prefixes come from the config: the configured list replaces feature/ and hotfix/", () => {
  const tools: IssueGate = { enabled: true, exemptPrefixes: ["claude/", "main"] };
  assert.equal(gate("git commit -m x", GITHUB, "claude/session-abc", {}, [], { gate: tools }), "allow");
  assert.equal(gate("git push", GITHUB, "main", {}, [], { gate: tools }), "allow");
  assert.equal(gate("git push origin claude/session-abc", GITHUB, "release/1.4", {}, [], { gate: tools }), "allow");
  assert.equal(gate("git commit -m x", GITHUB, "feature/foo", {}, [], { gate: tools }), "deny");
  assert.equal(gate("git commit -m x", GITHUB, "claude/session-abc"), "deny");
  assert.equal(gate("git commit -m x", GITHUB, "feature/foo", {}, [], { gate: { enabled: true, exemptPrefixes: [] } }), "deny");
  assert.equal(reminderText("/repo", {}, probe(GITHUB, "claude/session-abc", [], { gate: tools })), "");
  assert.match(reminderText("/repo", {}, probe(GITHUB, "feature/foo", [], { gate: tools })), /`claude\/` or `main`/);
});

test("an invalid issue_gate section (gateFor gives null) fails open", () => {
  assert.equal(gate("git push", LINEAR, "main", {}, [], { gate: null }), "allow");
  assert.equal(reminderText("/repo", {}, probe(LINEAR, "main", [], { gate: null })), "");
});

test("the gate reads the message file of git commit -F, relative to the directory of the git call", () => {
  const files = { [resolve("/repo", "msg.txt")]: "Fix login\n\nRefs #12\n", [resolve("/repo", "plain.txt")]: "Fix login\n", [resolve("/repo/sub", "msg.txt")]: "Fix (DEMO-7)" };
  assert.equal(gate("git commit -F msg.txt", GITHUB, "main", {}, [], { files }), "allow");
  assert.equal(gate("git commit --file=plain.txt", GITHUB, "main", {}, [], { files }), "deny");
  assert.equal(gate("git -C sub commit -F msg.txt", LINEAR, "main", {}, [], { files }), "allow");
  assert.equal(gate("git commit -F msg.txt", LINEAR, "main", {}, [], { files }), "deny");
});

test("a commit whose message is not known yet is allowed, and the push of its branch is still judged", () => {
  for (const command of ["git commit", "git commit -a", "git commit --amend --no-edit", "git commit -F -", "git commit -F missing.txt", "git commit -C HEAD", "git commit --fixup HEAD"]) {
    assert.equal(gate(command, GITHUB, "main"), "allow", command);
  }
  assert.equal(gate("git commit --amend --no-edit && git push", GITHUB, "main"), "deny");
});

test("the deny reason and the reminder name the issue_gate config key next to the variable", () => {
  const result = decideGate("git push", "/repo", {}, probe(GITHUB, "main"));
  assert.equal(result.decision, "deny");
  if (result.decision !== "deny") return;
  assert.match(result.agent, /issue_gate\.enabled: false/);
  assert.match(result.agent, /issue_gate\.exempt_prefixes/);
  assert.match(result.agent, /NERDWAY_NO_ISSUE=1/);
  assert.match(result.user, /issue_gate\.enabled: false/);
  assert.match(result.user, /NERDWAY_NO_ISSUE=1/);
  assert.match(reminderText("/repo", {}, probe(GITHUB, "main")), /issue_gate\.enabled: false/);
});

test("with an empty exempt list the texts name no exempt prefix", () => {
  const none: IssueGate = { enabled: true, exemptPrefixes: [] };
  const result = decideGate("git commit -m x", "/repo", {}, probe(GITHUB, "main", [], { gate: none }));
  assert.equal(result.decision, "deny");
  if (result.decision !== "deny") return;
  assert.doesNotMatch(result.agent, /feature\//);
  assert.doesNotMatch(reminderText("/repo", {}, probe(GITHUB, "main", [], { gate: none })), /feature\//);
});

test("runHook injects the reminder once per session_id and keeps reminding without one", () => {
  const sessions = new Set<string>();
  const shared = probe(LINEAR, "main", [], { sessions });
  const first = runHook("claude", "reminder", JSON.stringify({ cwd: "/repo", session_id: "s-1", prompt: "a" }), {}, "/", shared);
  assert.match(JSON.parse(first).hookSpecificOutput.additionalContext, /first step is an issue/);
  assert.equal(runHook("claude", "reminder", JSON.stringify({ cwd: "/repo", session_id: "s-1", prompt: "b" }), {}, "/", shared), "");
  assert.notEqual(runHook("claude", "reminder", JSON.stringify({ cwd: "/repo", session_id: "s-2", prompt: "a" }), {}, "/", shared), "");
  const stateless = probe(LINEAR, "main");
  assert.notEqual(runHook("claude", "reminder", JSON.stringify({ cwd: "/repo", prompt: "a" }), {}, "/", stateless), "");
  assert.notEqual(runHook("claude", "reminder", JSON.stringify({ cwd: "/repo", prompt: "b" }), {}, "/", stateless), "");
});

test("a stamped session returns before any read, and a session is stamped only once it was reminded", () => {
  const sessions = new Set<string>(["seen"]);
  const untouched: Probe = {
    ...probe(LINEAR, "main", [], { sessions }),
    gateFor: () => assert.fail("config read"),
    platformFor: () => assert.fail("platform read"),
    branchFor: () => assert.fail("branch read"),
  };
  assert.equal(runHook("claude", "reminder", JSON.stringify({ cwd: "/repo", session_id: "seen" }), {}, "/", untouched), "");
  const fresh = new Set<string>();
  assert.equal(runHook("claude", "reminder", JSON.stringify({ cwd: "/repo", session_id: "s-3" }), {}, "/", probe(LINEAR, "demo-1-x", [], { sessions: fresh })), "");
  assert.equal(fresh.has("s-3"), false);
  assert.notEqual(runHook("claude", "reminder", JSON.stringify({ cwd: "/repo", session_id: "s-3" }), {}, "/", probe(LINEAR, "main", [], { sessions: fresh })), "");
  assert.equal(fresh.has("s-3"), true);
});

test("the reminder names the exemptions and stays silent on feature/ and hotfix/ branches", () => {
  const text = reminderText("/repo", {}, probe(LINEAR, "main"));
  assert.match(text, /feature\//);
  assert.match(text, /hotfix\//);
  assert.match(text, /tags only/);
  assert.equal(reminderText("/repo", {}, probe(LINEAR, "feature/foo")), "");
  assert.equal(reminderText("/repo", {}, probe(LINEAR, "hotfix/bar")), "");
});

test("the gate keeps denying other branches without an issue ID and allowing issue branches", () => {
  assert.equal(gate("git push", LINEAR, "fix-login"), "deny");
  assert.equal(gate("git push -u origin bugfix/x", LINEAR, "bugfix/x"), "deny");
  assert.equal(gate("git push", LINEAR, "demo-449-tags"), "allow");
  assert.equal(gate("git push --follow-tags", LINEAR, "demo-449-tags"), "allow");
});

test("the deny reason for a push names the tag-only way out", () => {
  const result = decideGate("git push", "/repo", {}, probe(LINEAR, "main"));
  assert.equal(result.decision, "deny");
  if (result.decision !== "deny") return;
  assert.match(result.agent, /refs\/tags\//);
  assert.match(result.agent, /feature\//);
});

test("the gate lets through everything that is not git commit or git push", () => {
  for (const command of ["git status", "ls", "echo 'git commit'", "git commit-tree x", "node --test", ""]) {
    assert.equal(gate(command, LINEAR, "main"), "allow", command);
  }
});

test("no platform config, tracker none, a detached HEAD or a failed git read allow", () => {
  assert.equal(gate("git commit -m x", null, "main"), "allow");
  assert.equal(gate("git commit -m x", NONE, "main"), "allow");
  assert.equal(gate("git commit -m x", LINEAR, ""), "allow");
  assert.equal(gate("git commit -m x", LINEAR, null), "allow");
});

test("NERDWAY_NO_ISSUE=1 allows the gate and silences the reminder; other values do not", () => {
  assert.equal(gate("git push", LINEAR, "main", { NERDWAY_NO_ISSUE: "1" }), "allow");
  assert.equal(gate("git push", LINEAR, "main", { NERDWAY_NO_ISSUE: "0" }), "deny");
  assert.equal(reminderText("/repo", { NERDWAY_NO_ISSUE: "1" }, probe(LINEAR, "main")), "");
});

test("an inline NERDWAY_NO_ISSUE=1 prefix in the command does not open the gate", () => {
  assert.equal(gate("NERDWAY_NO_ISSUE=1 git push", LINEAR, "main"), "deny");
});

test("the deny reason tells the model what to do and names the escape hatch", () => {
  const result = decideGate("git commit -m x", "/repo", {}, probe(LINEAR, "main"));
  assert.equal(result.decision, "deny");
  if (result.decision !== "deny") return;
  assert.match(result.agent, /git commit/);
  assert.match(result.agent, /`main`/);
  assert.match(result.agent, /demo-123-short-title/);
  assert.match(result.agent, /nerdway:issue-writer/);
  assert.match(result.agent, /NERDWAY_NO_ISSUE=1/);
  assert.match(result.user, /blocked/);
});

test("the reminder appears only in a repo with a tracker on a branch without an issue ID", () => {
  assert.match(reminderText("/repo", {}, probe(LINEAR, "main")), /first step is an issue/);
  assert.equal(reminderText("/repo", {}, probe(LINEAR, "demo-1-x")), "");
  assert.equal(reminderText("/repo", {}, probe(null, "main")), "");
  assert.equal(reminderText("/repo", {}, probe(NONE, "main")), "");
});

test("runHook renders the Claude Code envelopes", () => {
  const reminder = JSON.parse(runHook("claude", "reminder", JSON.stringify({ cwd: "/repo", prompt: "hi" }), {}, "/", probe(LINEAR, "main")));
  assert.equal(reminder.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  assert.match(reminder.hookSpecificOutput.additionalContext, /nerdway:issue-writer/);
  const deny = JSON.parse(
    runHook("claude", "gate", JSON.stringify({ cwd: "/repo", tool_name: "Bash", tool_input: { command: "git push" } }), {}, "/", probe(LINEAR, "main")),
  );
  assert.equal(deny.hookSpecificOutput.permissionDecision, "deny");
  assert.match(deny.hookSpecificOutput.permissionDecisionReason, /NERDWAY_NO_ISSUE/);
  assert.equal(runHook("claude", "gate", JSON.stringify({ cwd: "/repo", tool_input: { command: "git status" } }), {}, "/", probe(LINEAR, "main")), "");
});

test("runHook renders the Cursor envelopes, reading workspace_roots for the reminder", () => {
  const seen: string[] = [];
  const recording: Probe = { ...probe(LINEAR, "main"), platformFor: (dir) => (seen.push(dir), LINEAR) };
  const reminder = JSON.parse(runHook("cursor", "reminder", JSON.stringify({ workspace_roots: ["/ws"] }), {}, "/", recording));
  assert.deepEqual(Object.keys(reminder), ["additional_context"]);
  assert.deepEqual(seen, ["/ws"]);
  const deny = JSON.parse(runHook("cursor", "gate", JSON.stringify({ command: "git commit -m x", cwd: "/repo" }), {}, "/", probe(LINEAR, "main")));
  assert.equal(deny.permission, "deny");
  assert.match(deny.agent_message, /issue/);
  assert.deepEqual(JSON.parse(runHook("cursor", "gate", JSON.stringify({ command: "git status", cwd: "/repo" }), {}, "/", probe(LINEAR, "main"))), {
    permission: "allow",
  });
});

test("runHook fails open when the probe throws or stdin is not JSON", () => {
  const broken: Probe = {
    ...probe(LINEAR, "main"),
    platformFor: () => {
      throw new Error("boom");
    },
  };
  assert.deepEqual(JSON.parse(runHook("cursor", "gate", JSON.stringify({ command: "git push" }), {}, "/", broken)), { permission: "allow" });
  assert.equal(runHook("claude", "gate", JSON.stringify({ tool_input: { command: "git push" } }), {}, "/", broken), "");
  assert.equal(runHook("claude", "reminder", "{}", {}, "/", broken), "");
  assert.deepEqual(JSON.parse(runHook("cursor", "gate", "not-json", {}, "/", probe(LINEAR, "main"))), { permission: "allow" });
});

function repo(claudeMd: string | null, branch: string): string {
  const dir = mkdtempSync(join(tmpdir(), "require-issue-"));
  execFileSync("git", ["init", "-q", "-b", branch, dir]);
  if (claudeMd !== null) writeFileSync(join(dir, "CLAUDE.md"), claudeMd);
  return dir;
}

const PLATFORM_MD = "## Platform\n\n```yaml\ntracker: linear\nvcs: github\nlinear:\n  team: DEMO\n  project: p\n```\n";

function configDirOf(input: unknown): string {
  if (typeof input === "object" && input !== null && !Array.isArray(input)) {
    const record = input as { cwd?: unknown; workspace_roots?: unknown };
    if (typeof record.cwd === "string" && record.cwd.length > 0) return join(record.cwd, ".nerdway-cfg");
    const roots = record.workspace_roots;
    if (Array.isArray(roots) && typeof roots[0] === "string" && roots[0].length > 0) return join(roots[0], ".nerdway-cfg");
  }
  return mkdtempSync(join(tmpdir(), "require-issue-cfg-"));
}

function run(runtime: string, event: string, input: unknown, env: NodeJS.ProcessEnv = {}) {
  const { NERDWAY_NO_ISSUE: _ignored, NERDWAY_CONFIG_DIR: _config, NERDWAY_CACHE_DIR: _cache, CLAUDE_PLUGIN_DATA: _data, ...base } = process.env;
  return spawnSync(process.execPath, ["hooks/require-issue.ts", "--runtime", runtime, "--event", event], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: {
      ...base,
      NERDWAY_CONFIG_DIR: env.NERDWAY_CONFIG_DIR ?? configDirOf(input),
      NERDWAY_CACHE_DIR: env.NERDWAY_CACHE_DIR ?? mkdtempSync(join(tmpdir(), "require-issue-cache-")),
      ...env,
    },
  });
}

test("the script reads a real repo: deny on main with a platform config, allow on an issue branch or without one", () => {
  const main = repo(PLATFORM_MD, "main");
  const cursorDeny = run("cursor", "gate", { command: "git commit -m x", cwd: main });
  assert.equal(cursorDeny.status, 0);
  assert.equal(JSON.parse(cursorDeny.stdout).permission, "deny");
  const claudeDeny = run("claude", "gate", { cwd: main, tool_input: { command: "git push" } });
  assert.equal(JSON.parse(claudeDeny.stdout).hookSpecificOutput.permissionDecision, "deny");

  const issue = repo(PLATFORM_MD, "demo-432-hook");
  assert.equal(JSON.parse(run("cursor", "gate", { command: "git commit -m x", cwd: issue }).stdout).permission, "allow");

  const plain = repo(null, "main");
  assert.equal(JSON.parse(run("cursor", "gate", { command: "git commit -m x", cwd: plain }).stdout).permission, "allow");
  assert.equal(run("claude", "reminder", { cwd: plain }).stdout, "");
});

function commitAndTag(dir: string, tag: string) {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  execFileSync("git", ["-C", dir, "commit", "-q", "--allow-empty", "-m", "x"], { env });
  execFileSync("git", ["-C", dir, "tag", tag], { env });
}

test("the script reads tags from a real repo: a tag name pushes from master, a plain name is still denied", () => {
  const master = repo(PLATFORM_MD, "master");
  commitAndTag(master, "acme-app--v0.18.0");
  const tag = run("claude", "gate", { cwd: master, tool_input: { command: "git push origin acme-app--v0.18.0" } });
  assert.equal(tag.stdout, "");
  const cursorTag = run("cursor", "gate", { command: "git push origin v1.2.3", cwd: master });
  assert.equal(JSON.parse(cursorTag.stdout).permission, "deny");
  execFileSync("git", ["-C", master, "tag", "v1.2.3"]);
  assert.equal(JSON.parse(run("cursor", "gate", { command: "git push origin v1.2.3", cwd: master }).stdout).permission, "allow");
  assert.equal(JSON.parse(run("cursor", "gate", { command: "git push origin master v1.2.3", cwd: master }).stdout).permission, "deny");
  const feature = repo(PLATFORM_MD, "feature/foo");
  assert.equal(JSON.parse(run("cursor", "gate", { command: "git push -u origin feature/foo", cwd: feature }).stdout).permission, "allow");
  assert.equal(JSON.parse(run("cursor", "gate", { command: "git commit -m x", cwd: feature }).stdout).permission, "allow");
  assert.equal(run("claude", "reminder", { cwd: feature }).stdout, "");
});

test("the script honours NERDWAY_NO_ISSUE=1 from its environment and allows outside a git repo", () => {
  const main = repo(PLATFORM_MD, "main");
  assert.equal(run("claude", "gate", { cwd: main, tool_input: { command: "git push" } }, { NERDWAY_NO_ISSUE: "1" }).stdout, "");
  const outside = mkdtempSync(join(tmpdir(), "require-issue-nogit-"));
  assert.equal(JSON.parse(run("cursor", "gate", { command: "git push", cwd: outside }).stdout).permission, "allow");
});

test("the script prints the reminder for Claude Code and Cursor on main", () => {
  const main = repo(PLATFORM_MD, "main");
  const claude = JSON.parse(run("claude", "reminder", { cwd: main, prompt: "zrób X" }).stdout);
  assert.equal(claude.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  const cursor = JSON.parse(run("cursor", "reminder", { workspace_roots: [main] }).stdout);
  assert.match(cursor.additional_context, /first step is an issue/);
});

const GITHUB_CONFIG = "tracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: app\n";

function configuredRepo(branch: string, project: string, defaults?: string): { dir: string; configDir: string } {
  const dir = mkdtempSync(join(tmpdir(), "require-issue-gate-"));
  execFileSync("git", ["init", "-q", "-b", branch, dir]);
  mkdirSync(join(dir, ".nerdway"));
  writeFileSync(join(dir, ".nerdway", "config.yml"), project);
  const configDir = mkdtempSync(join(tmpdir(), "require-issue-gate-cfg-"));
  if (defaults !== undefined) writeFileSync(join(configDir, "config.yml"), defaults);
  return { dir, configDir };
}

function cursorGate(dir: string, configDir: string, command: string): string {
  return JSON.parse(run("cursor", "gate", { command, cwd: dir }, { NERDWAY_CONFIG_DIR: configDir }).stdout).permission;
}

test("the script accepts fix/123-x on a GitHub Issues repo and still denies release/1.4", () => {
  const fix = configuredRepo("fix/123-login", GITHUB_CONFIG);
  assert.equal(cursorGate(fix.dir, fix.configDir, "git commit -m x"), "allow");
  const release = configuredRepo("release/1.4", GITHUB_CONFIG);
  assert.equal(cursorGate(release.dir, release.configDir, "git commit -m x"), "deny");
});

test("the script reads issue_gate.enabled from the project file and from the defaults file at every call", () => {
  const { dir, configDir } = configuredRepo("main", GITHUB_CONFIG);
  assert.equal(cursorGate(dir, configDir, "git push"), "deny");
  writeFileSync(join(dir, ".nerdway", "config.yml"), `${GITHUB_CONFIG}issue_gate:\n  enabled: false\n`);
  assert.equal(cursorGate(dir, configDir, "git push"), "allow");
  assert.equal(run("claude", "reminder", { cwd: dir, session_id: "s" }, { NERDWAY_CONFIG_DIR: configDir }).stdout, "");
  writeFileSync(join(dir, ".nerdway", "config.yml"), GITHUB_CONFIG);
  writeFileSync(join(configDir, "config.yml"), "issue_gate:\n  enabled: false\n");
  assert.equal(cursorGate(dir, configDir, "git commit -m x"), "allow");
  writeFileSync(join(dir, ".nerdway", "config.yml"), `${GITHUB_CONFIG}issue_gate:\n  enabled: true\n`);
  assert.equal(cursorGate(dir, configDir, "git commit -m x"), "deny");
});

test("the script takes the exempt prefixes from the defaults file, and the project list wins", () => {
  const { dir, configDir } = configuredRepo("claude/session-abc", GITHUB_CONFIG, "issue_gate:\n  exempt_prefixes: [claude/, dependabot/]\n");
  assert.equal(cursorGate(dir, configDir, "git commit -m x"), "allow");
  assert.equal(cursorGate(dir, configDir, "git push -u origin claude/session-abc"), "allow");
  writeFileSync(join(dir, ".nerdway", "config.yml"), `${GITHUB_CONFIG}issue_gate:\n  exempt_prefixes: [dependabot/]\n`);
  assert.equal(cursorGate(dir, configDir, "git commit -m x"), "deny");
  const feature = configuredRepo("feature/foo", GITHUB_CONFIG, "issue_gate:\n  exempt_prefixes: [claude/]\n");
  assert.equal(cursorGate(feature.dir, feature.configDir, "git commit -m x"), "deny");
});

test("the script reads the message file of git commit -F and allows a commit with no message argument", () => {
  const { dir, configDir } = configuredRepo("main", GITHUB_CONFIG);
  writeFileSync(join(dir, "with-id.txt"), "Fix login\n\nFixes #12\n");
  writeFileSync(join(dir, "without-id.txt"), "Fix login\n");
  assert.equal(cursorGate(dir, configDir, "git commit -F with-id.txt"), "allow");
  assert.equal(cursorGate(dir, configDir, "git commit -F without-id.txt"), "deny");
  assert.equal(cursorGate(dir, configDir, "git commit --amend --no-edit"), "allow");
  assert.equal(cursorGate(dir, configDir, "git push"), "deny");
});

test("the script reminds once per session and keeps one stamp file per session in the cache directory", () => {
  const { dir, configDir } = configuredRepo("main", GITHUB_CONFIG);
  const cache = mkdtempSync(join(tmpdir(), "require-issue-stamp-"));
  const env = { NERDWAY_CONFIG_DIR: configDir, NERDWAY_CACHE_DIR: cache };
  const first = run("claude", "reminder", { cwd: dir, session_id: "session-1", prompt: "a" }, env);
  assert.match(JSON.parse(first.stdout).hookSpecificOutput.additionalContext, /issue_gate\.enabled: false/);
  assert.equal(run("claude", "reminder", { cwd: dir, session_id: "session-1", prompt: "b" }, env).stdout, "");
  assert.notEqual(run("claude", "reminder", { cwd: dir, session_id: "session-2", prompt: "a" }, env).stdout, "");
  const stamps = readdirSync(join(cache, "reminder"));
  assert.equal(stamps.length, 2);
  for (const name of stamps) assert.match(name, /^[0-9a-f]{64}$/);
  assert.notEqual(run("claude", "reminder", { cwd: dir, prompt: "c" }, env).stdout, "");
  assert.equal(existsSync(join(cache, "reminder")), true);
});

test("writeStamp keeps fresh stamps, prunes those older than seven days, and survives a cache it cannot write", () => {
  const cache = mkdtempSync(join(tmpdir(), "require-issue-prune-"));
  const now = Date.now();
  writeStamp(cache, "old", now);
  writeStamp(cache, "recent", now);
  const old = new Date(now - STAMP_MAX_AGE_MS - 60_000);
  utimesSync(stampPath(cache, "old"), old, old);
  writeStamp(cache, "new", now);
  assert.equal(existsSync(stampPath(cache, "old")), false);
  assert.equal(existsSync(stampPath(cache, "recent")), true);
  assert.equal(existsSync(stampPath(cache, "new")), true);
  const blocked = join(cache, "file");
  writeFileSync(blocked, "");
  assert.doesNotThrow(() => writeStamp(blocked, "x", now));
});
