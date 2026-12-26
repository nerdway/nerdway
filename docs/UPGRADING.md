# Upgrading from 0.75.0 or earlier

## 0.90.0: project configs move into `projects/`

User-strategy project configs moved from `<config dir>/<slug>/config.yml` to
`<config dir>/projects/<slug>/config.yml` (ADR-0027). The SessionStart hook
moves every legacy project directory on the first session after the update;
`wiki/` is never touched, and a project whose slug resolves to `wiki` or
`projects` now reports a reserved-name error instead of writing into a
nerdway-owned directory; switch that project to the `repo` strategy or give
it a `.nerdbrain-slug` override. Nothing to do by hand; the first session
after the update migrates the machine.

This page takes an install of nerdway 0.75.0 or earlier to the current `main` (0.88.0). Several changes in between are breaking and have no compatibility alias: old names are ignored without a warning. Work through the sections in order, or jump to [Upgrade order](#upgrade-order) for the short version.

Upgrades from one release to the next need nothing from this page; an entry of [the changelog](../CHANGELOG.md) says when a version asks you to do something. The install check at session start tells you when a newer release is out and how to update to it (see [The plugin tells you when it is out of date](USER-GUIDE.md#the-plugin-tells-you-when-it-is-out-of-date)).

## Your installed version

In Claude Code, the plugin list shows the installed version:

```bash
claude plugin list
```

In Cursor, a local clone carries the version in its manifest:

```bash
grep '"version"' ~/.cursor/plugins/local/nerdway/.claude-plugin/plugin.json
```

## Summary

| Change | Version | Breaking | Your action | Check |
|---|---|---|---|---|
| [Selective CLI bootstrap](#new-and-changed-skills) | 0.76.0 | no | none | `/nerdway:bootstrap-clis` asks before installing |
| [Plugin identity](#plugin-identity) | 0.77.0 | yes | reinstall, update prompts and rules | `claude plugin list`, skills listed as `nerdway:` |
| [Environment variables](#environment-variables) | 0.77.0 | yes | rename `*_` variables to `NERDWAY_*` | no old names in your shell profile |
| [Jira Cloud tracker](#new-and-changed-skills) | 0.78.0 | no | none, unless you use Jira | `acli jira auth status` |
| [Platform config in the user store](#platform-config-in-the-user-store) | 0.79.0, 0.81.0 | yes | open a session in each repo, then remove `## Platform` from `CLAUDE.md` | `validate-platform-config.ts` |
| [Board setup](#new-and-changed-skills) | 0.80.0 | no | none | `/nerdway:board-setup` |
| [Collapsed readiness PR layout](#yaml-and-config-sections) | 0.82.0 | no | none, or set `pr.collapse_details: false` | `validate-platform-config.ts --print pr.collapse_details` |
| [Wiki location](#wiki-location) | 0.83.0, 0.83.1 | yes, if you used the old default vault path | set `wiki.path` | `resolve-vault.ts` |
| [YAML and config sections](#yaml-and-config-sections) | 0.84.0, 0.85.0 | only for files with duplicate keys | fix duplicate keys | `validate-platform-config.ts` |
| [Slack intake](#new-and-changed-skills) | 0.86.0 | no | none, unless you use it | `slack-project.ts` |
| [Live wiki and wiki root](#live-wiki-and-wiki-root) | 0.87.0 | yes, if `wiki.path` or `NERDWAY_WIKI` points at a vault root that holds the wiki in a subfolder | append that subfolder to the value | `resolve-vault.ts --json` |
| [Setup skill and project-config location](#setup-skill-and-project-config-location) | 0.88.0 | no | none; run `/nerdway:nerdway-setup` to check a vault-root `wiki.path` | `setup-state.ts --preflight` |
| [Any vault connector, and writes through it](#0920-any-vault-connector-and-writes-through-it) | 0.92.0 | no | none, or set `wiki.connector` when several servers fit | `resolve-vault.ts --json` |
| [The drain reads Done issues](#0970-the-drain-reads-done-issues) | 0.97.0 | no | once, `drain since <YYYY-MM-DD>` for entries queued before the last 30 days | `/nerdway:nerd-personal-docs drain` reports the issue counts |
| [One slug per repository, without credentials](#01000-one-slug-per-repository-without-credentials) | 0.100.0 | only if your remote carries a login, a token, `ssh://`, a port, `_` or is on Azure DevOps | rename the entity page in your wiki if its slug changed; rotate a token that reached a synced wiki or a backup | the `slug:` line at session start |
| [Private data kept out of tracker writes](#01010-private-data-is-kept-out-of-tracker-writes) | 0.101.0 | only if your issues or PRs carry private data on purpose | none; list your own terms in `<config dir>/private-terms` | a write with a home path in its body is refused |
| [Skill extensions, and `extensions` is a reserved name](#01030-skill-extensions-and-extensions-is-a-reserved-name) | 0.103.0 | only if a project's slug is `extensions` | none; such a project switches to the `repo` strategy or a `.nerdbrain-slug` override | `skill-extensions.ts list` |
| [The drain reports what it cannot read](#01060-the-drain-reports-what-it-cannot-read) | 0.106.0 | no | update every machine that drains; once, `drain since <YYYY-MM-DD>` to find entries skipped before | the drain report lists unreadable comments with a reason |
| [One start-up command, and the platform only from the config](#01100-one-start-up-command-and-the-platform-only-from-the-config) | 0.110.0 | only if a project's platform stands only on its wiki page | once, `/nerdway:determine-platform` in such a project; allow the new commands if you had allowed the old one | `skill-start.ts issue-workflow` prints a `platform:` line with your tracker |

## The plugin directory

Some checks below run a script that ships with the plugin. In the commands, `<plugin dir>` is one of these:

- Claude Code: `~/.claude/plugins/cache/nerdway/nerdway/<version>`, for example `~/.claude/plugins/cache/nerdway/nerdway/0.87.0`.
- Cursor local install: `~/.cursor/plugins/local/nerdway`.
- Any clone of `https://github.com/nerdway/nerdway` at the same version.

The scripts need `node` 24 or newer. `<your repo>` is the root of the project you work in.

## Plugin identity

Version 0.77.0, breaking, no aliases.

The plugin and its marketplace are both `nerdway`, installed from `https://github.com/nerdway/nerdway`. If you installed the plugin or its marketplace under another id before, remove that plugin and that marketplace first, so the two copies are not loaded at the same time. In Claude Code, the plugin list and the marketplace list show what is installed:

```bash
claude plugin list
```

```bash
claude plugin marketplace list
```

Then install as the [README](../README.md#install) describes: in Claude Code `/plugin marketplace add https://github.com/nerdway/nerdway` and `/plugin install nerdway@nerdway`; in Cursor the team marketplace, or a local clone at `~/.cursor/plugins/local/nerdway`.

What changed with the identity:

- **Slash and skill ids** use the `nerdway:` prefix: `/nerdway:issue-workflow`, `nerdway:grill`, the agents `nerdway:plan-gatherer`, `nerdway:review-judge`, `nerdway:review-mapper`, `nerdway:review-sceptic` and `nerdway:review-synthesizer`, and the workflows `nerdway:plan-context-fanout` and `nerdway:review-verify`. Skill directory names did not change, and no skill was removed or renamed.
- **Your own text** that calls a skill by the old prefix is not rewritten for you: saved prompts, `AGENTS.md`, `CLAUDE.md`, user rules and scripts. Search them for `:issue-workflow`, `:grill` and the other skill names and replace the old prefix with `nerdway:`.
- **The readiness PR marker** is `<!-- nerdway:pr-body -->`. A pull request opened before the upgrade still carries the old marker, so the workflow treats its description as written by hand and posts the new readiness description as a comment instead of replacing it. To let the workflow manage that description again, replace the old marker line in the PR description with `<!-- nerdway:pr-body -->`.
- **Copies of plugin skills** in your own skill directories (`~/.claude/skills`, `~/.cursor/skills`, `~/.agents/skills`, and the same under a project) shadow the plugin's current skills. The install check names each one at session start: a copy under an old skill name as `stale copy of the nerdway skill <name> at <path>: remove it`, a copy under a current name that your agent also loads as `the nerdway skill <name> is loaded twice, from the plugin and from <path>: remove that copy`. Delete each directory it names.

You are done with this step when the plugin list shows `nerdway@nerdway` at 0.87.0 and your agent lists the skills as `nerdway:<name>`.

## Environment variables

Version 0.77.0, breaking, no aliases.

| Old name | New name |
|---|---|
| `*_HOST` | `NERDWAY_HOST` |
| `*_NO_ISSUE` | `NERDWAY_NO_ISSUE` |
| `*_CACHE_DIR` | `NERDWAY_CACHE_DIR` |
| `*_MAIN_VERSION` | `NERDWAY_MAIN_VERSION` |
| `*_SKILL_DIRS` | `NERDWAY_SKILL_DIRS` |

The install check now caches in `~/.cache/nerdway` (or `$XDG_CACHE_HOME/nerdway`), unless `NERDWAY_CACHE_DIR` says otherwise.

Added later:

- `NERDWAY_CONFIG_DIR` (0.79.0) moves the user config directory; see [Platform config in the user store](#platform-config-in-the-user-store).
- `NERDWAY_WIKI` (0.83.0) points at the wiki directory; see [Wiki location](#wiki-location).
- `NERDWAY_NO_UPDATE_CHECK` (0.93.0) turns the version check at session start off, and `NERDWAY_RELEASE_VERSION` replaces `NERDWAY_MAIN_VERSION`; see [0.93.0: the update check follows releases](#0930-the-update-check-follows-releases).

Unchanged: `NERDBRAIN_VAULT` (still read, after `NERDWAY_WIKI`), `NERDBRAIN_INJECT_BUDGET` and `NERDBRAIN_ALIASES`.

The old names are ignored without a warning. A forgotten old `*_NO_ISSUE=1` therefore turns the commit gate back on, and an old `*_HOST` no longer picks the host adapter. Search your shell profiles for the old suffixes and rename every match you set for this plugin:

```bash
grep -nE '_(HOST|NO_ISSUE|CACHE_DIR|MAIN_VERSION|SKILL_DIRS)=' ~/.bashrc ~/.zshrc ~/.profile
```

Unrelated variables such as `DOCKER_HOST` match the pattern too; leave those alone. Check what the current shell exports:

```bash
env | grep '^NERDWAY_'
```

## Platform config in the user store

Version 0.79.0, breaking; copy-only since 0.81.0.

The platform config (tracker, VCS, identifiers, status map) used to be a `## Platform` YAML block in the repo `CLAUDE.md`. It now lives outside the repository, in your user config directory:

- `<config dir>/<slug>/config.yml` for one project;
- `<config dir>/config.yml` for defaults shared by all projects.

The config directory is the first of these that applies:

1. `NERDWAY_CONFIG_DIR`;
2. `$XDG_CONFIG_HOME/nerdway`;
3. `%APPDATA%\nerdway` on Windows;
4. `~/.config/nerdway`.

The slug is the first line of a `.nerdbrain-slug` file in the repo root when there is one. Otherwise it comes from the host and the repository path of the `origin` remote, with every other character turned into `-`: `github.com/acme/app` becomes `github-com-acme-app` whatever URL form or login the remote uses (since 0.100.0; see [0.100.0: one slug per repository, without credentials](#01000-one-slug-per-repository-without-credentials)). A repository without a remote uses its directory name.

What happens automatically: on session start, a leftover `## Platform` section in `CLAUDE.md` is copied into the user config when the case is clear. The plugin never writes or deletes `CLAUDE.md`. A section counts as a leftover only when one of its fenced `yaml` blocks names `tracker` or `vcs` as a top-level key; a `## Platform` heading with anything else under it is your own text, and the plugin leaves it alone without a message. When the section and an existing user config differ, the agent asks you once to keep the user config, take the repo values, or merge them, and runs the same command you can run yourself:

```bash
node <plugin dir>/scripts/validate-platform-config.ts --resolve keep-user <your repo>
```

The other choices are `take-repo` and `merge`. The choice is recorded in `<config dir>/<slug>/legacy-platform.resolved`; from then on the user config wins. Every session reminds you that the section is no longer read until you remove it from `CLAUDE.md` or change it.

What you do:

1. Open one agent session in each repository that had a `## Platform` section, so the copy runs. Instead, you can run `/nerdway:determine-platform` in that repository, or write the file yourself through `scripts/write-platform-config.ts` (it reads YAML on stdin).
2. Check the result.
3. Delete the `## Platform` section from `CLAUDE.md` and commit that change.

Check that the platform config resolves; the command prints the config as JSON, or `no platform config`. It runs the same copy as the session start, so it also works as the first step:

```bash
node <plugin dir>/scripts/validate-platform-config.ts --print <your repo>
```

Check that the section is gone from the repository (`REPO` is its path):

```bash
grep -n '^## Platform' "$REPO"/CLAUDE.md
```

If you ran 0.79.0 or 0.80.0: those releases already removed the section from `CLAUDE.md` after copying it, and deleted a `CLAUDE.md` that held nothing else. There is nothing to restore; the user store is the source. If that removal is still uncommitted in a working tree, commit it or discard it on purpose.

## Wiki location

Versions 0.83.0 and 0.83.1, breaking if you relied on the old default.

The wiki (vault) no longer has a hardcoded default path. The directory is the first of these that is set:

1. `NERDWAY_WIKI`;
2. `NERDBRAIN_VAULT`;
3. `wiki.path` in the project file `<config dir>/<slug>/config.yml`;
4. `wiki.path` in the defaults file `<config dir>/config.yml`;
5. `<config dir>/wiki`.

If your vault sits at the old default path recorded in [ADR-0021](adr/0021-configurable-wiki-location.md), or anywhere else, set it so nothing moves:

```yaml
wiki:
  path: <your current vault directory>
```

Put it in the defaults file, or in a project file for one project. A path may start with `~`; a relative path is resolved against the config directory (since 0.88.0, against the repository root in a repo-located project file). A defaults file that holds only `wiki.path` is valid and does not count as a platform setup, so a repository without its own project file still asks for `/nerdway:determine-platform`. The plugin does not create the wiki directory.

Check where the wiki resolves; `source` is `env`, `project`, `defaults` or `default`, and `exists` says whether the directory is there:

```bash
node <plugin dir>/scripts/resolve-vault.ts --json <your repo>
```

## Live wiki and wiki root

Version 0.87.0, breaking for one setup.

**Wiki root.** The resolved path is the wiki directory itself: `guides/`, `entities/projects/<slug>.md`, `index.md` and `log.md` sit directly in it. Skills no longer append a fixed `5-wiki` subfolder. If your `wiki.path`, `NERDWAY_WIKI` or `NERDBRAIN_VAULT` points at the root of an Obsidian vault that keeps the wiki in its `5-wiki` subfolder, append `/5-wiki` to the value:

```yaml
wiki:
  path: <your vault directory>/5-wiki
```

The default `<config dir>/wiki` (`~/.config/nerdway/wiki` on Linux and macOS) is unchanged, so a default install keeps working.

**Live wiki.** Guides and Checkpoints entries are written only to the wiki directory on your own machine (a workstation), and count only after the plugin checked the file there. A cloud session, a chat bot's box or a sandbox never writes into its copy of the wiki, and the `mcp` connector tier no longer receives these writes; reads are unchanged. Without a reachable workstation, the text is posted on the issue as `## Pending guide` or `## Pending checkpoint`, the PR merges with `Refs <ID>` and the issue stays In Review. The next session on your workstation prints a once-a-day line asking you to run `/nerdway:nerd-personal-docs drain`, which writes, verifies and finishes those issues. If you closed issues from remote sessions before, expect them to queue now.

The machine probe reads `NERDWAY_MACHINE` (`workstation` or `remote`) first; set it where the probe guesses wrong, for example `NERDWAY_MACHINE=remote` in a sandbox that holds a copy of your wiki.

Check the wiki root and the machine; on your workstation `path` is the folder that holds `index.md`, and `live` is `true`:

```bash
node <plugin dir>/scripts/resolve-vault.ts --json <your repo>
```

## Setup skill and project-config location

Version 0.88.0, not breaking.

**Setup skill.** `/nerdway:nerdway-setup` checks the machine and the current project and walks you through what is missing, one question at a time. Its first check is the wiki root. If you came from 0.86.0 or earlier with a `wiki.path` that points at a vault root holding the wiki in a subfolder (see [Live wiki and wiki root](#live-wiki-and-wiki-root)), run it: it names the subfolder and offers to write the corrected `wiki.path` into the file that holds it, with a before/after. `issue-writer` now runs its preflight first and continues at once when everything is in place.

**Project-config location.** The project config can now live in one of two places. `user` is the default and is today's path, `<config dir>/<slug>/config.yml`, so existing configs are read unchanged and nothing needs to move. `repo` keeps the file at `.nerdway/config.yml` in the repository, for settings that should travel with it; it holds no secrets. In a repo-located file a relative `wiki.path` resolves from the repository root (`docs/wiki` is `<repo>/docs/wiki`); in the `user` file and the defaults it still resolves against the config directory. Switch with `nerdway-setup` or `project-config.ts move --to repo|user`; see [Where the project config lives](USER-GUIDE.md#where-the-project-config-lives).

Check the state of a repository:

```bash
node <plugin dir>/scripts/setup-state.ts --preflight --caller you <your repo>
```

## YAML and config sections

Versions 0.84.0 and 0.85.0, breaking only for a file with a duplicate key.

Config files are read as full YAML 1.2 through a vendored copy of the `yaml` library. Comments, block scalars, flow collections, quoted strings and anchors are accepted. A write changes only the section it updates, so your comments, key order and keys the plugin does not know survive. Duplicate keys are now an error; a file that older releases read without complaint still reads the same, unless it repeats a key.

Settings that do not belong to the plugin core go under `extensions.<id>`. An unknown top-level key is kept and reported as a notice that points at `extensions:`, not an error. The [config section API](CONFIG-SECTIONS.md) describes the sections and their keys.

Since 0.82.0, `pr.collapse_details` (default true) gives the readiness PR description a short Summary with the details collapsed. To keep the older flat layout, set it to false:

```yaml
pr:
  collapse_details: false
```

Check that every config file of a project validates; the command ends with `OK:` or lists the errors, duplicate keys included:

```bash
node <plugin dir>/scripts/validate-platform-config.ts <your repo>
```

Check the layout the readiness description will use:

```bash
node <plugin dir>/scripts/validate-platform-config.ts --print pr.collapse_details <your repo>
```

## New and changed skills

None of these needs an action unless you start using the feature.

- **Selective CLI bootstrap (0.76.0).** `/nerdway:bootstrap-clis` shows the CLIs as a multi-select and installs only what you pick, after a yes. A skill that needs one missing CLI asks for that tool alone. Installing every entry is `scripts/bootstrap-clis.ts --all`.
- **Jira Cloud tracker (0.78.0).** The value `tracker: jira` works through the official Atlassian CLI `acli` 1.3.0 or newer, with `jira.site`, `jira.project` and an optional `jira.issueType`. The commit gate accepts `PROJ-123` style IDs in branch names. See [Requirements](../README.md#requirements) for the login.
- **Board setup (0.80.0).** `/nerdway:board-setup` creates missing statuses, columns or labels after your consent and hands the result to `/nerdway:bind-statuses`, which now only maps. GitHub Issues gains the `native` strategy on the Status field of a Projects (v2) board.
- **Slack intake (0.86.0).** A project Slack channel can start the issue lifecycle, configured by an optional `slack` section (`owner`, `channel`, `autonomous`). See [Slack intake](USER-GUIDE.md#slack-intake).

## 0.91.0: the Slack axis is removed

The `slack-thread` host, the `slack-intake` skill, the `slack` config
section and the Slack-aware dispatch prose are gone (ADR-0024 rejected).
An install that still carries a `slack:` block in its config gets the
standard unknown-key notice; delete the block.

## 0.92.0: any vault connector, and writes through it

No action is needed; three things behave differently.

**Vault connector.** On a machine without the wiki directory, such as a cloud session, the skills reach the wiki through any connected MCP server that reads and writes your vault. Earlier versions accepted one server name only, so a connector under another name left the wiki off. Guides and Checkpoints entries are now written through the connector and checked by reading them back; before, a cloud session could only queue them on the issue as `## Pending guide` or `## Pending checkpoint`. This replaces the sentence about the `mcp` tier in [Live wiki and wiki root](#live-wiki-and-wiki-root). A copy of the wiki directory on a remote machine is still never written, and the queue remains for a session that reaches neither a workstation nor a connector.

When more than one connected server offers vault tools, name yours:

```yaml
wiki:
  connector: <server name as your host shows it>
```

The environment variable `NERDWAY_WIKI_CONNECTOR` does the same and wins over the file. The check prints the name, or `null` when none is set:

```bash
node <plugin dir>/scripts/resolve-vault.ts --json <your repo>
```

**Language of guides and wiki headings.** A new guide is written in the language of the guides already in your wiki, else in the language you write in. Earlier versions always wrote Polish. An entity page that lists its guides under `## Dokumentacja` keeps that heading; a page without such a section gets `## Documentation`. New entries of `index.md` go under whichever heading already lists your project pages.

**Commit subjects.** The empty start-of-work commit is `Start work on <ID>` instead of the Polish subject of earlier versions; commits with the older subject are still recognised. The leftover commit of `issue-close` follows the convention your repository's history shows.

## 0.93.0: the update check follows releases

No action is needed. The install check at session start compares your copy with the newest [GitHub release](https://github.com/nerdway/nerdway/releases) instead of the `main` branch, so you hear about a version once it is released, with a link to its notes. Its cache is now `release-version.json`; the older `main-version.json` beside it (in `~/.cache/nerdway`, or the directory `NERDWAY_CACHE_DIR` names) is no longer read and can be deleted. `NERDWAY_MAIN_VERSION` is now `NERDWAY_RELEASE_VERSION`; only the manual run of the check in [Contributing](CONTRIBUTING.md) used it. `NERDWAY_NO_UPDATE_CHECK=1` turns the version check off.

## 0.96.0: the commit gate follows your branch names

No action is needed. The check that blocks `git commit` and `git push` on a branch without an issue ID changed in four ways:

- On GitHub Issues, GitLab Issues and Azure DevOps Boards a branch such as `fix/123-login`, `jane/123-login` or `issue-123` now passes. A branch that starts with a year and a month, such as `2026-12-fix`, no longer passes: name it with the issue number or name the issue in the commit message.
- A commit whose message comes from a file (`git commit -F <file>`) is judged by that file. A commit with no message on the command line, or `git commit --amend --no-edit`, is no longer blocked; the push of the branch still is.
- In Claude Code the reminder comes once per session instead of on every prompt. It keeps a small stamp per session under `reminder/` in the cache directory (`~/.cache/nerdway`, or the directory `NERDWAY_CACHE_DIR` or `CLAUDE_PLUGIN_DATA` names), and removes stamps older than a week.
- The new `issue_gate` config key turns the check off (`enabled: false`) or changes the exempt branch prefixes (`exempt_prefixes`), for one project or for all of them, with no restart. `NERDWAY_NO_ISSUE=1` keeps working. See [No commit without an issue](USER-GUIDE.md#no-commit-without-an-issue).

## 0.97.0: the drain reads Done issues

The drain (`/nerdway:nerd-personal-docs drain`) now reads the issues Done in the last 30 days as well as the active ones. Earlier versions read only Todo, In Progress and In Review, so a Checkpoints entry queued on the issue after it was closed, as a cloud session does at the end of a run, was never written. Entries stranded longer ago than 30 days are drained once by hand:

```text
/nerdway:nerd-personal-docs drain since <YYYY-MM-DD>
```

Use the date of the oldest issue you closed from a session without your wiki. The `## Checkpoint` answer the drain posts now carries an `Entry:` line naming the entry it wrote; answers posted before still count, so nothing is written twice.

## 0.99.0: the wiki is opt-in

If you keep a wiki on your own machine (the default `<config dir>/wiki` exists, or `wiki.path` or `NERDWAY_WIKI` is set), nothing changes. Otherwise the wiki is now off until you turn it on, and nothing about it is injected, asked for or posted:

- The session start prints no wiki block.
- Closing an issue needs no `## Personal guide` comment. The pull request merges with `Fixes <ID>` and the issue reaches Done; no `## Pending guide`, `## Pending checkpoint` or `Not needed:` comment is posted.
- A notes server you connected is never written to because of the tools it offers. The skills use the server you name in `wiki.connector` or `NERDWAY_WIKI_CONNECTOR`; for a server they find by its tools they ask you once, and save a yes to `wiki.connector`.

Check the state; `enabled` is `true` when the wiki is on:

```bash
node <plugin dir>/scripts/resolve-vault.ts --json <your repo>
```

**Cloud sessions with a vault connector.** Where no nerdway config exists, as in a cloud session, the wiki is now off unless something there turns it on. Earlier versions found the connector by its tools. Set `NERDWAY_WIKI_CONNECTOR` to the server's name in that environment, or keep the key in a project config inside the repository (`.nerdway/config.yml`):

```yaml
wiki:
  connector: <server name as your host shows it>
```

**Saying no.** `/nerdway:nerdway-setup` asks once whether you want a wiki. A no writes `wiki.enabled: false` to `<config dir>/config.yml`, which keeps the wiki off even when an empty `<config dir>/wiki` is left from an earlier setup. The environment variables above still turn it on.

**Issues left In Review.** An issue that an earlier version left In Review with a `## Pending guide` because you had no wiki stays there. With the wiki off, move it to Done by hand.

## 0.100.0: one slug per repository, without credentials

The project slug (see [Platform config in the user store](#platform-config-in-the-user-store)) is now built from the host and the repository path of the `origin` remote only, and holds only `a-z`, `0-9` and `-` ([ADR-0031](adr/0031-canonical-project-slug.md)). Before, a login or a token in the remote URL became part of the slug, and so of the session context, the config directory name, the drain stamp in the cache directory and the entity page name; and one repository got a different slug over `ssh://`, with a port, or over HTTPS and SSH on Azure DevOps.

The slugs of `https://github.com/acme/app(.git)` and `git@github.com:acme/app.git` stay `github-com-acme-app`, and a `.nerdbrain-slug` file still wins. These change:

| `origin` remote | Before | Now |
|---|---|---|
| `https://x-access-token:<token>@github.com/acme/app.git` | `x-access-token-<token>@github-com-acme-app` | `github-com-acme-app` |
| `ssh://git@github.com/acme/app.git` | `ssh---git@github-com-acme-app` | `github-com-acme-app` |
| `ssh://git@github.com:22/acme/app.git` | `ssh---git@github-com:22-acme-app` | `github-com-acme-app` |
| `git@gitlab.com:group/my_app.git` | `gitlab-com-group-my_app` | `gitlab-com-group-my-app` |
| `https://acme@dev.azure.com/acme/My%20Project/_git/app` | `acme@dev-azure-com-acme-my%20project-_git-app` | `dev-azure-com-acme-my-project-app` |
| `git@ssh.dev.azure.com:v3/acme/My%20Project/app` | `ssh-dev-azure-com-v3-acme-my%20project-app` | `dev-azure-com-acme-my-project-app` |

**What moves on its own.** The first time a repository is opened after the update, its project config under the old slug (`<config dir>/projects/<old slug>/`, or the older `<config dir>/<old slug>/`) moves to `<config dir>/projects/<new slug>/`, and its drain stamp is renamed. A config already present under the new slug is never overwritten; the old directory then stays where it is.

**What you rename by hand.** The plugin moves no wiki page. If the slug of a project changed, rename `entities/projects/<old slug>.md` in your wiki to `<new slug>.md` and change the `slug:` line in its frontmatter; otherwise the next session reports no page and a new one is created. Fix links to the page the same way. The session context prints the new slug on the `slug:` line. An alias line for an SSH-only Azure DevOps host (`ssh.dev.azure.com=...`) now has to name `dev.azure.com`, the host all four Azure DevOps forms fold to.

**Leftovers.** Two clones of one repository with different URL forms may each have had a config; the first one opened moves, and the other stays under its old name. List the directories whose name still carries a login or a port, then merge or delete them by hand:

```bash
ls "<config dir>/projects" | grep -E '[@:%_]'
```

If a token reached a slug, it was also written into those directory names, into the entity page name and into session transcripts. Rotate the token if any of them is synced or backed up.

## 0.101.0: private data is kept out of tracker writes

A new hook reads the text of every write to the tracker or the code host (the `gh`, `glab`, `linearis`, `acli` and `az` commands the adapters use, and MCP tools that create or change issues, pull or merge requests, reviews or comments) and refuses it when the text holds a private network address, an internal host name, a home directory path, a secret, a reference to another tracker or a repository URL of another owner. Nothing needs to be done. To also block client names or code names, list them one per line in `<config dir>/private-terms`. A session in which texts must go out as written starts with `NERDWAY_NO_PRIVATE_CHECK=1` in the agent's environment. See [No private data in tracker writes](USER-GUIDE.md#no-private-data-in-tracker-writes).

## 0.103.0: skill extensions, and `extensions` is a reserved name

Installed skill extensions live in `<config dir>/extensions/`
([ADR-0032](adr/0032-skill-extensions.md)), so `extensions` joins `wiki`,
`projects` and `private-terms` as a reserved name. A project whose slug
resolves to `extensions` reports the reserved-name error instead of writing,
and a pre-0.90 project directory named `extensions` is no longer moved into
`projects/`. Switch such a project to the `repo` strategy or give it a
`.nerdbrain-slug` override. Nothing else changes: with no extension
installed, every skill behaves as before.

Skill extensions add your own steps to any skill; see [Skill extensions](USER-GUIDE.md#skill-extensions).

## 0.106.0: the drain reports what it cannot read

Earlier versions skipped a queued guide or Checkpoints entry without a word when its comment used the collapsed layout or had no `Page:` line. The drain now reads the collapsed layout and lists every queue comment it still cannot read, with the reason. Run it once over the time you have been using a session without your wiki, to find what was skipped:

```text
/nerdway:nerd-personal-docs drain since <YYYY-MM-DD>
```

For a comment the report calls unreadable, add the missing line to the comment and drain again, or delete the comment when its text is already in your wiki.

Update the plugin on every machine that runs the drain. The `Entry:` line of a `## Checkpoint` answer now ends with a digest of the entry. This version still accepts older answers, but an older version does not recognize the new ones and would write those entries a second time.

## 0.110.0: one start-up command, and the platform only from the config

Every skill now starts with one command, `skill-start.ts`, and gets the commands of your tracker and code host from `adapter-op.ts` with your repository, project and status names already filled in. Two things may need you once.

**The platform is read only from the nerdway config.** Earlier versions also took it from the `platform:` or `linear:` block of the project's wiki page. In a project where it stands only there, a skill now says that no platform is configured. Run `/nerdway:determine-platform` there; it reads that page and saves the platform to your config. To see what a skill gets:

```bash
cd <your repo>
node <plugin dir>/scripts/skill-start.ts issue-workflow
```

**Permission rules.** If you allowed `skill-extensions.ts load` so that a skill starts without a prompt, allow `skill-start.ts` and `adapter-op.ts` instead. Both only print; neither runs a tracker or code host command.

A value in the config that holds a quote, `$`, a backtick or another character a shell gives a meaning to is no longer put into a command. The printed command then starts with a `Not filled:` line that names the value. Correct it with `/nerdway:determine-platform`, or `/nerdway:bind-statuses` for a status name.

## Upgrade order

1. Rename the environment variables in your shell profiles and start a new shell.
2. Remove any plugin or marketplace installed under another id, then install `nerdway@nerdway`.
3. Update saved prompts, rules files and scripts to the `nerdway:` prefix, and delete stale skill copies the install check names.
4. Open a session in each repository that has a `## Platform` section in `CLAUDE.md`, and answer the conflict question if the agent asks it.
5. Set `wiki.path` (or `NERDWAY_WIKI`) if you keep a wiki, pointing at the folder that holds `index.md` and `entities/`. `/nerdway:nerdway-setup` checks it for you.
6. Remove the `## Platform` section from each `CLAUDE.md` and commit.
7. Run the checks below.

You are done when:

- the plugin list (`claude plugin list`) or the Cursor manifest shows 0.87.0, and a new session prints no install warning;
- the environment (`env | grep '^NERDWAY_'`) shows the variables you use, and your profiles hold no old names;
- the platform check (`validate-platform-config.ts --print <your repo>`) prints your platform for every project;
- the section search (`grep -n '^## Platform' "$REPO"/CLAUDE.md`) prints nothing;
- the wiki check (`resolve-vault.ts --json <your repo>`) prints your wiki directory with `"exists":true` and, on your workstation, `"live":true`, if you keep a wiki.
