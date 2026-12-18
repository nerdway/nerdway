import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  displayValue,
  EMPTY_CONTEXT,
  findingLine,
  otherProjectKeys,
  parsePrivateTerms,
  projectIds,
  scanText,
  type FindingKind,
  type ScanContext,
} from "./private-data.ts";

const GITHUB = { tracker: "github", vcs: "github", github: { owner: "nerdway", repo: "nerdway" } };
const PROJECT: ScanContext = { ...EMPTY_CONTEXT, project: projectIds(GITHUB) };

function kinds(text: string, context: ScanContext = EMPTY_CONTEXT): FindingKind[] {
  return scanText(text, "body", context).map((finding) => finding.kind);
}

function values(text: string, context: ScanContext = EMPTY_CONTEXT): string[] {
  return scanText(text, "body", context).map((finding) => finding.value);
}

test("private IPv4 addresses and CIDRs are found, public, loopback and documentation addresses pass", () => {
  for (const dirty of ["10.0.0.12", "172.16.4.1", "172.31.255.254", "192.168.1.20", "100.64.0.1", "169.254.169.254", "10.0.0.0/8", "192.168.0.0/16"]) {
    assert.deepEqual(values(`reach it at ${dirty}.`), [dirty], dirty);
  }
  for (const clean of ["8.8.8.8", "127.0.0.1", "192.0.2.10", "198.51.100.7", "203.0.113.5", "172.32.0.1", "100.128.0.1", "v10.0.0.1", "1.10.0.0.1", "10.0.0.256", "node 24.10.0.1x"]) {
    assert.deepEqual(kinds(clean), [], clean);
  }
});

test("private IPv6 addresses are found, loopback and the documentation prefix pass", () => {
  for (const dirty of ["fd00::1", "fd12:3456:789a::1", "fe80::1%eth0", "fc00::/7"]) {
    assert.deepEqual(values(`addr ${dirty} here`), [dirty], dirty);
  }
  for (const clean of ["::1", "2001:db8::1", "fade: out", "feed:cafe"]) {
    assert.deepEqual(kinds(clean), [], clean);
  }
});

test("internal host names are found, file names and generic runtime names pass", () => {
  for (const dirty of ["nas.local", "build-01.lan", "db.corp.internal", "router.home.arpa", "ssh me@nas.local"]) {
    assert.deepEqual(kinds(dirty), ["internal-host"], dirty);
  }
  for (const clean of [".env.local", "settings.local.json", "copy .env.local to .env", "host.docker.internal", "*.local", "the .local suffix", "<host>.local"]) {
    assert.deepEqual(kinds(clean), [], clean);
  }
});

test("home directory paths are found, placeholders pass", () => {
  for (const [dirty, value] of [
    ["/Users/alice/src/app", "/Users/alice"],
    ["cd /home/bob/work", "/home/bob"],
    ["C:\\Users\\carol\\repo", "C:\\Users\\carol"],
    ["C:\\\\Users\\\\carol\\\\repo", "C:\\\\Users\\\\carol"],
    ["C:/Users/dave/x", "C:/Users/dave"],
  ]) {
    assert.deepEqual(values(dirty), [value], dirty);
  }
  for (const clean of ["/home/<name>/x", "/Users/$USER/x", "/home/user/x", "/home/runner/work", "/Users/Shared", "C:\\Users\\Public", "https://example.com/home/alice", "~/projects"]) {
    assert.deepEqual(kinds(clean), [], clean);
  }
});

test("secrets are found by token prefix, private key block, URL credentials and secret-manager URI", () => {
  const token = `ghp_${"aB3".repeat(12)}`;
  for (const dirty of [
    token,
    `github_pat_${"A1b".repeat(10)}`,
    `glpat-${"x1Y".repeat(8)}`,
    "xoxb-1234567890-abcdef",
    `sk-ant-${"a1".repeat(15)}`,
    "AKIAABCDEFGHIJKLMNOP",
    "-----BEGIN OPENSSH PRIVATE KEY-----",
    "op://Private/server/password",
    "arn:aws:secretsmanager:eu-west-1:123456789012:secret:db",
    "https://kv-prod.vault.azure.net/secrets/db",
    "projects/acme/secrets/db-password",
  ]) {
    assert.deepEqual(kinds(`value ${dirty} end`), ["secret"], dirty);
  }
  assert.deepEqual(values("clone https://bot:s3cr3tValue@example.com/x.git"), ["s3cr3tValue"]);
  for (const clean of ["ghp_", `ghp_${"x".repeat(36)}`, "a sha 3f2a9c1d4e5b6a7f8091a2b3c4d5e6f708192a3b", "https://user:<token>@example.com", "https://x:$TOKEN@example.com", "task-list-of-many-words-here", "sk-learn"]) {
    assert.deepEqual(kinds(clean), [], clean);
  }
});

test("a secret is shown by its first four characters and its length only", () => {
  const token = `ghp_${"aB3".repeat(12)}`;
  const [finding] = scanText(`line one\ntoken ${token}`, "argument --body", EMPTY_CONTEXT);
  assert.equal(displayValue(finding), "ghp_… (40 characters)");
  assert.equal(findingLine(finding), "argument --body line 2: secret ghp_… (40 characters)");
  assert.equal(findingLine(finding).includes(token), false);
  const [home] = scanText("x\ny\n/home/alice/repo", "file body.md");
  assert.equal(findingLine(home), "file body.md line 3: home directory path /home/alice");
});

test("references to other trackers need a project and pass for the project's own tracker", () => {
  const linear = { tracker: "linear", vcs: "github", linear: { team: "DEMO", project: "p" }, github: { owner: "acme-co", repo: "app" } };
  const own: ScanContext = { ...EMPTY_CONTEXT, project: projectIds(linear), otherKeys: ["OPS"] };
  assert.deepEqual(kinds("see https://linear.app/acme/issue/OPS-12/fix", own), ["other-tracker"]);
  assert.deepEqual(kinds("see https://linear.app/acme/issue/DEMO-12/fix", own), []);
  assert.deepEqual(kinds("see https://acme.atlassian.net/browse/ABC-1", own), ["other-tracker"]);
  assert.deepEqual(kinds("blocked by OPS-7, done in DEMO-3", own), ["other-tracker"]);
  assert.deepEqual(kinds("ADR-0018, UTF-8 and DEMO-12", own), []);
  assert.deepEqual(kinds("blocked by OPS-7", { ...own, project: null }), []);
  const jira = { tracker: "jira", vcs: "github", jira: { site: "https://acme.atlassian.net", project: "PROJ" } };
  assert.deepEqual(kinds("https://acme.atlassian.net/browse/PROJ-1", { ...EMPTY_CONTEXT, project: projectIds(jira) }), []);
});

test("repository URLs of other owners are found; own, target, login and placeholder owners pass", () => {
  assert.deepEqual(values("fork of https://github.com/someco/private-tool and git@gitlab.com:otherco/x.git", PROJECT), [
    "https://github.com/someco/private-tool",
    "git@gitlab.com:otherco/x.git",
  ]);
  for (const clean of [
    "https://github.com/nerdway/nerdway/issues/68",
    "https://github.com/NerdWay/nerdway",
    "https://github.com/acme/app",
    "https://github.com/<owner>/<repo>",
    "https://github.com/orgs/someco/projects/1",
    "https://github.com/someco",
    "https://docs.github.com/en/rest",
  ]) {
    assert.deepEqual(kinds(clean, PROJECT), [], clean);
  }
  assert.deepEqual(kinds("https://github.com/someco/tool", { ...PROJECT, targetOwners: ["someco"] }), []);
  assert.deepEqual(kinds("https://github.com/jdoe/dotfiles", { ...PROJECT, allowed: { login: "JDoe", email: null } }), []);
  assert.deepEqual(kinds("https://github.com/someco/tool", EMPTY_CONTEXT), []);
  assert.deepEqual(kinds("https://dev.azure.com/otherorg/proj and https://otherorg.visualstudio.com", PROJECT), ["other-owner", "other-owner"]);
  const ado = { tracker: "ado", vcs: "ado", ado: { org: "Contoso", project: "Web" } };
  assert.deepEqual(kinds("--organization https://dev.azure.com/contoso", { ...EMPTY_CONTEXT, project: projectIds(ado) }), []);
});

test("the deny-list matches whole words in any letter case and never inside the login or the email", () => {
  assert.deepEqual(parsePrivateTerms("# my clients\nBigBank\n\n  project falcon  # codename\nBigBank\n"), ["BigBank", "project falcon"]);
  const context: ScanContext = { ...EMPTY_CONTEXT, terms: ["bigbank", "falcon"], allowed: { login: "falcon-dev", email: "me@bigbank.example" } };
  assert.deepEqual(values("Work for BIGBANK on Falcon.", context), ["BIGBANK", "Falcon"]);
  assert.deepEqual(kinds("bigbanking falconry", context), []);
  assert.deepEqual(kinds("@falcon-dev wrote to me@bigbank.example", context), []);
  assert.deepEqual(kinds("ping falcon-dev and falcon", { ...context, allowed: { login: null, email: null } }), ["private-term", "private-term"]);
});

test("project identifiers come from every block of the platform config, and other keys skip the project's own", () => {
  const dual = {
    tracker: "linear",
    agent_tracker: "github",
    vcs: "gitlab",
    linear: { team: "demo", project: "p" },
    github: { owner: "Acme", repo: "r" },
    gitlab: { group: "Acme-Group/backend", project: "api" },
    ado: { org: "Contoso" },
    jira: { site: "acme.atlassian.net", project: "proj" },
  };
  assert.deepEqual(projectIds(dual), { owners: ["acme", "acme-group", "contoso"], keys: ["DEMO", "PROJ"], jiraHosts: ["acme.atlassian.net"] });
  assert.deepEqual(projectIds(null), { owners: [], keys: [], jiraHosts: [] });
  const others = [{ tracker: "linear", linear: { team: "OPS" } }, { tracker: "jira", jira: { project: "DEMO" } }, "broken", { linear: { team: "ops" } }];
  assert.deepEqual(otherProjectKeys(others, projectIds(dual)), ["OPS"]);
});

test("the plan comments and PR descriptions of four merged pull requests give no finding", () => {
  const dir = join(import.meta.dirname, "..", "fixtures", "diff-gate");
  const files = readdirSync(dir).filter((name) => name.endsWith(".json"));
  assert.equal(files.length, 4);
  for (const name of files) {
    const fixture = JSON.parse(readFileSync(join(dir, name), "utf8")) as { plan: string; record: string };
    for (const [field, text] of [["plan", fixture.plan], ["record", fixture.record]] as const) {
      assert.deepEqual(scanText(text, `${name} ${field}`, PROJECT).map(findingLine), [], `${name} ${field}`);
    }
  }
});
