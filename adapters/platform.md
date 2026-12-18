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
is the one recipe every skill uses to read that store. A skill's own list of
sources decides **when** the config is consulted; this file decides **how**.
Background: ADR-0018.

The config directory is `NERDWAY_CONFIG_DIR` when set, else
`$XDG_CONFIG_HOME/nerdway`, else `~/.config/nerdway` on Linux and macOS, else
`%APPDATA%\nerdway` on Windows. The slug is the same `resolveSlug` as the
nerdbrain wiki (`.nerdbrain-slug` override, else the `origin` remote with
aliases, else the directory name). The files hold identifiers, status
bindings, optional PR/MR layout flags and the optional `wiki.path` vault
directory; tokens stay in `gh` / `acli` / vault auth. `wiki.path` is any
directory: `~` is expanded, and a relative path is resolved against the
repository root in a repo-located project file (`.nerdway/config.yml`) and
against the config directory everywhere else. Skills that need the vault call
`node "<plugin root>/scripts/resolve-vault.ts" "$(git rev-parse --show-toplevel)"`
rather than reading this key themselves. The platform-config writer does not
inject `wiki.path`; absent, `resolveVault` uses `<config dir>/wiki`.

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

`<plugin root>` is the root the calling skill already resolved for its
adapter files: `${CLAUDE_PLUGIN_ROOT}`, or two directories up from the
skill's base directory when that variable was not substituted.

**1. Script (preferred, Node ≥ 24).** Run:

```bash
node "<plugin root>/scripts/validate-platform-config.ts" --print "$(git rev-parse --show-toplevel)"
```

| Exit code | Meaning | What the skill does |
|-----------|---------|---------------------|
| `0` | stdout is the platform config as JSON, already validated | use it as the platform |
| `3` | no user config for this repo | move on to the skill's next source |
| `4` | the config exists but is broken; stderr lists why | stop and report the errors with "fix the platform config — run `/determine-platform`"; never fall through to another source |
| `5` | a leftover `## Platform` section could not be migrated; stderr lists why | stop, ask the user (keep user config / take repo / merge), then run `node "<plugin root>/scripts/validate-platform-config.ts" --resolve keep-user\|take-repo\|merge "$(git rev-parse --show-toplevel)"`; never delete the section yourself |

Any other exit code or failure → use the manual read below. That includes
`1`, which comes from Node itself, not from the script (for example
`ERR_UNKNOWN_FILE_EXTENSION` on Node older than 24), and a missing `node`.
Outside a git repo there is no project slug from a worktree, so move on to
the skill's next source.

**2. Manual read (fallback).** Resolve the config directory as above and the
project slug the same way SessionStart does. Read
the project file (`<repo>/.nerdway/config.yml` if it exists, else
`<config dir>/<slug>/config.yml` if it exists), then `<config dir>/config.yml`.
Each file is a YAML map of strings, booleans and nested maps. For every top-level key,
the project file wins whole, except as above; keys missing there come from defaults. The
merged object is the platform config. Its keys are listed in
`determine-platform` (schema `PlatformConfig` in `workflow-graph.json`).

No files → move on to the skill's next source. YAML that does not parse, or
a map that is not a valid `PlatformConfig` → stop and report it, as for exit
code `4`.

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
