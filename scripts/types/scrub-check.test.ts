import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  EXEMPT_PATHS,
  LOCAL_ENV_VAR,
  SCRUB_PATTERN_SOURCE,
  TEXT_RULES,
  loadLocalTerms,
  parseLocalTerms,
  scrubCheckErrors,
  scrubCheckSources,
  scrubTextErrors,
  validateScrubCheck,
} from "./scrub-check.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const privateOrg = ["nerd", "4rent"].join("");

test("scrubCheckErrors: a private-track string is reported with its path and line", () => {
  const errors = scrubCheckErrors([{ path: "README.md", source: "# Title\n\nSee NER-123 for context.\n" }]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^README\.md:3: /);
});

test("scrubCheckErrors: every matching line is reported once", () => {
  const errors = scrubCheckErrors([
    { path: "docs/USER-GUIDE.md", source: "NER-1\nplain\nGRO-2\n" },
  ]);
  assert.deepEqual(
    errors.map((error) => error.slice(0, error.indexOf(" "))),
    ["docs/USER-GUIDE.md:1:", "docs/USER-GUIDE.md:3:"],
  );
});

test("scrubCheckErrors: Proxmox, Coder, pve and the private Linear URL match", () => {
  const errors = scrubCheckErrors([
    {
      path: "docs/ARCHITECTURE.md",
      source: `Proxmox\nCoder\npve1\nhttps://linear.app/${privateOrg}/issue/x\n`,
    },
  ]);
  assert.equal(errors.length, 4);
});

test("scrubCheckErrors: a bare private-org brand string fails", () => {
  const errors = scrubCheckErrors([{ path: "README.md", source: `see ${privateOrg} for the private track\n` }]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^README\.md:1: /);
});

test("scrubCheckErrors: mixed-case brand and env-style leak fail", () => {
  const mixed = `${privateOrg.toUpperCase()}_X`;
  const errors = scrubCheckErrors([{ path: "README.md", source: `${mixed}\n` }]);
  assert.equal(errors.length, 1);
});

test("scrubCheckErrors: a nerdway string passes", () => {
  assert.deepEqual(
    scrubCheckErrors([{ path: "README.md", source: "# nerdway\n\nInvoke /nerdway:issue-writer.\n" }]),
    [],
  );
});

test("scrubCheckErrors: exempt paths may name the patterns", () => {
  const source = `patterns: ${SCRUB_PATTERN_SOURCE}\n`;
  assert.deepEqual(
    scrubCheckErrors(EXEMPT_PATHS.map((path) => ({ path, source }))),
    [],
  );
});

test("scrubCheckErrors: a clean file is silent", () => {
  assert.deepEqual(scrubCheckErrors([{ path: "README.md", source: "# nerdway\n\nMIT plus paid support.\n" }]), []);
});

test("scrubCheckSources: every exempt path is tracked", () => {
  const paths = new Set(scrubCheckSources(repoRoot).map((file) => file.path));
  for (const path of EXEMPT_PATHS) {
    assert.ok(paths.has(path), path);
  }
});

test("validateScrubCheck: the public tree is clean outside exempt files", () => {
  assert.deepEqual(validateScrubCheck(repoRoot), []);
});

const fails = (id: string, text: string): void => {
  const errors = scrubTextErrors("body", text);
  assert.ok(
    errors.some((error) => error.includes(`[${id}]`)),
    `${id} should fire on: ${text}\n${errors.join("\n")}`,
  );
};
const passes = (text: string): void => {
  assert.deepEqual(scrubTextErrors("body", text), [], text);
};

test("scrubTextErrors: a report names the source, the line, the rule and the line text", () => {
  const errors = scrubTextErrors("issue.md", "fine\nopen http://10.1.2.3:8080/\n");
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^issue\.md:2: \[private-ip\] .*: open http:\/\/10\.1\.2\.3:8080\/$/);
});

test("scrubTextErrors: every rule has an id and a message", () => {
  const ids = TEXT_RULES.map((rule) => rule.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const rule of TEXT_RULES) assert.ok(rule.message.length > 0, rule.id);
});

test("private-ip: private ranges, shared address space and internal host suffixes fail", () => {
  for (const text of ["10.0.0.5", "192.168.1.20", "172.16.0.1", "172.31.255.1", "169.254.1.1", "100.64.0.1", "100.127.9.9", "host.example.ts.net", "nas.home.arpa", "box.lan"]) {
    fails("private-ip", `reach it at ${text} now`);
  }
});

test("private-ip: public addresses, versions and other ranges pass", () => {
  for (const text of ["8.8.8.8", "172.32.0.1", "172.15.0.1", "100.128.0.1", "100.63.0.1", "version 1.10.0.2", "110.0.0.5", "file.lang", "plan.lan2"]) {
    passes(`see ${text}`);
  }
});

test("home-path: a named user's home directory fails on macOS, Linux and Windows", () => {
  fails("home-path", "log in /Users/jan/src/app/log.txt");
  fails("home-path", "see `/home/jan/.config/x`");
  fails("home-path", "C:\\Users\\jan\\Desktop");
});

test("home-path: placeholders and unrelated paths pass", () => {
  passes("use /Users/<name>/src or /home/user/src or /home/runner/work");
  passes("use /Users/$USER/src and /home/${USER}/src and C:\\Users\\%USERNAME%\\x");
  passes("the folder src/home/index.ts and skills/Users/readme");
});

test("tracker-key: a project key and a tracker URL fail", () => {
  fails("tracker-key", "tracked in ABC-123");
  fails("tracker-key", "see (XYZ-9)");
  fails("tracker-url", "https://linear.app/team/issue/ABC-1");
  fails("tracker-url", "https://acme.atlassian.net/browse/ABC-1");
});

test("tracker-key: the keys this repository uses and well-known identifiers pass", () => {
  passes("ADR-0014 and UTF-8 and SHA-256 and ISO-8601 and CVE-2026-1234 and HTTP-2 and abc-123 and a-ABC-1b");
});

test("email: an address fails; noreply, git@ and example addresses and package refs pass", () => {
  fails("email", "write to jan@somewhere.pl");
  fails("email", "Jan <jan@gmail.com>");
  passes("12345+x@users.noreply.github.com and noreply@github.com and git@github.com:nerdway/nerdway.git");
  passes("me@example.com and you@example.org and nerdway@nerdway and plugin@1.2.3 and @scope/pkg");
});

test("secret: token shapes and secret references fail", () => {
  const ghp = ["ghp", "_", "a".repeat(36)].join("");
  const slack = ["xoxb", "-", "1".repeat(12), "-abc"].join("");
  const aws = ["AKIA", "A".repeat(16)].join("");
  const pem = ["-----BEGIN ", "RSA PRIVATE KEY", "-----"].join("");
  fails("secret", `token ${ghp}`);
  fails("secret", `token ${slack}`);
  fails("secret", `key ${aws}`);
  fails("secret", pem);
  fails("secret", "run op://vault/item/field");
  passes("a token such as ghp_ is redacted; sk-short; the op CLI");
});

test("personal-go-ahead: a go-ahead tied to a person fails", () => {
  fails("personal-go-ahead", "Run evals only with my OK.");
  fails("personal-go-ahead", "Merge after his approval.");
  fails("personal-go-ahead", "wait for my go-ahead");
  fails("personal-go-ahead", "with the owner's permission");
  fails("named-go-ahead", "Needs approval of Jan first.");
  fails("named-go-ahead", "Needs Jan's approval first.");
});

test("personal-go-ahead: a neutral project rule passes", () => {
  passes("Evals are opt-in; prefer measurements that need no model.");
  passes("A pull request needs an approving review before it is merged.");
  passes("Without approval from a maintainer the check stays red.");
  passes("the approval of the change is recorded in the pull request");
});

test("own-setup: one's own machines, tooling and assistants as actors fail", () => {
  fails("own-setup", "ran it on my laptop");
  fails("own-setup", "my bots keep doing this");
  fails("own-setup", "our assistant opened it");
  fails("own-setup", "the bot keeps pasting paths");
  fails("own-setup", "on the homelab");
  fails("own-setup", "inside the tailnet");
});

test("own-setup: describing the product passes", () => {
  passes("The agent reads the adapter; the Slack bot token is optional.");
  passes("A bot account may open the pull request.");
});

test("ai-attribution: trailers and signatures fail", () => {
  fails("ai-attribution", "Co-authored-by: Someone <a@b.c>");
  fails("ai-attribution", "Generated with Claude Code");
  fails("ai-attribution", "\u{1F916} done");
  passes("The commit has an author trailer rule; co-authors are listed in the body.");
});

test("non-english: Polish letters fail, plain English passes", () => {
  fails("non-english", "zażółć gęślą jaźń");
  passes("naive cafe resume");
});

test("private-track: the file check's strings fail in text, whole words only", () => {
  fails("private-track", "see NER-12");
  fails("private-track", "the Proxmox host");
  fails("private-track", "a Coder workspace");
  fails("private-track", `the ${privateOrg} plugin`);
  passes("the decoder and the encoder and an improved pipeline");
});

test("scrubTextErrors: a clean issue body passes", () => {
  passes("### Objective\n\nMake `scripts/x.ts` check the text.\n\n- [ ] it works — check: `node --test`\n");
});

test("parseLocalTerms: literals match case-insensitively, re: lines are patterns, comments are skipped", () => {
  const { terms, errors } = parseLocalTerms("# note\n\nSecretBox\nre:^host-\\d+$\n");
  assert.deepEqual(errors, []);
  assert.equal(terms.length, 2);
  assert.ok(terms[0].matches("on the secretbox today"));
  assert.ok(!terms[0].matches("on the box"));
  assert.ok(terms[1].matches("HOST-42"));
  assert.ok(!terms[1].matches("a host-42"));
});

test("parseLocalTerms: a broken pattern is an error that names the line", () => {
  const { terms, errors } = parseLocalTerms("ok\nre:(\n", "list.txt");
  assert.equal(terms.length, 1);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^list\.txt:2: /);
});

test("scrubTextErrors: a local term fails a line and names the list line", () => {
  const { terms } = parseLocalTerms("SecretBox\n");
  const errors = scrubTextErrors("body", "fine\nrun it on SecretBox\n", terms);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^body:2: \[local-deny-list\] matches \.scrub-local\.txt:1: /);
});

test("scrubCheckErrors: a local term also fails a tracked file", () => {
  const { terms } = parseLocalTerms("SecretBox\n");
  const errors = scrubCheckErrors([{ path: "README.md", source: "ok\nSecretBox\n" }], terms);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^README\.md:2: /);
});

test("loadLocalTerms: a missing default file is no error; the env var names another file", () => {
  const dir = mkdtempSync(join(tmpdir(), "scrub-"));
  assert.deepEqual(loadLocalTerms(dir, {}), { terms: [], errors: [] });
  writeFileSync(join(dir, ".scrub-local.txt"), "alpha\n");
  assert.equal(loadLocalTerms(dir, {}).terms.length, 1);
  const other = join(dir, "other.txt");
  writeFileSync(other, "beta\ngamma\n");
  assert.equal(loadLocalTerms(dir, { [LOCAL_ENV_VAR]: other }).terms.length, 2);
  assert.equal(loadLocalTerms(dir, { [LOCAL_ENV_VAR]: join(dir, "nope.txt") }).errors.length, 1);
});

const cli = join(repoRoot, "scripts", "scrub-check.ts");
// Point every run at an empty list by default, so a maintainer's own .scrub-local.txt cannot change a result.
const emptyList = join(mkdtempSync(join(tmpdir(), "scrub-")), "empty.txt");
writeFileSync(emptyList, "");

function runCli(args: string[], options: { input?: string; env?: Record<string, string> } = {}) {
  const result = spawnSync("node", [cli, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    input: options.input,
    env: { ...process.env, [LOCAL_ENV_VAR]: emptyList, ...options.env },
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

test("cli --text -: clean stdin exits 0, an offending line exits 1 and is printed", () => {
  assert.equal(runCli(["--text", "-"], { input: "nothing to see\n" }).code, 0);
  const bad = runCli(["--text", "-"], { input: "fine\nreach 192.168.0.9 here\n" });
  assert.equal(bad.code, 1);
  assert.match(bad.err, /stdin:2: \[private-ip\].*192\.168\.0\.9/);
});

test("cli --text <file>...: every file is checked and reported under its own name", () => {
  const dir = mkdtempSync(join(tmpdir(), "scrub-"));
  const clean = join(dir, "clean.md");
  const dirty = join(dir, "dirty.md");
  writeFileSync(clean, "ok\n");
  writeFileSync(dirty, "ok\nmail jan@somewhere.pl\n");
  assert.equal(runCli(["--text", clean]).code, 0);
  const both = runCli(["--text", clean, dirty]);
  assert.equal(both.code, 1);
  assert.ok(both.err.includes(`${dirty}:2: [email]`));
  assert.ok(!both.err.includes(`${clean}:`));
});

test("cli: usage errors and unreadable files exit 2", () => {
  assert.equal(runCli(["--text"]).code, 2);
  assert.equal(runCli(["--nope"]).code, 2);
  assert.equal(runCli(["--text", "/nonexistent/file.md"]).code, 2);
});

test("cli: the local deny-list applies to the text mode and a broken list exits 2", () => {
  const dir = mkdtempSync(join(tmpdir(), "scrub-"));
  const list = join(dir, "local.txt");
  writeFileSync(list, "# mine\nSecretBox\n");
  const hit = runCli(["--text", "-"], { input: "on SecretBox\n", env: { [LOCAL_ENV_VAR]: list } });
  assert.equal(hit.code, 1);
  assert.match(hit.err, /\[local-deny-list\]/);
  assert.equal(runCli(["--text", "-"], { input: "on SecretBox\n" }).code, 0);
  writeFileSync(list, "re:(\n");
  assert.equal(runCli(["--text", "-"], { input: "x\n", env: { [LOCAL_ENV_VAR]: list } }).code, 2);
});

test("cli: the file mode still passes on the public tree", () => {
  const result = runCli([]);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /^OK: \d+ tracked files checked/);
});
