import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";

import { mcpMerge, shellMerges } from "./merge-command.ts";

const CWD = resolve("/work/app");

function methods(command: string): string[] {
  return shellMerges(command, CWD).map((merge) => merge.methods.join("+") || "none");
}

function assertMethods(cases: Record<string, string[]>): void {
  for (const [command, expected] of Object.entries(cases)) assert.deepEqual(methods(command), expected, command);
}

test("a gh merge names its method by a flag, or none at all", () => {
  assertMethods({
    "gh pr merge --squash": ["squash"],
    "gh pr merge --rebase": ["rebase"],
    "gh pr merge --merge": ["merge"],
    "gh pr merge": ["none"],
    "gh pr merge 5 -s": ["squash"],
    "gh pr merge 5 -m": ["merge"],
    "gh pr merge -r 5": ["rebase"],
    "gh pr merge --auto --squash": ["squash"],
    "gh pr merge --squash --merge": ["merge+squash"],
  });
  assert.deepEqual(shellMerges("gh pr merge --merge", CWD), [{ label: "gh pr merge", vcs: "github", methods: ["merge"], dir: CWD, repo: null }]);
});

test("a glab merge without a method flag is a merge, and its -m is the message", () => {
  assertMethods({
    "glab mr merge --yes": ["merge"],
    "glab mr merge --yes --squash": ["squash"],
    "glab mr merge 5 -s": ["squash"],
    "glab mr accept 5 -r": ["rebase"],
    "glab mr merge 5 -m --squash": ["merge"],
    "glab mr merge 5 --squash-message text": ["merge"],
  });
  assert.deepEqual(shellMerges("glab mr accept 5", CWD).map(({ label, vcs }) => ({ label, vcs })), [{ label: "glab mr accept", vcs: "gitlab" }]);
});

test("an az update is a merge when it completes the pull request", () => {
  assertMethods({
    "az repos pr update --id 5 --status completed --squash false -o none": ["merge"],
    "az repos pr update --id 5 --status completed --squash true -o none": ["squash"],
    "az repos pr update --id 5 --status completed": ["merge"],
    "az repos pr update --id 5 --status=completed --squash": ["squash"],
    "az repos pr update --id 5 --squash --status completed": ["squash"],
    "az repos pr update --id 5 --auto-complete --squash=true": ["squash"],
    "az repos pr update --id 5 --auto-complete true": ["merge"],
    "az repos pr update --id 5 --auto-complete false --squash true": [],
    "az repos pr update --id 5 --status active --squash true": [],
    "az repos pr update --id 5 --squash true": [],
    "az repos pr update --id 5 --status completed --description one '--squash true' two": ["merge"],
    "az repos pr update --id 5 --status completed --squash 2>/dev/null": ["squash"],
    "az repos pr update --id 5 --status completed --squash true > out.txt": ["squash"],
  });
  assert.deepEqual(shellMerges("az repos pr update --status completed", CWD).map(({ label, vcs }) => ({ label, vcs })), [{ label: "az repos pr update", vcs: "ado" }]);
});

test("the value of a flag is no method flag", () => {
  assertMethods({
    "gh pr merge --merge -b --squash": ["merge"],
    "gh pr merge --merge --body '--squash'": ["merge"],
    "gh pr merge --merge -t --rebase": ["merge"],
    "gh pr merge --merge --match-head-commit -s": ["merge"],
    "gh pr merge --merge -b--squash": ["merge"],
    "gh pr merge --merge --subject=--squash": ["merge"],
    "gh pr merge --merge -- --squash": ["merge"],
  });
});

test("short flags may be glued together and to a value", () => {
  assertMethods({
    "gh pr merge -sd": ["squash"],
    "gh pr merge -dm": ["merge"],
    "gh pr merge -dsR acme/app": ["squash"],
    "gh pr merge -mbsquash": ["merge"],
    "glab mr merge -ys": ["squash"],
  });
  assert.equal(shellMerges("gh pr merge -sR acme/app", CWD)[0].repo, "acme/app");
  assert.equal(shellMerges("gh pr merge -s -Racme/app", CWD)[0].repo, "acme/app");
});

test("a boolean flag may carry a value, the last one wins, and an unreadable one hides the merge", () => {
  assertMethods({
    "gh pr merge --squash=false --merge=true": ["merge"],
    "gh pr merge -s=false": ["none"],
    "gh pr merge --squash --squash=false --merge": ["merge"],
    "glab mr merge --squash=0": ["merge"],
    "gh pr merge --squash=$SQUASH": [],
    "glab mr merge --squash=$SQUASH": [],
    "az repos pr update --status completed --squash $SQUASH": [],
  });
});

test("help, switching auto-merge off and other subcommands merge nothing", () => {
  assertMethods({
    "gh pr merge --help": [],
    "gh pr merge --squash -h": [],
    "gh pr merge 5 --disable-auto": [],
    "gh pr merge 5 --disable-auto=false --squash": ["squash"],
    "glab mr merge -h": [],
    "az repos pr update --status completed -h": [],
    "gh pr view 5": [],
    "gh pr comment 5 --body merge": [],
    "gh pr list --search 'pr merge'": [],
    "gh issue create --title 'gh pr merge --squash'": [],
    "glab mr view 5": [],
    "az repos pr create --auto-complete true": [],
    "git merge --squash topic": [],
    "echo gh pr merge --squash": [],
  });
});

test("the merge runs where the cd commands before it lead", () => {
  const dirs = (command: string) => shellMerges(command, CWD).map((merge) => merge.dir);
  assert.deepEqual(dirs("cd ../other && gh pr merge --merge"), [resolve("/work/other")]);
  assert.deepEqual(dirs("gh pr merge 1 --merge; cd sub; glab mr merge"), [CWD, resolve("/work/app/sub")]);
  assert.deepEqual(dirs("cd ../other && echo $(gh pr merge --merge)"), [resolve("/work/other")]);
});

test("a cd to the home directory, with options or back to the last directory", () => {
  const home = resolve("/home/me");
  const dirs = (command: string) => shellMerges(command, CWD, home).map((merge) => merge.dir);
  assert.deepEqual(dirs("cd ~/src/other && gh pr merge --merge"), [resolve(home, "src/other")]);
  assert.deepEqual(dirs("cd ~ && gh pr merge --merge"), [home]);
  assert.deepEqual(dirs("cd && gh pr merge --merge"), [home]);
  assert.deepEqual(dirs("cd -- ../other && gh pr merge --merge"), [resolve("/work/other")]);
  assert.deepEqual(dirs("cd -P ../other && gh pr merge --merge"), [resolve("/work/other")]);
  assert.deepEqual(dirs("cd ~other/src && gh pr merge --merge"), [resolve(CWD, "~other/src")]);
  assert.deepEqual(dirs("cd ../other; cd - && gh pr merge --merge"), [resolve("/work/other/-")], "a directory that is not known");
});

test("a cd inside a subshell ends with it", () => {
  const dirs = (command: string) => shellMerges(command, CWD).map((merge) => merge.dir);
  assert.deepEqual(dirs("(cd /tmp && ls); gh pr merge --squash"), [CWD]);
  assert.deepEqual(dirs("(cd ../other && gh pr merge 1 --merge) && gh pr merge 2 --merge"), [resolve("/work/other"), CWD]);
  assert.deepEqual(dirs("cd sub && (cd deep; (cd er); gh pr merge --merge)"), [resolve(CWD, "sub/deep")]);
  assertMethods({
    "(gh pr merge --squash)": ["squash"],
    "echo '(' && gh pr merge --squash": ["squash"],
    'gh pr merge --merge -b "done (see #5)" --squash': ["merge+squash"],
    "case $x in a) gh pr merge --squash;; esac": ["squash"],
    "gh pr merge 5 -F <(echo done) --merge": ["merge"],
  });
});

test("assignments and the path of the program are skipped", () => {
  assertMethods({
    "GH_TOKEN=x GH_HOST=y gh pr merge --squash": ["squash"],
    "/opt/homebrew/bin/gh pr merge --squash": ["squash"],
    "gh.exe pr merge --squash": ["squash"],
  });
});

test("shell keywords, braces and wrapper programs before the program are skipped", () => {
  assertMethods({
    "if true; then gh pr merge --squash; fi": ["squash"],
    "if gh pr merge --squash; then echo done; else gh pr merge --merge; fi": ["squash", "merge"],
    "for n in 1 2; do gh pr merge $n --squash; done": ["squash"],
    "{ gh pr merge --squash; }": ["squash"],
    "! gh pr merge -s": ["squash"],
    "timeout 60 gh pr merge --squash": ["squash"],
    "timeout -k 5s 1.5m gh pr merge --squash": ["squash"],
    "env GH_TOKEN=x gh pr merge --squash": ["squash"],
    "GH_TOKEN=x nohup nice time command glab mr merge --squash": ["squash"],
    "echo then gh pr merge --squash": [],
    "env": [],
  });
  assert.equal(shellMerges("env GH_REPO=acme/app gh pr merge 5", CWD)[0].repo, "acme/app");
  assert.equal(shellMerges("{ cd ../other; gh pr merge 5 --merge; }", CWD)[0].dir, resolve("/work/other"));
});

test("the repository comes from the URL, the flag or the variable", () => {
  const repo = (command: string) => shellMerges(command, CWD)[0].repo;
  assert.equal(repo("gh pr merge 5 -R acme/app"), "acme/app");
  assert.equal(repo("gh pr -R acme/app merge 5"), "acme/app");
  assert.equal(repo("gh pr merge 5 --repo=github.com/acme/app"), "acme/app");
  assert.equal(repo("gh pr merge https://github.com/acme/app/pull/5 -s"), "acme/app");
  assert.equal(repo("GH_REPO=acme/app gh pr merge 5"), "acme/app");
  assert.equal(repo("GH_REPO=acme/app glab mr merge 5"), null);
  assert.equal(repo("glab mr merge 5 -R group/sub/app"), "group/sub/app");
  assert.equal(repo("glab mr merge 5 -R git@gitlab.example.com:group/app.git"), "group/app");
  assert.equal(repo("glab mr merge https://gitlab.com/group/sub/app/-/merge_requests/5"), "group/sub/app");
  assert.equal(repo("az repos pr update --status completed --org https://dev.azure.com/acme/"), "acme");
  assert.equal(repo("az repos pr update --status completed --organization https://acme.visualstudio.com"), "acme");
  assert.equal(repo("gh pr merge 5"), null);
});

test("a heredoc body and a comment are no commands", () => {
  assertMethods({
    "gh pr comment 5 --body-file - <<'EOF'\ngh pr merge --squash\nEOF\ngh pr merge --merge": ["merge"],
    "gh pr merge 5 --merge # not --squash": ["merge"],
    "# don't; gh pr merge --squash\ngh pr merge --merge": ["merge"],
    "gh pr merge 5 --merge -b '# not a comment' --squash": ["merge+squash"],
    "gh pr merge feature#5 --squash": ["squash"],
  });
});

test("a substitution is one word of its command, and a command of its own", () => {
  assertMethods({
    "gh pr merge $(gh pr view --json number -q .number) --merge": ["merge"],
    "gh pr merge `gh pr view --json number -q .number` --merge": ["merge"],
    "gh pr merge \"$(gh pr view --json \"number\" -q '.number')\" --merge": ["merge"],
    "gh pr merge $(echo $(echo 5) ')') --merge": ["merge"],
    "echo $(gh pr merge --squash)": ["squash"],
    "echo \"merged: $(gh pr merge --squash)\"": ["squash"],
    "echo '$(gh pr merge --squash)'": [],
    "echo \"\\$(gh pr merge --squash)\"": [],
  });
});

test("a redirect of both streams does not cut the command in two", () => {
  assertMethods({
    "gh pr merge 5 2>&1 --merge": ["merge"],
    "gh pr merge 5 &>out.txt --merge": ["merge"],
    "gh pr merge 5 --merge & gh pr merge 6 --squash": ["merge", "squash"],
  });
});

test("a redirect written directly after a flag is no part of it", () => {
  assertMethods({
    "gh pr merge 5 --squash>/dev/null": ["squash"],
    "gh pr merge 5 -s>>out.txt 2>&1": ["squash"],
    "gh pr merge 5 --squash&>/dev/null": ["squash"],
    "gh pr merge 5 --merge</dev/null": ["merge"],
    "glab mr merge --squash>/dev/null": ["squash"],
    "az repos pr update --status completed --squash>/dev/null": ["squash"],
    "az repos pr update --status completed --squash true>/dev/null 2>&1": ["squash"],
    "gh pr merge 5 --merge -F -<<'EOF'\n--squash\nEOF": ["merge"],
    "gh pr merge 5 --merge -b 'a>--squash'": ["merge"],
  });
});

test("an MCP tool that merges is known by the words of its name", () => {
  for (const name of [
    "mcp__github__merge_pull_request",
    "mcp__linear__MergePullRequest",
    "mcp__t3-code__pull_request_merge",
    "mcp__gitlab__merge_merge_request",
    "mcp__gitlab__accept_merge_request",
    "mcp__linear__EnablePullRequestAutoMerge",
    "mcp__gitea__mergePR",
    "mcp__ado__complete_pull_request",
    "merge_mr",
  ]) {
    assert.deepEqual(mcpMerge(name, {}, CWD)?.methods, ["merge"], name);
  }
  for (const name of [
    "mcp__gitlab__create_merge_request",
    "mcp__gitlab__get_merge_request",
    "mcp__gitlab__update_merge_request",
    "mcp__gitlab__merge_request_note",
    "mcp__github__pull_request_read",
    "mcp__github__disable_pull_request_auto_merge",
    "mcp__linear__MergeIssueLabels",
    "mcp__merge_pull_request__ping",
  ]) {
    assert.equal(mcpMerge(name, {}, CWD), null, name);
  }
});

test("an MCP merge names its method in one of several arguments", () => {
  const methodsOf = (input: unknown) => mcpMerge("merge_pull_request", input, CWD)?.methods ?? null;
  assert.deepEqual(methodsOf({ merge_method: "squash" }), ["squash"]);
  assert.deepEqual(methodsOf({ mergeMethod: "REBASE" }), ["rebase"]);
  assert.deepEqual(methodsOf({ method: "merge" }), ["merge"]);
  assert.deepEqual(methodsOf({ merge_strategy: "fast_forward" }), ["fast-forward"]);
  assert.deepEqual(methodsOf({ mergeStrategy: "squash" }), ["squash"]);
  assert.deepEqual(methodsOf({ squash: true }), ["squash"]);
  assert.deepEqual(methodsOf({ squash: false }), ["merge"]);
  assert.deepEqual(methodsOf({ merge_method: "merge", squash: true }), ["merge", "squash"]);
  assert.deepEqual(methodsOf(undefined), ["merge"]);
  assert.deepEqual(methodsOf('{"merge_method":"squash"}'), ["squash"]);
  assert.equal(methodsOf({ merge_method: "octopus" }), null);
  assert.equal(methodsOf("not json"), null);
});

test("an MCP tool that updates a pull request merges when its input completes it", () => {
  const methodsOf = (name: string, input: unknown) => mcpMerge(name, input, CWD)?.methods ?? null;
  assert.deepEqual(methodsOf("mcp__ado__repo_update_pull_request", { status: "Completed", mergeStrategy: "Squash", autoComplete: true }), ["squash"]);
  assert.deepEqual(methodsOf("mcp__ado__repo_update_pull_request", { autoComplete: true }), ["merge"]);
  assert.deepEqual(methodsOf("mcp__ado__repo_pull_request_write", { action: "complete", mergeStrategy: "Squash" }), ["squash"]);
  assert.deepEqual(methodsOf("mcp__ado__repo_pull_request_write", { action: "update", autoComplete: true, mergeStrategy: "NoFastForward" }), ["merge"]);
  assert.deepEqual(methodsOf("mcp__ado__repo_pull_request_write", { action: "complete", mergeStrategy: "RebaseMerge" }), ["rebase-merge"]);
  assert.deepEqual(methodsOf("mcp__ado__edit_pull_request", { status: "completed", completionOptions: { mergeStrategy: "squash" } }), ["squash"]);
  assert.deepEqual(methodsOf("updatePullRequest", '{"auto_complete":true,"merge_strategy":"squash"}'), ["squash"]);

  assert.equal(methodsOf("mcp__ado__repo_update_pull_request", { title: "completed", mergeStrategy: "Squash" }), null);
  assert.equal(methodsOf("mcp__ado__repo_update_pull_request", { status: "Abandoned" }), null);
  assert.equal(methodsOf("mcp__ado__repo_update_pull_request", { autoComplete: false, mergeStrategy: "Squash" }), null);
  assert.equal(methodsOf("mcp__ado__repo_pull_request_write", { action: "vote", vote: "Approved" }), null);
  assert.equal(methodsOf("mcp__github__update_pull_request", { state: "closed" }), null);
  assert.equal(methodsOf("mcp__ado__list_pull_requests", { status: "Completed" }), null);
  assert.equal(methodsOf("mcp__ado__update_work_item", { status: "Completed" }), null);
});

test("an MCP merge names its repository by owner and name or by a path", () => {
  const repoOf = (input: unknown) => mcpMerge("merge_pull_request", input, CWD)?.repo;
  assert.equal(repoOf({ owner: "acme", repo: "app" }), "acme/app");
  assert.equal(repoOf({ repo: "acme/app" }), "acme/app");
  assert.equal(repoOf({ repository: "https://github.com/acme/app" }), "acme/app");
  assert.equal(repoOf({ project_id: "group%2Fsub%2Fapp" }), "group/sub/app");
  assert.equal(repoOf({ project_id: "1234" }), null);
  assert.equal(repoOf({ repo: "app" }), null);
  assert.deepEqual(mcpMerge("mcp__github__merge_pull_request", {}, CWD), { label: "the MCP tool merge_pull_request", vcs: null, methods: ["merge"], dir: CWD, repo: null });
});
