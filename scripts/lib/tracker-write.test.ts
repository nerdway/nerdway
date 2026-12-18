import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { parseAdapter } from "./adapter-op.ts";
import { isTrackerWriteTool, mcpWrite, shellWrites, WRITE_CLIS, type ShellWrite } from "./tracker-write.ts";

const CWD = resolve("repo-root");

function reader(files: Record<string, string>): (path: string) => string | null {
  return (path) => files[path] ?? null;
}

function texts(writes: ShellWrite[]): Array<[string, string]> {
  return writes.flatMap((write) => write.texts.map((entry): [string, string] => [entry.source, entry.text]));
}

test("gh issue and pr writes give their arguments as text, labelled by flag", () => {
  const writes = shellWrites('gh issue comment 5 -R acme/app --body "Seen on /home/alice"', CWD, reader({}));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].invocation, "gh issue comment");
  assert.deepEqual(writes[0].owners, ["acme"]);
  assert.deepEqual(texts(writes).filter(([source]) => source === "argument --body"), [["argument --body", "Seen on /home/alice"]]);
  for (const command of ['gh pr create --draft --title "#5: x" --body "b"', "gh pr edit 3 --title t", "gh pr review 3 --comment -b ok", "gh issue edit 2 --title t", "gh issue create --title t --body b"]) {
    assert.equal(shellWrites(command, CWD, reader({})).length, 1, command);
  }
});

test("reads and other programs are not writes", () => {
  for (const command of [
    "gh issue view 5 --json title",
    "gh pr list",
    "gh pr diff 3",
    "git commit -m 'gh issue create'",
    "echo gh issue create --body x",
    "gh api repos/acme/app/issues/5",
    "gh api -X GET repos/acme/app/issues -f state=open",
    "glab mr note list -F json",
    "linearis issues read DEMO-1",
    "acli jira workitem view PROJ-1",
    "az devops invoke --area git --resource pullRequestThreads --http-method GET",
    "az repos pr list",
  ]) {
    assert.deepEqual(shellWrites(command, CWD, reader({})), [], command);
  }
});

test("a file flag gives the file's content, and the path itself is not text", () => {
  const files = reader({ [resolve(CWD, "body.md")]: "from the file", [resolve(CWD, "sub", "b.md")]: "in sub" });
  assert.deepEqual(texts(shellWrites("gh issue comment 5 --body-file body.md", CWD, files)), [["argument 1", "5"], ["file body.md", "from the file"]]);
  assert.deepEqual(texts(shellWrites("gh issue create --title t -F body.md", CWD, files)).at(-1), ["file body.md", "from the file"]);
  assert.deepEqual(texts(shellWrites("cd sub && gh issue comment 5 --body-file=b.md", CWD, files)).at(-1), ["file b.md", "in sub"]);
  assert.deepEqual(texts(shellWrites("gh issue comment 5 --body-file /home/alice/missing.md", CWD, files)), [["argument 1", "5"]]);
});

test("gh api counts as a write with a write method or a field, and reads @file fields", () => {
  const files = reader({ [resolve(CWD, "pr.md")]: "PR body" });
  const edit = shellWrites("gh api -X PATCH repos/acme/app/pulls/3 -F body=@pr.md", CWD, files);
  assert.equal(edit.length, 1);
  assert.equal(edit[0].invocation, "gh api");
  assert.deepEqual(edit[0].owners, ["acme"]);
  assert.deepEqual(texts(edit), [["argument 1", "repos/acme/app/pulls/3"], ["file pr.md", "PR body"]]);
  assert.deepEqual(texts(shellWrites("gh api --method POST repos/acme/app/issues/3/comments -F body=@pr.md", CWD, files)).at(-1), ["file pr.md", "PR body"]);
  assert.deepEqual(texts(shellWrites("gh api repos/acme/app/issues/3/comments -f body='hello there'", CWD, files)).at(-1), ["field body", "hello there"]);
  assert.deepEqual(texts(shellWrites("gh api repos/acme/app/issues/3/comments --input pr.md", CWD, files)).at(-1), ["file pr.md", "PR body"]);
  assert.deepEqual(texts(shellWrites("glab api -X POST projects/1/issues -f description=x", CWD, files)).at(-1), ["field description", "x"]);
});

test("glued short field flags of gh api count as fields", () => {
  const files = reader({ [resolve(CWD, "pr.md")]: "PR body" });
  assert.deepEqual(texts(shellWrites("gh api repos/acme/app/issues/3/comments -fbody='ip 10.0.0.5'", CWD, files)).at(-1), ["field body", "ip 10.0.0.5"]);
  assert.deepEqual(texts(shellWrites("gh api repos/acme/app/issues/3/comments -Fbody=@pr.md", CWD, files)).at(-1), ["file pr.md", "PR body"]);
  assert.deepEqual(shellWrites("gh api -X GET repos/acme/app/issues -fstate=open", CWD, files), []);
});

test("a glued method flag of gh api takes no argument with it, so the path keeps its owner", () => {
  const writes = shellWrites("gh api -XPOST repos/acme/app/issues -f body=hi", CWD, reader({}));
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].owners, ["acme"]);
  assert.deepEqual(texts(writes), [["argument 1", "repos/acme/app/issues"], ["field body", "hi"]]);
  assert.deepEqual(shellWrites("gh api -XGET repos/acme/app/issues -f state=open", CWD, reader({})), []);
});

test('"$(cat <file>)" inside an argument gives the file, and the rest of the argument stays text', () => {
  const files = reader({ [resolve(CWD, "body.md")]: "BODY" });
  assert.deepEqual(texts(shellWrites('linearis issues discuss DEMO-1 --body "$(cat body.md)"', CWD, files)), [["argument 1", "DEMO-1"], ["file body.md", "BODY"]]);
  assert.deepEqual(texts(shellWrites('glab mr update --description "Intro $(< body.md)"', CWD, files)), [["file body.md", "BODY"], ["argument --description", "Intro"]]);
});

test("a heredoc attached to the write, inside $(cat ...), or written to the file the write reads is scanned", () => {
  const none = reader({});
  const attached = "gh issue comment 5 --body-file - <<'EOF'\nline one\nnas.local\nEOF";
  assert.deepEqual(texts(shellWrites(attached, CWD, none)), [["argument 1", "5"], ["heredoc", "line one\nnas.local"]]);
  const inline = "gh pr create --title t --body \"$(cat <<'EOF'\nSummary\n/home/alice\nEOF\n)\"";
  assert.deepEqual(texts(shellWrites(inline, CWD, none)).at(-1), ["heredoc", "Summary\n/home/alice"]);
  const written = "cat > body.md <<'EOF'\nfrom heredoc\nEOF\ngh issue comment 5 --body-file body.md";
  assert.deepEqual(texts(shellWrites(written, CWD, none)).at(-1), ["file body.md", "from heredoc"]);
  const tee = "tee note.md <<EOF >/dev/null\nteed\nEOF\nglab issue note 3 --message \"$(cat note.md)\"";
  assert.deepEqual(texts(shellWrites(tee, CWD, none)).at(-1), ["file note.md", "teed"]);
  const unterminated = 'gh issue comment 5 --body "a << b"';
  assert.deepEqual(texts(shellWrites(unterminated, CWD, none)).at(-1), ["argument --body", "a << b"]);
});

test("Azure DevOps writes: work items and PRs, and invoke with a write method and --in-file", () => {
  const files = reader({ [resolve(CWD, "c.json")]: '{"text":"hi"}' });
  assert.deepEqual(texts(shellWrites("az devops invoke --area wit --resource comments --http-method POST --in-file c.json", CWD, files)).at(-1), ["file c.json", '{"text":"hi"}']);
  assert.equal(shellWrites('az repos pr create --draft true --title "#1: t" --description one two', CWD, files).length, 1);
  assert.equal(shellWrites('az boards work-item update --id 3 --description "x"', CWD, files).length, 1);
});

test("every CLI in the write table is one the adapters use", () => {
  assert.deepEqual([...WRITE_CLIS].sort(), ["acli", "az", "gh", "glab", "linearis"]);
});

const WRITE_OPS = ["issue.create", "issue.create-child", "issue.update-description", "issue.comment", "pr.create-draft", "pr.edit-body", "pr.comment", "pr.review-reply"];

function commandsOf(source: string, op: string): string | null {
  const adapter = parseAdapter(source);
  const row = adapter?.rows.get(op);
  if (adapter === undefined || row === undefined || row.command.trim() === "—") return null;
  // The table parser strips a cell's outer backticks, so code sits at the even indexes of a split on the inner ones.
  if (!/recipe below/.test(row.command)) return row.command.split("`").filter((_part, at) => at % 2 === 0).join("\n");
  const block = adapter.blocks.find((candidate) => candidate.ops.includes(op));
  assert.ok(block, `${op}: no recipe block`);
  const fenced = /```bash\n([\s\S]*?)\n```/.exec(block.text);
  assert.ok(fenced, `${op}: no bash block in its recipe`);
  return fenced[1];
}

test("every write operation an adapter gives as a command is recognised, with its text", () => {
  const root = join(import.meta.dirname, "..", "..", "adapters");
  let checked = 0;
  for (const axis of ["trackers", "vcs"]) {
    for (const file of readdirSync(join(root, axis)).filter((name) => name.endsWith(".md"))) {
      const source = readFileSync(join(root, axis, file), "utf8");
      for (const op of WRITE_OPS) {
        const command = commandsOf(source, op);
        if (command === null) continue;
        const writes = shellWrites(command, CWD, () => "BODY");
        assert.ok(writes.length > 0, `${axis}/${file} ${op}: ${command}`);
        assert.ok(writes.some((write) => write.texts.some((entry) => entry.text.length > 0)), `${axis}/${file} ${op}`);
        checked += 1;
      }
    }
  }
  assert.ok(checked >= 30, `checked ${checked}`);
});

const TRACKER_WRITES = [
  "mcp__github__add_issue_comment",
  "mcp__github__issue_write",
  "mcp__github__create_pull_request",
  "mcp__github__update_pull_request",
  "mcp__github__pull_request_review_write",
  "mcp__github__add_comment_to_pending_review",
  "mcp__github__add_reply_to_pull_request_comment",
  "mcp__claude_ai_Linear__save_issue",
  "mcp__Linear__PostComment",
  "mcp__Linear__CreateIssue",
  "mcp__Linear__EditPullRequestComment",
  "mcp__atlassian__createJiraIssue",
  "mcp__atlassian__addCommentToJiraIssue",
  "mcp__gitlab__create_merge_request_note",
  "mcp__ado__wit_add_work_item_comment",
  "mcp__ado__wit_create_work_item",
  "create_issue",
];
const NOT_SCANNED = [
  "mcp__github__issue_read",
  "mcp__github__list_issues",
  "mcp__github__pull_request_read",
  "mcp__github__search_issues",
  "mcp__Linear__ListIssues",
  "mcp__github__get_file_contents",
  "mcp__github__create_or_update_file",
  "mcp__github__push_files",
  "mcp__nerdbrain__vault_write",
  "mcp__nerdbrain__vault_append",
  "mcp__nerdbrain__vault_patch",
  "mcp__obsidian__create_note",
  "mcp__notion__create_page",
  "mcp__Google_Drive__create_file",
  "mcp__Slack__slack_send_message",
  "mcp__Linear__CreateDocument",
  "Bash",
];

test("MCP tools are tracker writes by the words of their name, under any server name", () => {
  for (const name of TRACKER_WRITES) assert.equal(isTrackerWriteTool(name), true, name);
  for (const name of NOT_SCANNED) assert.equal(isTrackerWriteTool(name), false, name);
});

test("every string of an MCP write's input is scanned with its field path, and the owner is the target", () => {
  const write = mcpWrite("mcp__github__add_issue_comment", { owner: "Acme", repo: "app", issue_number: 5, body: "hi", meta: { tags: ["a", "b"] } });
  assert.ok(write !== null);
  assert.equal(write.tool, "add_issue_comment");
  assert.deepEqual(write.owners, ["acme"]);
  assert.deepEqual(
    write.texts.map((entry) => [entry.source, entry.text]),
    [["tool_input.owner", "Acme"], ["tool_input.repo", "app"], ["tool_input.body", "hi"], ["tool_input.meta.tags[0]", "a"], ["tool_input.meta.tags[1]", "b"]],
  );
  assert.deepEqual(mcpWrite("create_issue", '{"title":"t"}')?.texts, [{ source: "tool_input.title", text: "t" }]);
  assert.deepEqual(mcpWrite("create_issue", "not json")?.texts, [{ source: "tool_input", text: "not json" }]);
  assert.equal(mcpWrite("mcp__nerdbrain__vault_write", { content: "/home/alice" }), null);
});
