# Platform config — reading it from disk

Every project records its platform (tracker, VCS, their identifiers, the
optional `statuses` block and the optional `pr` settings) in a user-owned
store outside the repository.
Defaults live in `<config dir>/config.yml`; the project overlay lives at the
project-config location: `<config dir>/projects/<project-slug>/config.yml`
(pre-0.90 installs keep the legacy `<config dir>/<project-slug>/config.yml`
until a SessionStart migration moves it; `wiki`, `projects` and `extensions` are reserved
names and a project resolving to them reports an error instead of writing) (`user`, the
default) or `.nerdway/config.yml` in the repository (`repo`, chosen when that
file exists). A key present in the project file
replaces the default's key whole (`issue_gate` and `skill_extensions` merge
entry by entry); missing keys come from defaults. This file
is the one recipe every skill uses to read that store.
Background: ADR-0018.

The config directory is `NERDWAY_CONFIG_DIR` when set, else
`$XDG_CONFIG_HOME/nerdway`, else `~/.config/nerdway` on Linux and macOS, else
`%APPDATA%\nerdway` on Windows. The slug is the same `resolveSlug` as the
nerdbrain wiki (`.nerdbrain-slug` override, else the `origin` remote with
aliases, else the directory name). The files hold identifiers, status
bindings, optional PR/MR layout flags and the optional `wiki.path`: any
directory, `~` expanded, a relative path resolved against the repository
root in `.nerdway/config.yml` and against the config directory elsewhere,
`<config dir>/wiki` when absent. Tokens stay in `gh` / `acli` / vault auth.

## Read the store, never the context

Always resolve the platform from disk at the moment it is needed. Never take
it from a `CLAUDE.md` that happens to be in the conversation context, and
never treat a leftover `## Platform` section in the repo as the live config
once the user store has it.

A SessionStart hook migrates a leftover `## Platform` section by itself in
the clear case (no project config yet, the section parses, the slug is
unambiguous): it writes the project file, reads it back, and compares. It
never edits or deletes `CLAUDE.md`. Every later session reminds the user
the leftover section is no longer read and can be removed by hand. On
conflict or any doubt it writes nothing and reports; ask the user to keep
the user config, take the repo values, or merge, then run
`--resolve keep-user|take-repo|merge`. After a resolve, the user config
wins and the leftover is ignored until the section changes.

## The recipe

`<plugin root>` is `${CLAUDE_PLUGIN_ROOT}`, or two directories up from the
skill's base directory when that variable was not substituted. Three scripts
(Node ≥ 24) read the store, validate it and report the same states: the
start-up command `skill-start.ts` prints the platform on its `platform:`
line, `adapter-op.ts` picks the adapter by it, and
`node "<plugin root>/scripts/validate-platform-config.ts" --print "$(git rev-parse --show-toplevel)"`
prints the config alone.

| State | Exit code | What the skill does |
|-------|-----------|---------------------|
| JSON | `0` | use it as the platform |
| `not configured` | `3` | run `/determine-platform`, or do what the skill says for this case |
| `invalid` | `4` | stop and report the errors with "fix the platform config: run `/determine-platform`"; never use another source |
| `needs a decision` | `5` | a leftover `## Platform` section could not be migrated: stop, ask the user (keep user config / take repo / merge), then run the printed `--resolve` command; never delete the section yourself |

`skill-start.ts` prints the state and exits `0`.

## By hand

Without a shell, or when a script cannot run (no `node`, or a Node older
than 24):

1. **Config.** Resolve the config directory as above and the slug as
   SessionStart does. Read the project file, then `<config dir>/config.yml`,
   and merge them as above. No file → `not configured`; YAML that does not
   parse or is no valid `PlatformConfig` (schema in `workflow-graph.json`) →
   `invalid`.
2. **Tracker and VCS.** Read `adapters/trackers/<tracker>.md` and
   `adapters/vcs/<vcs>.md` at the plugin root; `agent_tracker` names the
   agent tracker's file. No such file, or a `—` row → stop and report it;
   never fall back to another platform.
3. **Values.** The adapter's `## Issue ID` says what each placeholder stands
   for. The strategy and map are the `statuses` block, else the adapter's
   `## Statuses`; skip text under the heading of another strategy
   (`### native`, `### label`, `### comment`). A value with a quote, backtick,
   `$`, `;`, backslash or line break, or a leading `-`, goes into no command:
   stop and report its key.
4. **Host.** `adapters/hosts/<host>.md`: the first of `grok-bot`, `hermes`,
   `claude-code`, `cursor` whose `## Detection` fits, else `claude-code`.
5. **Vault.** `## Tier` of `adapters/vault/mcp.md`.

## Base branch

The branch an issue starts from and its PR/MR targets; never assume `main`.
The first source with a name wins:

1. `pr.base_branch`: `node "<plugin root>/scripts/validate-platform-config.ts" --print pr.base_branch "$(git rev-parse --show-toplevel)"`
   prints the name in quotes, or `null` (exit codes as above);
2. the VCS adapter's `repo.default-branch`;
3. `git symbolic-ref --short refs/remotes/origin/HEAD` without `origin/`
   (unset after some clones; `git remote set-head origin --auto` sets it).

None → stop with "no base branch: set `pr.base_branch`".

## Writes

Only `determine-platform` (the whole project config, or `--defaults`) and
`bind-statuses` (the `statuses` key, and the `ado` board keys) write the
store. They call `node "<plugin root>/scripts/write-platform-config.ts"` and
never edit a file in the repo. After either one runs, the calling skill
takes the platform from that skill's printed result or reads the store again
with this recipe.
