import { test } from "node:test";
import assert from "node:assert/strict";

import { adapterValues, fillValues, isIdentifier, isQuotedName, type FillRequest } from "./adapter-values.ts";

const MAP = { backlog: "Backlog", todo: "Todo", "in-progress": "In Progress", "in-review": "In Review", done: "Done" };

const fill = (request: Partial<FillRequest>, text: string) =>
  fillValues(text, adapterValues({ axis: "trackers", adapter: "github", config: {}, map: MAP, ...request }));

const UNSAFE = ["a; touch x", "$(x)", "`x`", "a'b", 'a"b', "a\nb", "a\u0007b", "-x", "a\\b"];

test("each adapter fills its own identifiers from its own config block", () => {
  const cases: [Partial<FillRequest>, string, string][] = [
    [{ config: { github: { owner: "acme", repo: "widgets", project: "7" } } }, "<CODE_REPO> <REPO> <github.owner> <github.project>", "acme/widgets acme/widgets acme 7"],
    [
      { adapter: "gitlab", config: { gitlab: { group: "acme/tools", project: "widgets" } }, originHost: "gitlab.example.com" },
      "<HOST> <CODE_PROJECT> <PROJECT> <REPO> <ENC> <CODE_ENC>",
      "gitlab.example.com acme/tools/widgets acme/tools/widgets gitlab.example.com/acme/tools/widgets acme%2Ftools%2Fwidgets acme%2Ftools%2Fwidgets",
    ],
    [{ adapter: "linear", config: { linear: { team: "DEMO", project: "My project" } } }, '<KEY> "<PROJECT>"', 'DEMO "My project"'],
    [{ adapter: "jira", config: { jira: { site: "acme.atlassian.net", project: "PROJ", issueType: "Zadanie" } } }, '<SITE> <PROJECT> "<TYPE>"', 'acme.atlassian.net PROJ "Zadanie"'],
    [
      { adapter: "ado", config: { ado: { org: "acme", project: "My Project", team: "Team A", board: "Stories", workItemType: "User Story" } } },
      '<ORG> "<PROJECT>" "<TEAM>" "<BOARD>" "<TYPE>"',
      'https://dev.azure.com/acme "My Project" "Team A" "Stories" "User Story"',
    ],
    [{ axis: "vcs", config: { github: { owner: "acme", repo: "widgets" } }, map: undefined }, "repos/<owner>/<repo>", "repos/acme/widgets"],
    [{ axis: "vcs", adapter: "ado", config: { ado: { org: "acme", project: "My Project" } }, map: undefined }, '<org> "<project>" <repo>', 'acme "My Project" <repo>'],
    [{}, "<map.backlog>|<map.todo>|<map.in-progress>|<map.in-review>|<map.done>", "Backlog|Todo|In Progress|In Review|Done"],
  ];
  for (const [request, text, expected] of cases) {
    const result = fill(request, text);
    assert.equal(result.text, expected);
    assert.deepEqual(result.notFilled, [], expected);
  }
});

test("GitLab falls back to gitlab.com when the origin host is not a GitLab one", () => {
  const config = { gitlab: { group: "acme", project: "widgets" } };
  assert.equal(fill({ adapter: "gitlab", config, originHost: "github.com" }, "<HOST>").text, "gitlab.com");
  assert.equal(fill({ adapter: "gitlab", config }, "<HOST>").text, "gitlab.com");
});

test("--issue-repo moves the issue's repository and never the code repository", () => {
  const github = fill({ config: { github: { owner: "acme", repo: "widgets" } }, issueRepo: "other/tools" }, "<REPO> <CODE_REPO> <github.owner>");
  assert.equal(github.text, "other/tools acme/widgets acme");
  const gitlab = fill(
    { adapter: "gitlab", config: { gitlab: { group: "acme", project: "widgets" } }, issueRepo: "other/sub/tools" },
    "<PROJECT> <REPO> <ENC> <CODE_PROJECT> <CODE_ENC>",
  );
  assert.equal(gitlab.text, "other/sub/tools gitlab.com/other/sub/tools other%2Fsub%2Ftools acme/widgets acme%2Fwidgets");
});

test("placeholders the caller fills stay as they are", () => {
  const text = '<n> <ID> <title> <base> <value> <plugin root> <SINCE> "$(cat <file>)"';
  const result = fill({ config: { github: { owner: "acme", repo: "widgets" } } }, text);
  assert.equal(result.text, text);
  assert.deepEqual(result.notFilled, []);
});

test("an unsafe identifier is never printed: its placeholder stays and the key is named", () => {
  for (const value of [...UNSAFE, "../x", "a/../b", "a b", "", "a|b", "a&b", "a>b", "a%b", "*", "~x"]) {
    for (const [adapter, config, placeholder, key] of [
      ["github", { github: { owner: value, repo: "widgets", project: "1" } }, "<REPO>", "github.owner"],
      ["github", { github: { owner: "acme", repo: value, project: "1" } }, "<CODE_REPO>", "github.repo"],
      ["github", { github: { owner: "acme", repo: "widgets", project: value } }, "<github.project>", "github.project"],
      ["gitlab", { gitlab: { group: value, project: "widgets" } }, "<ENC>", "gitlab.group"],
      ["linear", { linear: { team: value } }, "<KEY>", "linear.team"],
      ["jira", { jira: { site: value } }, "<SITE>", "jira.site"],
      ["ado", { ado: { org: value } }, "<ORG>", "ado.org"],
    ] as const) {
      const result = fill({ adapter, config }, `tool ${placeholder}`);
      assert.equal(result.text, `tool ${placeholder}`, `${adapter} ${JSON.stringify(value)}`);
      assert.equal(result.notFilled.length, 1);
      assert.ok(result.notFilled[0].startsWith(`${placeholder} (${key} `), result.notFilled[0]);
      if (value.length > 2) assert.ok(!result.notFilled[0].includes(value), "the unsafe value itself is not repeated");
    }
  }
});

test("a name may hold spaces and shell operators inside its quotes, but nothing that ends or expands them", () => {
  for (const value of ["In Progress", "W toku", "R&D; ops", "50% (a|b)", "進行中"]) {
    const result = fill({ map: { ...MAP, todo: value } }, "tool '<map.todo>'");
    assert.equal(result.text, `tool '${value}'`);
  }
  for (const value of [...UNSAFE.filter((text) => text !== "a; touch x"), "a\rb", "a\u2028b", "a\u0085b", ""]) {
    for (const [adapter, config, placeholder, key] of [
      ["linear", { linear: { project: value } }, "<PROJECT>", "linear.project"],
      ["jira", { jira: { issueType: value } }, "<TYPE>", "jira.issueType"],
      ["ado", { ado: { team: value } }, "<TEAM>", "ado.team"],
      ["ado", { ado: { board: value } }, "<BOARD>", "ado.board"],
      ["ado", { ado: { project: value } }, "<PROJECT>", "ado.project"],
    ] as const) {
      const result = fill({ adapter, config }, `tool "${placeholder}"`);
      assert.equal(result.text, `tool "${placeholder}"`, `${key} ${JSON.stringify(value)}`);
      assert.ok(result.notFilled[0].startsWith(`${placeholder} (${key} `), result.notFilled[0]);
    }
    const status = fill({ map: { ...MAP, done: value } }, "tool '<map.done>'");
    assert.equal(status.text, "tool '<map.done>'");
    assert.ok(status.notFilled[0].startsWith("<map.done> (statuses.map.done "));
  }
});

test("a value that is missing or not text is named as such", () => {
  assert.deepEqual(fill({ config: { github: { repo: "widgets" } } }, "<REPO> <CODE_REPO>").notFilled, ["<REPO>, <CODE_REPO> (github.owner is not in the platform config)"]);
  assert.deepEqual(fill({ config: { github: { owner: { a: 1 }, repo: "widgets" } } }, "<github.owner>").notFilled, ["<github.owner> (github.owner is not in the platform config)"]);
});

test("a value that looks like a placeholder is not expanded again", () => {
  const result = fill({ adapter: "linear", config: { linear: { team: "DEMO", project: "<KEY>" } } }, '--team <KEY> --project "<PROJECT>"');
  assert.equal(result.text, '--team DEMO --project "<KEY>"');
});

test("replacement patterns in a value are plain text", () => {
  assert.equal(fill({ adapter: "linear", config: { linear: { project: "a & b" } } }, '"<PROJECT>"').text, '"a & b"');
});

test("only the placeholders the text holds are reported", () => {
  assert.deepEqual(fill({ config: {} }, "nothing to fill").notFilled, []);
});

test("the two rules", () => {
  for (const value of ["acme", "a/b/c", "acme.atlassian.net", "72aa8034-9c1f-4206-bd68-38af2eb9c87e", "_x", ".github"]) assert.ok(isIdentifier(value), value);
  for (const value of ["..", "a/..", "-a", "/a", "a\n"]) assert.ok(!isIdentifier(value), JSON.stringify(value));
  assert.ok(isQuotedName("In Review"));
  assert.ok(!isQuotedName("-In Review"));
});
