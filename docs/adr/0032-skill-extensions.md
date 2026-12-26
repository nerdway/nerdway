# ADR-0032: Skill extensions are Markdown steps a skill applies when their `when` fits

*Amended by ADR-0039 (2026-12-26): a skill loads both slots with one command at its start, `scripts/skill-start.ts <skill>`, and applies the `after` ones after its last step.*

## Status

Accepted (2026-12-18)

## Context

A skill's behaviour is fixed by the files in `skills/`. A team that wants one
extra step (a house review rule before close-out, one more question when
filing an issue) has to fork the plugin and carry the change through every
update. ADR-0022 and ADR-0023 gave the user config a place for third-party
settings (`extensions.<id>`) and left loading third-party content out of
scope. #82 adds a loader for one kind of third-party content: instructions
for skills.

## Decision

**A skill extension is a git repository of Markdown files that the user
installs into the config directory, and that every skill reads before and
after its own steps, applying each file whose `when` the agent judges to
fit.**

1. **Path contract.** An installed extension lives in
   `<config dir>/extensions/<extension-name>/`, and its files in
   `<skill-name>/<before|after>/<file>.md`. One repository is one extension
   under one name and may cover any number of skills; the repository layout
   is the installed layout. `extensions` is a reserved config-directory
   name, next to `wiki`, `projects` and `private-terms`. A file needs YAML
   frontmatter with a non-empty `when`; the body is the instructions. A file
   without them, a symbolic link, or anything that is not a regular Markdown
   file is skipped with a reason. Names that start with a dot are ignored.
   Files come back in a fixed order: by extension name, then by file name,
   in plain code-unit order.
2. **Loading.** Every `SKILL.md` carries one paragraph below its title that
   runs `scripts/skill-extensions.ts load <skill> before` before the first
   step and the same with `after` after the last step, resolved from the
   skill's base directory. The command prints nothing when there is nothing
   to apply, so a user without extensions pays for one sentence and never
   reads the recipe. A failed command or a missing script means no
   extensions, which keeps the standalone skills standalone.
3. **Agent-judged `when`.** `adapters/skill-extensions.md` is the one recipe:
   the agent judges each `when` the way it judges a skill's `description`,
   applies the files that fit in the printed order, and prints
   `Applied skill extension: <extension-name> (<skill-name>/<slot>/<file>)`
   for each, nothing when none applies. A skill run from another skill
   applies its own extensions.
4. **Power over skill rules.** An applied extension takes precedence over
   the skill's own text where they conflict, including skipping a step or a
   gate. Every frozen rule is held by a decision gate in skill text, so an
   extension can override those too; that is the user's choice, made at
   install and named on every use. Extensions change what skills instruct
   and nothing else: hooks, agents and workflow islands are out of their
   reach, and nothing in an extension is executed.
5. **Switches, merged entry by entry.** An installed extension is on. The
   core config section `skill_extensions` maps an extension name to `true`
   or `false`. A core section can now ask for `merge: "entries"`: the
   project file overrides only the entries it lists, unlike every other key,
   which the project file replaces whole. `skill_extensions` and
   `issue_gate` use it, and one helper (`mergeConfigLayers`) applies the
   rule wherever the two layers meet. A config that does not parse or an
   invalid `skill_extensions` makes the loader apply nothing and report the
   error, because "on" would switch back on what the user switched off.
6. **Install with consent tied to a commit.** `install <git-url>` clones into
   a temporary directory, prints each skill, slot, file and `when`, any
   `<skill-name>` directory that matches no skill, and the exact command
   that applies that commit, and leaves nothing behind. The second call,
   `--confirm <commit>`, clones into a dot-named staging directory, refuses
   when the tip has moved, and moves it into place. `update` works the same
   on the installed checkout, without touching its working tree before the
   confirmation; `remove` deletes the directory; `list` shows each extension
   on or off for the current project and which layer decided. git runs with
   `--` before the URL, without submodules. The name is the last segment of
   the URL without `.git`, or `--name`.
7. **Room to grow.** An extension directory may carry other content beside
   its skill directories in a later version; today the loader reads only
   `<skill-name>/<before|after>/`.

`extensions.<id>` keeps its meaning (ADR-0023): third-party config sections
and code are still not loaded.

## Considered Options

- **A hook that injects extensions** - rejected: hooks differ per runtime,
  and the skill, not the host, knows when its first and last steps are.
- **A trigger list matched by code** (keywords, phases) - rejected: the
  situations users describe ("the PR touches the public API") are judgments,
  the same kind a skill description already asks for.
- **A shorter pointer that always reads the recipe** - rejected: it costs
  every session several times more tokens than a command that prints
  nothing when nothing is installed.
- **Extensions may not skip a frozen-rule gate** - rejected for now: the
  issue settled that an extension may skip a gate, and the applied line and
  the off switch keep the user in control.
- **A plain second call with no commit** - rejected: the consent would cover
  whatever the repository holds at the second call, not what was shown.
- **Pinning a tag or commit at install** - deferred: install takes the tip
  of the default branch, and update moves to the new tip after confirmation.

## Consequences

- Installing an extension is trusting its author: there is no sandbox, no
  signing and no review beyond the install summary. The guide says so.
- Every skill run makes two extra commands, each a permission prompt in the
  default mode; one allow rule covers them.
- Every `SKILL.md` grew by one paragraph; the ceilings it pushed past their
  limit were raised by hand to the measured values.
- No extension applies where the config directory does not exist (a cloud
  session) or where Node 24 is missing.
- Whether a skill pinned to a small model judges `when` reliably is measured
  by the evals of `issue-start` and `issue-close`.
