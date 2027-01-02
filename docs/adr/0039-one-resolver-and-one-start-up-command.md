# ADR-0039: One resolver picks the adapter, and one command starts a skill

*Amended by #160 (2027-01-02): the start-up command also prints `merge:`, the method of `pr.merge_method` and whether it is configured or the default, so an agent that reads no close-out instructions still sees that the method is settled.*

## Status

Accepted (2026-12-26)

## Context

[ADR-0038](0038-typed-ports-and-dependency-direction.md) made an operation a
typed port, but a skill still had to choose the adapter that implements it.
Every core skill carried its own copy of the rules: read the platform config,
else the entity page, map `tracker` and `vcs` to file paths, find the agent
host from environment variables, probe the wiki. The copies drifted apart, and
each one was a chance for the agent to take the wrong adapter.

Three costs came with it:

- A skill started with separate steps: load the extensions, read the platform,
  resolve the wiki, detect the host, and load the extensions again at the end.
- `adapter-op.ts` printed the text of an adapter as it stands. The agent then
  replaced placeholders such as `<github.owner>` itself, and read the recipes
  of all three status strategies although a project has one.
- The token budget counted whole adapter files, although no session had to
  read a whole one any more. A saving in what is printed did not show.

## Decision

**A skill names an operation ID, and `scripts/adapter-op.ts` picks the
adapter.** The axis follows from the ID through the `adapters` block of
`workflow-graph.json`; the project's config, the vault tier and the host say
which adapter of that axis. Only `auth.check` needs its axis, because two axes
have it.

| Call | Use |
|---|---|
| `adapter-op.ts <operation-id>` | the configured adapter, values filled in |
| `adapter-op.ts <axis> <operation-id>` or `<axis> --section "<heading>"` | the same, for `auth.check` and for one section |
| `adapter-op.ts <axis> <adapter> …` | the adapter named, no config read |

The third form is for the four skills that work before a valid config exists:
`determine-platform`, `new-project-workflow`, `bind-statuses` and
`board-setup`. The exit code tells the reasons apart: 1 the operation cannot be
printed, 2 wrong arguments, 3 no platform configured, 4 invalid config, 5 a
leftover `## Platform` section needs a decision. On 3 the skill runs
`determine-platform`, stops, or goes on without a tracker, as its text says. No
error leads to another platform's command.

**The printed command is ready to run.** Placeholders that come from the config
are filled in. The repository of an issue and the repository of the code are
different placeholders: `--issue-repo` changes the first one only.

**Only the configured status strategy is printed, in every operation.** A
tracker adapter puts whatever one strategy alone needs under a `### native`,
`### label` or `### comment` heading: in the recipes below its Operations table,
in `## CLI` and in `## Status strategies`. A table row says what all strategies
share and names the recipe. The resolver prints the shared text and the group of
the configured strategy, and all groups with their headings when it reads no
config. A command of another strategy in the Command column would be run by
mistake, whatever a note next to it says.

**A config value is untrusted input.** A config may lie in the repository, so a
pull request can change it. A value with a character that could end a quoted
argument or start a command goes into no command: the placeholder stays, and a
`Not filled:` line above says why. Every placeholder whose value may hold
spaces stands in quotes in the adapters, which a test checks.

**`scripts/skill-start.ts <skill>` is the one start-up command.** It prints the
platform, the tracker roles, the host, the vault tier and the skill's
extensions of both slots. The `platform:` line is the object the workflow
islands take, so a skill passes it on as it is. Every skill carries the same
paragraph for it. The agent names its ask tool with `--ask-tool`, because a
script cannot see the agent's tools; a host taken for want of any signal is
printed as `assumed`.

**A host without a shell follows one recipe**, *By hand* in
`adapters/platform.md`. It is the only place that describes how to choose an
adapter in words, and the only fallback a skill names.

**The budget counts what is printed.** A flow in `skill-budget.json` lists the
files a session reads and the example platform; the check renders every
operation those files name through the same code as the scripts and adds it. A
flow lists by hand only the operations of the skills it calls.

## Relation to earlier decisions

- [ADR-0005](0005-platform-adapters-as-reference-files.md) stands. Adapters stay
  Markdown, and the scripts print commands but never run one. Who picks the
  file changes: a script instead of each skill.
- [ADR-0012](0012-host-adapters-for-post-plan.md) stands, except that skills no
  longer detect the host themselves.
- [ADR-0032](0032-skill-extensions.md) stands, except that one command at the
  start replaces the two `load` calls. `skill-extensions.ts load` stays for
  whoever calls it.

## Considered options

- **The resolver runs the command**: rejected. It would need the credentials
  and the network, hide from the user what is run, and turn Markdown adapters
  into code. ADR-0005 rejected that for the same reasons.
- **The entity page stays a source of the platform**: rejected. It made every
  skill carry a second reading rule, and the page may be out of reach.
  `determine-platform` still reads it, and saves what it finds to the config.
- **Escaping an unsafe value instead of leaving it out**: rejected. The right
  escape depends on where in a command the value stands, and the recipes hold
  shell, JSON, GraphQL and jq. No real tracker needs such a value.
- **Islands ask the resolver too**: rejected. A workflow script cannot run a
  command, so islands still get adapter paths.
- **Detecting the host from the environment alone**: rejected. The surest sign
  of Hermes and Grok Bot is their ask tool, which a script cannot see.

## Consequences

- A project whose platform stands only on its entity page is asked to run
  `/determine-platform` once.
- A skill starts with one call instead of several, and a user who allowed the
  old extension command has to allow the new one.
- Every core flow of `issue-workflow` got smaller, although the flows now also
  count the tracker roles recipe, which they left out before. The old ceilings
  counted whole adapter files, so they overstate the saving. Measured on the
  same operations with the scripts of both versions, the core reads 14 to 22
  percent less and a phase on GitHub 8 to 16 percent less.
- A tracker adapter repeats a list command under more than one strategy where
  the commands differ, so the file itself is slightly longer than before.
- A new adapter works in every core skill without a change to any of them. A
  new placeholder needs an entry in `scripts/lib/adapter-values.ts` when its
  value comes from the config.
- The printed text goes into the agent's context as an instruction. That is
  why values are checked before they are filled in, and why line breaks in a
  value never reach the start-up output.
