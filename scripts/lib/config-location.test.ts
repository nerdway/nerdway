import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { REPO_CONFIG_FILE, legacyUserProjectConfigPath, migrateLegacyProjectConfigs, originHost, originPath, projectConfigLocation, resolveSlug } from "./config-location.ts";

function fixture(): { root: string; repo: string; configDir: string; env: NodeJS.ProcessEnv } {
  const root = mkdtempSync(join(tmpdir(), "nerdway-location-"));
  const repo = join(root, "repo");
  const configDir = join(root, "config");
  mkdirSync(repo);
  writeFileSync(join(repo, ".nerdbrain-slug"), "demo\n");
  return { root, repo, configDir, env: { NERDWAY_CONFIG_DIR: configDir } };
}

test("the project config defaults to the user strategy under the config dir", () => {
  const { root, repo, configDir, env } = fixture();
  try {
    assert.deepEqual(projectConfigLocation(repo, env, { home: root }), {
      strategy: "user",
      path: join(configDir, "projects", "demo", "config.yml"),
      configDir,
      slug: "demo",
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a config file inside the repo selects the repo strategy by its presence", () => {
  const { root, repo, configDir, env } = fixture();
  try {
    mkdirSync(join(repo, ".nerdway"));
    writeFileSync(join(repo, REPO_CONFIG_FILE), "tracker: github\n");
    assert.deepEqual(projectConfigLocation(repo, env, { home: root }), {
      strategy: "repo",
      path: join(repo, ".nerdway", "config.yml"),
      configDir,
      slug: "demo",
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a directory named like the repo file does not count as the repo strategy", () => {
  const { root, repo, env } = fixture();
  try {
    mkdirSync(join(repo, REPO_CONFIG_FILE), { recursive: true });
    assert.equal(projectConfigLocation(repo, env, { home: root }).strategy, "user");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const FAKE_TOKEN = "fakesecret123";

function slugOf(remote: string, aliases?: string): string {
  const root = mkdtempSync(join(tmpdir(), "nerdway-remote-slug-"));
  try {
    const project = join(root, "Fallback Dir");
    mkdirSync(project);
    let aliasesPath: string | undefined;
    if (aliases !== undefined) {
      aliasesPath = join(root, "aliases");
      writeFileSync(aliasesPath, aliases);
    }
    return resolveSlug(project, { aliasesPath, gitRemote: () => remote });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const GITHUB_FORMS = [
  "https://github.com/acme/app.git",
  "https://github.com/acme/app",
  "https://github.com/acme/app.git/",
  "HTTPS://GitHub.com/Acme/App.git",
  "https://github.com:443/acme/app.git",
  "http://github.com/acme/app.git",
  "git@github.com:acme/app.git",
  "deploy@github.com:acme/app.git",
  "github.com:acme/app.git",
  "ssh://git@github.com/acme/app.git",
  "ssh://git@github.com:22/acme/app.git",
  "git+ssh://git@github.com/acme/app.git",
  "git://github.com/acme/app.git",
];

const USER_INFO_FORMS = [
  `https://x-access-token:${FAKE_TOKEN}@github.com/acme/app.git`,
  `https://${FAKE_TOKEN}@github.com/acme/app.git`,
  `http://user:${FAKE_TOKEN}@github.com/acme/app.git`,
  `ssh://user:${FAKE_TOKEN}@github.com:22/acme/app.git`,
  `git+ssh://${FAKE_TOKEN}@github.com/acme/app.git`,
  `git://user:${FAKE_TOKEN}@github.com/acme/app.git`,
  `user:${FAKE_TOKEN}@github.com:acme/app.git`,
];

const AZURE_FORMS = [
  "https://acme@dev.azure.com/acme/My%20Project/_git/app",
  `https://acme:${FAKE_TOKEN}@dev.azure.com/acme/My%20Project/_git/app`,
  "https://dev.azure.com/acme/My%20Project/_git/app",
  "git@ssh.dev.azure.com:v3/acme/My%20Project/app",
  "ssh://git@ssh.dev.azure.com/v3/acme/My%20Project/app",
  "https://acme.visualstudio.com/My%20Project/_git/app",
  "https://acme.visualstudio.com/DefaultCollection/My%20Project/_git/app",
  `https://user:${FAKE_TOKEN}@acme.visualstudio.com/My%20Project/_git/app`,
  "acme@vs-ssh.visualstudio.com:v3/acme/My%20Project/app",
];

test("user info is removed from the remote before the slug is built, for every scheme", () => {
  for (const remote of USER_INFO_FORMS) {
    const slug = slugOf(remote);
    assert.equal(slug, "github-com-acme-app", remote);
    assert.equal(slug.includes(FAKE_TOKEN), false, remote);
  }
});

test("the https, scp-like and ssh forms of one repository give one slug", () => {
  for (const remote of GITHUB_FORMS) assert.equal(slugOf(remote), "github-com-acme-app", remote);
});

test("the Azure DevOps https and ssh forms of one repository give one slug", () => {
  for (const remote of AZURE_FORMS) assert.equal(slugOf(remote), "dev-azure-com-acme-my-project-app", remote);
  assert.equal(slugOf("https://dev.azure.com/acme/_git/app"), slugOf("git@ssh.dev.azure.com:v3/acme/app/app"));
});

test("the clean GitHub slugs stay as they were", () => {
  assert.equal(slugOf("https://github.com/o/r"), "github-com-o-r");
  assert.equal(slugOf("https://github.com/o/r.git"), "github-com-o-r");
  assert.equal(slugOf("git@github.com:o/r.git"), "github-com-o-r");
  assert.equal(slugOf("https://github.com/acme/.github.git"), "github-com-acme--github");
  assert.equal(slugOf("git@gitlab.com:group/sub/app.git"), "gitlab-com-group-sub-app");
});

test("characters outside a-z, 0-9 and - become -, one for one", () => {
  assert.equal(slugOf("git@gitlab.com:group/my_app.git"), "gitlab-com-group-my-app");
  assert.equal(slugOf("https://example.com/~dev/app.git"), "example-com--dev-app");
});

test("the alias file renames the folded host, with user info gone", () => {
  assert.equal(slugOf(`https://${FAKE_TOKEN}@github.com/acme/app.git`, "github.com=gh\n"), "gh-acme-app");
  assert.equal(slugOf("git@ssh.dev.azure.com:v3/acme/My%20Project/app", "dev.azure.com=ado\n"), "ado-acme-my-project-app");
});

test("a local path remote has no host and keeps only its path", () => {
  assert.equal(slugOf("/srv/git/app.git"), "srv-git-app");
  assert.equal(slugOf("file:///srv/git/app.git"), "srv-git-app");
  assert.equal(slugOf("C:\\repos\\app"), "c--repos-app");
  assert.equal(slugOf("../app.git"), "app");
});

test("a remote that leaves nothing falls back to the directory name", () => {
  assert.equal(slugOf("@@@"), "fallbackdir");
});

test("a slug from a remote holds only a-z, 0-9 and -", () => {
  for (const remote of [...GITHUB_FORMS, ...USER_INFO_FORMS, ...AZURE_FORMS, "https://example.com/A B/c%2Fd_e.git", "git@[::1]:acme/app.git"]) {
    assert.match(slugOf(remote), /^[a-z0-9]+(-[a-z0-9]*)*[a-z0-9]$/, remote);
  }
});

test("the origin host and path follow a URL rewrite, and the project slug keeps the URL as it was cloned", () => {
  const { root, repo } = fixture();
  try {
    rmSync(join(repo, ".nerdbrain-slug"));
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "ignore" });
    git("init");
    assert.equal(originHost(repo), "");
    assert.equal(originPath(repo), "");
    git("remote", "add", "origin", "work:team/app");
    git("config", "url.git@gitlab.example.test:.insteadOf", "work:");
    assert.equal(originHost(repo), "gitlab.example.test");
    assert.equal(originPath(repo), "team/app");
    assert.equal(resolveSlug(repo), "work-team-app");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
