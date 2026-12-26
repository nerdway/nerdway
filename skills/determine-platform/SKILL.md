---
name: determine-platform
description: >-
  Find out and record which tracker holds this project's issues and which
  VCS host holds its code. Use when a skill reports that no platform is
  configured, or when the user asks: "jaka platforma", "ustal platformę",
  "set the platform", "which tracker".
---

# Determine platform

**Start-up.** Before the first step run
`node <base>/../../scripts/skill-start.ts determine-platform --ask-tool <tool>`
once: `<base>` is this skill's base directory, `<tool>` the first of
`SendToUser`, `clarify`, `AskUserQuestion`, `AskQuestion` you have (none: leave
it out). It prints the platform, tracker roles, host, vault and skill
extensions; apply the `before` ones now, the `after` ones after the last step.
If it fails, go on without extensions.

One pass: **read → infer → (ask) → write both places → bind statuses →
return**. The result is a `PlatformConfig` (schema in `workflow-graph.json`):
`tracker`, `vcs`, the identifier block of each platform in use, and the
`statuses` block `bind-statuses` adds. `adapter-op.ts` picks the adapters from
it for every core skill.

This skill may run at any issue status: it writes only the user-owned nerdway
config store (and the entity-page mirror), never a file in the repo.

## Adapters

**Operations.** Fill in and run what
`node ${CLAUDE_PLUGIN_ROOT}/scripts/adapter-op.ts <axis> <adapter> <operation-id>`
prints: the command of the adapter you name, whatever the config says. Add
`--no-cli` once that adapter's `## CLI` was printed;
`<axis> <adapter> --section "<heading>"` prints one section. Without a shell, or
when the script cannot run, follow *By hand* in
`${CLAUDE_PLUGIN_ROOT}/adapters/platform.md`.

If `${CLAUDE_PLUGIN_ROOT}` was not substituted, the plugin root is two
directories up from this skill's base directory; when no `adapters/` directory
is there, stop with `nerdway plugin root not found: this skill needs the
nerdway plugin install (README, Install)` and improvise no tracker or VCS
command.

## The config shape

Both places hold the same YAML object. Write only the keys that apply — the
identifier block of every platform in use, nothing for the others. The
`statuses` key belongs to `bind-statuses` (Step 5): keep an existing one
untouched, never write a new one here.

```yaml
tracker: linear
vcs: github
linear:
  team: DEMO
  project: 72aa8034-9c1f-4206-bd68-38af2eb9c87e
github:
  owner: nerdway
  repo: nerdway
```

| Key | Values | Identifier block |
|-----|--------|------------------|
| `tracker` | `linear`, `github`, `gitlab`, `ado`, `jira`, `none` | `linear: {team, project}` (project = UUID); `jira: {site, project, issueType?}` (site = Cloud hostname, project = key, optional localized work-item type); GitHub/GitLab/ADO trackers reuse the VCS block of the same platform; an ADO tracker's `ado.team`, `ado.board` and `ado.workItemType` are written by `bind-statuses`; optional `github.project` is the GitHub Project (v2) number for the `native` strategy |
| `vcs` | `github`, `gitlab`, `ado` | `github: {owner, repo, project?}`, `gitlab: {group, project}`, `ado: {org, project}` |
| `agent_tracker` | optional; a tracker other than `tracker`, or `none` | Dual tracker mode (`${CLAUDE_PLUGIN_ROOT}/adapters/tracker-roles.md`); reuses the identifier block of its platform. Carry it over when it is already in the project file. |
| `pr` | optional `{collapse_details, merge_method, base_branch}` | Readiness PR/MR layout, merge method, base branch. Carry it over when it is already in the project file. |
| `wiki` | optional `{path}` | Vault directory for `resolveVault`. Do not write this key here; carry it over when it is already in the project file. Absent, the implicit default is `<config dir>/wiki`. |

## Step 1 — Read what is already recorded

Check the sources in this order and keep the first one that yields a config:

1. **User nerdway config** for this repo, the start-up output's `platform:`
   line. `invalid` yields no config here: this skill is the one that rewrites
   it, so note what was wrong, report it in Step 6 and go on to source 2.
   `needs a decision` (a leftover `## Platform` section that could not be
   migrated) stops this skill: ask the user to keep the user config, take the
   repo values, or merge, then run `--resolve` as
   `${CLAUDE_PLUGIN_ROOT}/adapters/platform.md` says before writing anything.
2. **Entity page frontmatter** (`<WIKI>/entities/projects/<slug>.md`, slug
   from the SessionStart inject, `<WIKI>` and tier from the start-up output's
   `vault:` line, on tier `mcp` through
   `${CLAUDE_PLUGIN_ROOT}/adapters/vault/mcp.md`): the `platform:` key.
3. **Legacy entity page alias**: a `linear:` block without `platform:` means
   `tracker: linear` with its `team` and `project`; take `vcs` and its
   identifiers from the git remote (Step 2, first row). `linear: none` records
   no tracker — fall through to inference.

A config from source 1 that already matches source 2 needs no write: go to
Step 5. A config found in only one place is still written to
the other in Step 4.

## Step 2 — Infer

| Signal | Command | Reading |
|--------|---------|---------|
| VCS host | `git remote get-url origin` | host `github.com` → `github` (`owner/repo` from the path); host containing `gitlab` → `gitlab` (`group/project` from the path, subgroups kept in `group`); `dev.azure.com` or `*.visualstudio.com` (SSH hosts included) → `ado`, with `org` and `project` per the Azure DevOps table below |
| Tracker CLI | `trackers linear auth.check` | exit 0 → the Linear CLI is installed and authenticated |
| Linear project | `trackers linear project.list` | projects whose name equals the repo name, case-insensitive |
| Jira CLI | `trackers jira auth.check` | exit 0 → `acli` is installed and authenticated to Jira Cloud |
| Jira project | `trackers jira project.list` | projects whose `key` or `name` equals the repo name, case-insensitive |

Azure DevOps remotes come in four forms, and on `*.visualstudio.com` the
organisation is the subdomain, not the first path segment:

| Remote form | `org` | `project` |
|-------------|-------|-----------|
| `https://[<user>@]dev.azure.com/<org>/<project>/_git/<repo>` | first path segment | second path segment |
| `https://<org>.visualstudio.com/[DefaultCollection/]<project>/_git/<repo>` | subdomain | segment before `_git` |
| `git@ssh.dev.azure.com:v3/<org>/<project>/<repo>` | segment after `v3` | next segment |
| `<org>@vs-ssh.visualstudio.com:v3/<org>/<project>/<repo>` | segment after `v3` | next segment |

Percent-decode `project` (`My%20Project` → `My Project`); YAML-quote it when
it contains spaces.

The inference is **unambiguous** only when all three hold: the origin host
maps to exactly one VCS, the Linear CLI is authenticated, and exactly one
Linear project in exactly one team matches the repo name. Then the result is
`tracker: linear` plus that team key and project UUID, `vcs` from the host —
write it without asking. A matching Jira project is never unambiguous on its
own: `acli` being authenticated does not mean this repo's issues live in
Jira, so always ask (Step 3) when Linear did not settle.

## Step 3 — Ask (only when Step 2 is ambiguous)

Ask **one** question in plain chat — a numbered list, not `AskUserQuestion`,
which caps options at four. Put the recommendation first and give its reason
from the signals you collected:

```
Which platform does this project use?
  1. Linear + GitHub   (recommended — origin is github.com, Linear CLI authenticated, no project named <repo>)
  2. Linear + GitLab
  3. Linear + Azure DevOps
  4. GitHub Issues + GitHub
  5. GitLab Issues + GitLab
  6. Azure DevOps Boards + Azure DevOps
  7. Jira Cloud + GitHub
  8. Jira Cloud + GitLab
  9. Jira Cloud + Azure DevOps
Or answer `none` for no tracker (then name the VCS host).
```

Then ask only for the identifiers inference could not settle (for Linear: the
team key from `team.list`, the project from `project.list`; for Jira Cloud:
`jira.site` as the Cloud hostname, `jira.project` from `project.list`, and
optionally `jira.issueType` from the adapter's type-discovery recipe — leave
it unset when several types look equally likely).

When `tracker` is `github`, list the owner's Projects (`gh project list
--owner <github.owner> --format json --limit 100`). One project → record its
`number` as `github.project`. Several → ask which one, recommending a title
that matches the repo, or none. None → omit `github.project`; GitHub stays on
labels until `/board-setup` records a project. `--keys github` replaces the
whole `github` object, so write `owner`, `repo` and `project` together when
the number is known.

**Tracker mode** (when the tracker is not `none` and `agent_tracker` is
unset, or the user asks to change it): ask one question, single-tracker mode
recommended, "dual tracker mode, with the working record in another
tracker", or an own answer. Dual → ask which tracker and its identifiers,
as above, then record `agent_tracker`; single → record `agent_tracker:
none`.

A combination with no adapter yet is still recorded: `adapter-op.ts` stops a
core skill that needs it. Never substitute Linear for it.

## Step 4 — Write both places

**User nerdway config** — write through the script, never by editing a repo
file. Carry over existing top-level `agent_tracker`, `statuses`, `pr` and `wiki` keys. Pipe
the YAML object to:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/write-platform-config.ts" --repo "$(git rev-parse --show-toplevel)"
```

Non-zero exit → show the errors, fix the object with the user, write again.
Running the skill twice with the same result must leave the config file
unchanged.

**Entity page** — only when the vault is reachable (`tier=file` or `mcp`)
and the page exists. Follow `nerdway:nerdbrain-wiki` for the write (`updated:`
bump, one `log.md` line):

- set the frontmatter key `platform:` to the same object, keeping an existing
  `platform.statuses`, and omit `wiki` — `wiki.path` is machine-local;
- remove the legacy `linear:` block together with its nested lines and
  comment lines — one source, never two;
- nothing else on the page changes.

Skip the page silently with `tier=none` or no page; the user config alone is
enough.

## Step 5 — Bind statuses

With a tracker (anything but `none`), invoke `nerdway:bind-statuses` and
pass it the config from Step 4. It proposes how the tracker shows the
workflow phases, asks one question, and writes the `statuses` key into the
same section. When the user declines or it stops, carry on: without a
`statuses` block the tracker adapter's default applies.

`tracker: none` → skip this step.

## Step 6 — Return the result

Print the YAML block — including `statuses` when `bind-statuses` wrote it —
and where it was written (or that nothing changed). The calling skill takes
the platform from this output, or runs its start-up command again.

## Boundaries

- Never write platform metadata into the repository. The only writes are the
  user nerdway config (through `write-platform-config.ts`) and the entity-page
  mirror. The `statuses` key is written through `bind-statuses`.
- Vault access goes through the filesystem by default; an MCP server is the
  transport only where the vault filesystem is absent (ADR-0010). Never git
  against the vault (ADR-0004).
- Never create tracker projects, repos or teams here; that is
  `nerdway:new-project-workflow`.

## Related skills

- `nerdway:issue-writer` — delegates here when no platform is configured.
- `nerdway:bind-statuses` — the chain this skill ends with; also runs on
  its own.
- `nerdway:board-setup` — creates missing statuses, columns or labels and
  records `github.project` when a Project is chosen later.
- `nerdway:nerdbrain-wiki` — the write procedure for the entity-page mirror.
