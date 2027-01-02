# User Guide

This guide is for developers who install this plugin - but it is not only an installation manual. The plugin is a working implementation of **graph engineering**: a discipline for building agent workflows as explicit graphs with typed data on every edge, instead of prose chains held together by good intentions. This guide explains the discipline first, then shows how the plugin puts it into practice, and finally covers the practical matter of installing and driving it day to day.

Contents:

- [What is graph engineering?](#what-is-graph-engineering)
- [How the plugin practices it](#how-the-plugin-practices-it)
- [Programming in this spirit yourself](#programming-in-this-spirit-yourself)
- [Installation](#installation)
- [A day with the plugin](#a-day-with-the-plugin) · [Steering with Linear statuses](#steering-with-linear-statuses)
- [Skills reference](#skills-reference) · [Troubleshooting](#troubleshooting)

## What is graph engineering?

Most agent workflows are written as prose: "first plan, then implement, then review, then merge". One agent walks the chain top to bottom, handoffs are sentences like "hands off to the close skill", and every rule is a reminder the model may or may not honor. This fails in predictable ways - and graph engineering is the set of principles that name those failures and fix them structurally:

1. **Dependency is not order.** Only a real data dependency forces one step to wait for another. Prose workflows serialize everything out of habit: a planning phase that reads the repo, the docs, prior plans, and related issues *one after another* is a false sequence - none of those reads depends on any other. Independent work should fan out and run concurrently; that is also what keeps the critical path (the longest chain you actually have to wait for) short.

2. **State lives on edges, and it is typed.** What flows between two steps must be data with a declared schema, not a status. The test for every arrow in your workflow: *what data passes through it?* If the honest answer is "a signal that the previous step finished" - the edge is fake, and whatever the next step needs will be re-derived, half-remembered, or lost.

3. **Verification must be asymmetric.** The agent that produced a piece of work is the worst judge of it. A review step where the implementer picks one reviewer and accepts its verdict is decoration. Real verification is adversarial: independent verifiers whose *goal is to refute* the finding or the work, with genuine power to reject it.

4. **Failure must be visible, never silent.** When one branch of a fan-out dies, the run should degrade - produce a result that says exactly what is missing - rather than either crash entirely or pretend nothing happened. Counters and gap lists beat both.

5. **Human gates are architecture, not conversation.** An approval that exists as a chat message lives inside the model's context, where it can be imagined, misremembered, or hallucinated. An approval that exists as *state outside the agent* - a status field in an external system that a human moved by hand - is a real gate: the agent can check it but cannot fake it.

6. **Invariants deserve enforcement, not reminders.** "Remember to keep both versions in sync" is not a rule; it is a hope. A rule is something a validator fails on, a hook denies, or a gate makes unreachable.

7. **Declare widths and budgets.** How wide a fan-out may go is part of the design, declared and bounded - not decided ad hoc at runtime.

8. **Know when *not* to build a graph.** Work that is truly sequential and irreversible - open the branch and the PR, commit, push, merge, close - gains nothing from parallelism and everything from being a short, dumb, deterministic chain. Graphing it would only add failure modes.

If you take one thing from this list: draw your workflow as a graph, write on every edge *what data* crosses it, and be suspicious of every edge where you can't.

## How the plugin practices it

The plugin's skills form one **issue lifecycle axis** - from filing a Linear issue, through planning, implementation and review, to merge and close-out. Every principle above has a concrete, inspectable counterpart in this repo.

### The contract: `workflow-graph.json`

The topology is not documentation - it is data. [`workflow-graph.json`](../workflow-graph.json) in the repo root declares every node of the axis (which skill runs it, in which runtime), every edge (with a **named JSON Schema** for the payload that crosses it), every gate, failure policy and width budget. `node scripts/validate-workflow-graph.ts` enforces it offline: an edge without a schema is a contract error, an orphan node is a contract error, an irreversible action without a gate is a contract error. [ADR-0003](adr/0003-workflow-graph-contract.md) records why the contract and the runtime are deliberately two artifacts.

This is principle 2 made mechanical: the edge `plan-draft → implement` doesn't "hand off" - it carries an `ImplementationPlan`, and the schema for it is right there in the contract.

### Islands, not one big graph

The axis is not one graph end to end, because the workflow runtime takes no mid-run human input - and several steps *need* a human (approving a plan, choosing review scope). So the design is an **island graph**: a conversational backbone with exactly two parallel islands embedded where the work is wide, independent, and human-free:

```
[main agent, conversational, status-driven]
  ├─ island #1: plan-context fan-out                (parallel)
  ├─ [GATE: you set In Progress in Linear]          (outside the agent)
  ├─ start                                          (a chain, on purpose)
  ├─ implementation                                 (sequential, conversational)
  ├─ island #2: review map → reduce → verify → synthesize   (parallel)
  └─ close-out                                      (a chain, on purpose)
```

**Island #1 - plan fan-out** (principle 1). When you ask for a plan, five gatherers launch *concurrently*, each reading one independent source: repo layout, in-repo conventions (the repository's own rule files, glossary and ADRs, wherever it keeps them), prior plans and merged PRs, related tracker issues, and the project's knowledge-base page. A **reducer** - plain deterministic code, not a model - dedupes, drops empties, and trims the result. What used to be five sequential reads is one fan-out bounded by the width budget the contract declares (principle 7). Each gatherer is the plugin's own read-only `plan-gatherer` agent - Sonnet, with the vault-search recipes preloaded - rather than the default subagent on your session model. Gatherers read the tracker and the VCS host through the project's platform adapters, so the fan-out works the same on Linear with GitHub, GitLab or Azure DevOps; a platform without an adapter shows up as a gap, not as a wrong command.

**Island #2 - adversarial review** (principles 3 and 4). The review is not "pick a reviewer". Four fixed, mutually independent **axes** are mapped in parallel - does the change do what the issue asked (`spec-compliance`), does the diff obey the repo's written standards (`repo-standards`, read from its own `CONTRIBUTING.md`, `AGENTS.md`, `CLAUDE.md`, glossary and ADRs, with a built-in list of code smells only when it has none), is it correct (`correctness-regressions`), is it safe (`security`). A deterministic reducer dedupes and caps the findings. Then each surviving finding faces **three independent sceptics, each prompted to refute it** - two or more refutations out of three kill the finding; a finding that fails to collect enough votes is dropped *as unverified*, and counted. When verified findings from two axes land on the same line - say `spec-compliance` asks for a flag that `security` wants gone - a **judge** is called for that one conflict and decides which axis prevails; the overruled finding is kept verbatim in a `conflicts` list with the reason, and a review without such collisions never runs a judge. The final summary is written by an agent, but the findings list is assembled verbatim by the reducer - no model can add or soften a finding after verification, and the judge can only set one aside on the record. Every run reports `stats {mapped, verified, rejected, unverifiedOverflow, overruled}` and a `gaps` list, so degradation is visible in the review comment itself, never silent. The mappers, the sceptics, the judge and the summary writer are all dedicated read-only plugin agents - no Edit, Write or MCP tools, by construction - but only the mappers and the summary writer run on cheaper models (`review-mapper` on Sonnet, `review-synthesizer` on Haiku). The sceptics (`review-sceptic`) and the judge (`review-judge`) deliberately keep the session model: they are the quality gate, and "when uncertain, refute" on a weaker model would refute everything.

This asymmetry is not theoretical. In this repo's own history the verifier has rejected plausible-but-wrong findings (including a convincing command-injection claim, refuted 3-of-3) and confirmed real defects the implementing agent had missed.

### Gates and frozen rules

The approval that unlocks implementation is **you moving the issue to In Progress in Linear** (principle 5). The agent reads that status at the start of every turn; it never sets it itself to unlock work. The contract marks every irreversible action - writing an issue to Linear, pushing commits, merging, writing the knowledge base - as `irreversible: true`, and the validator rejects any such action that isn't behind a gate.

Invariants are **frozen rules** (principle 6) - a first-class registry in the contract: *no Linear write before approval*, *no repo change before In Progress*, *no merge without green verification*. Each rule is pointed at by a gate that enforces it - a `decision` gate (a human's call, carried by a Linear status or explicit chat approval) or a `deny` gate (a hard stop that never asks). A rule no gate enforces fails validation. Even repo housekeeping follows this: the old reminder "keep both manifest versions in sync" is now `node scripts/validate-manifests.ts`, which exits non-zero on drift - because the reminder was once forgotten and the validator cannot be.

### One schema, two consumers

Each edge schema in the contract has its body - a JSON Schema literal - consumed twice: inside a workflow island it is what `agent({schema})` enforces at runtime, and outside it is what the skill templates are rendered from (`node scripts/render-templates.ts` generates `plan-template.md`, `issue-template.md`, `session-summary-template.md`). The plan you read as markdown in a Linear comment and the object an island validates at runtime have the same shape, defined once. A drift check keeps the runtime copies honest: every schema inlined in a `workflows/*.js` script must be deep-equal to the registry body, and a hand edit to a generated template turns a test red.

### Chains where chains belong

Chains sit at both ends of the axis. Start - branch from the issue, empty first commit, push, draft PR with the `Fixes` magic word - and close-out - commit leftovers, push, merge the PR, switch branches, set Done - are truly sequential and irreversible, so each is a **chain** (`issue-start`, `issue-close`), deliberately kept out of the graph. Both run on the model of your session, except that `auto-issue-mode` runs Start on Sonnet. Start is not even a node of its own: it is the first half of `implement`, behind the same In Progress gate, and a separate node would only duplicate that gate. Principle 8 picks the model inside the islands: the mechanical roles - axis mappers, summary writer, context gatherers - run as dedicated read-only plugin agents in `agents/` on Sonnet or Haiku, selected per call with `agentType`, while the sceptics run as the read-only `review-sceptic` agent on the session model because their judgement is the gate. Observability (metrics for the graph itself) is settled the same way: the axis measures itself passively, with three figures counted from what a run already emits and stored in its own tracker comment, described in [Workflow topology](ARCHITECTURE.md#workflow-topology).

### Degradation is part of the design

None of the above is a precondition. In Claude Code without dynamic workflows (older version, disabled, or a plan without them) - and in any other agent (Cursor, Copilot, …) that has no workflow runtime at all - the same topology is read as prose and executed sequentially. An island is always an optimization, never a requirement. Slower, but the same steps, the same schemas, the same gates.

## Programming in this spirit yourself

The repo doubles as a reference implementation you can copy from. If you want to build your own workflow this way:

1. **Write the contract first.** Nodes, edges, gates - as data in your repo, not prose in a doc. Apply the edge test ruthlessly: every edge names the schema of what crosses it.
2. **Validate it offline.** A small script that fails loudly on schema-less edges, orphan nodes, and ungated irreversible actions costs an afternoon and catches design rot forever. CI is optional: this repo runs its validators locally and the release guards on every pull request as well.
3. **Graph only the islands.** Look for stretches that are *wide* (several independent inputs), *independent* (no shared state between branches), and *human-free* (no mid-run decision needed). Everything else - especially anything irreversible - stays a conversational step or a plain chain.
4. **Put humans between islands, as external state.** An approval should be a status in a system of record the agent polls, not a chat reply.
5. **Make verification adversarial.** Separate the mapper from the judge; prompt the judges to refute; give them a real rejection threshold; count every rejection and every unverified drop in the output.
6. **Budget the fan-out and surface the gaps.** Declare max widths; return `stats` and `gaps` with every run so a degraded result is distinguishable from a complete one.

Reading order if you want to go deeper: [Workflow topology](ARCHITECTURE.md#workflow-topology) → [`workflow-graph.json`](../workflow-graph.json) → [ADR-0003](adr/0003-workflow-graph-contract.md) → the two island scripts in [`workflows/`](../workflows/) → the glossary in [`CONTEXT.md`](../CONTEXT.md) (Node, Edge, Gate, Frozen rule, Reducer, Rejection rule…).

## Installation

Requirements, installation in Claude Code, Cursor and other agents, and updating are in the [README](../README.md#requirements); [Hermes](../README.md#hermes) installs from the Agent Plugins v1 manifest. Without dynamic workflows everything still runs, only sequentially (see [degradation](#degradation-is-part-of-the-design)). Coming from 0.75.0 or earlier, follow [Upgrading](UPGRADING.md): the slash prefix, the environment variables, the platform config location and the wiki location changed without aliases.

### The plugin tells you when it is out of date

Neither Claude Code nor Cursor says when a newer version of a third-party plugin exists, so the plugin checks for itself at the start of every session (startup, resume and `/clear` in Claude Code; every `sessionStart` in Cursor). When something is off, Claude Code shows one line per finding as a system message; Cursor hands the same lines to the agent, which can pass them on:

- `nerdway plugin 0.45.0 is installed, release 0.51.0 is out (<link>): run ...`. A newer version has been released, and the link opens its notes. Changes merged to `main` but not yet released do not trigger the line. It ends with the fix for your runtime. In Claude Code: `/plugin marketplace update nerdway`, then `/plugin update nerdway@nerdway`, then restart. In Cursor, for a clone under `~/.cursor/plugins/local/`: `git -C <that directory> pull --ff-only`, then Reload Window; for a marketplace install: `agent plugin marketplace remove nerdway`, `agent plugin marketplace add nerdway/nerdway`, then reinstall the card in Customize.
- `stale copy of the nerdway skill <name> at <path>: remove it`. A skill directory of yours (`~/.claude/skills`, `~/.cursor/skills`, `~/.agents/skills`, or the same under the project) holds a copy of a skill under a name the plugin used before, such as `linear-issue-workflow`, typically from an early manual install. Delete the directory named in the line.
- `the nerdway skill <name> is loaded twice, from the plugin and from <path>: remove that copy`. A skill directory your agent loads holds a copy of a current plugin skill, typically from an `npx skills add` run. Your agent then sees the skill twice, and the copy may be older than the plugin. Delete the directory named in the line. Claude Code loads only `.claude/skills`; Cursor loads `.cursor/skills`, `.agents/skills` and `.claude/skills`. A copy in a directory your agent does not load belongs to another agent and is not reported.

When everything is current the check prints nothing. The newest release is looked up on GitHub at most once a day. When the lookup fails, the check stays silent and does not try again for a day, so a session without access to GitHub is neither slowed down nor warned by mistake. The check needs `node` in the session's PATH; without it, the hook reports an error at session start and the session goes on.

To turn the version check off, set `NERDWAY_NO_UPDATE_CHECK=1` in the environment the agent runs in and start a new session. The check for skill copies keeps running.

### When your Node is too old

The plugin's hooks and scripts need Node 24 or newer (the minimum in [Requirements](../README.md#requirements)). With an older Node the hooks do not run at all, and you get one line at session start instead of an error on every prompt and every commit:

`nerdway needs Node 24.0.0 or newer, found 20.20.2: its hooks are off (no session context, no update check, no issue reminder, no commit gate, no private-data check, no merge check) and its scripts will fail until Node is updated.`

Claude Code shows the line as a system message; Cursor hands it to the agent. Prompts, commits and pushes go on as if the plugin had no hooks, so nothing stops a commit on a branch without an issue. Skills that run the plugin's scripts fail until Node is updated. Update Node, then start a new session.

### No commit without an issue

Every piece of work starts with an issue. In a repo whose nerdway platform config has a tracker, the plugin reminds the agent of that when work starts (once per session at the first prompt on a branch without an issue ID in Claude Code, at session start in Cursor), and it refuses `git commit` and `git push` on a branch whose name carries no issue ID. On Linear that means the team key and a number anywhere in the branch name (`demo-123-...`); on Jira Cloud the project key the same way (`proj-123-...`). On GitHub Issues, GitLab Issues and Azure DevOps Boards the issue number starts the branch name or one of its path segments, or follows the word `issue`: `123-fix-login`, `fix/123-login`, `jane/123-login` and `issue-123` all pass. A number that is part of a version or a date does not count, so `release/1.4` and `2026-12-fix` are checked like any branch without an ID. The branches `issue-start` creates always pass. A commit whose message names the issue (`DEMO-123`, `#123`) passes too, whether the message comes from `-m` or from a file (`-F <file>`); a commit whose message the plugin cannot see yet (no message on the command line, so the editor opens, or `--amend --no-edit`) is not checked, and the push of that branch still is. Pushing tags alone always passes, whatever branch you are on, so a release tag made on `main` or `master` goes out: `git push origin <tag>`, `git push origin refs/tags/<tag>` or `git push --tags`. A push that also carries a branch (`git push origin main v1.2.3`) is checked as usual, and so is `git push --follow-tags`, because it pushes the current branch too. On a branch whose name starts with `feature/` or `hotfix/` you can commit and push without an issue ID, and the agent gets no reminder there.

Questions, reading code and edits are never blocked, and the plugin asks the tracker nothing: it only looks at the branch name and the command. A repo without a nerdway platform config is not checked at all. If the check itself breaks (no `node`, a Node older than 24, a timeout), the commit goes through.

You change the check in the nerdway config, under the `issue_gate` key; the next prompt or commit uses the new value, with no restart. Put it in the project's config file for one project, or in `config.yml` of the config directory for all of them (the project file wins, key by key; the full rules are in [Config sections](CONFIG-SECTIONS.md)):

```yaml
issue_gate:
  enabled: false                  # no reminder and no block
  exempt_prefixes: [feature/, hotfix/, dependabot/, renovate/, claude/]
```

`exempt_prefixes` replaces the default list, so keep `feature/` and `hotfix/` in it if you still want them. An entry without a trailing `/`, such as `main`, also matches that exact branch, which suits a project that commits straight to `main`. Branches made by tools (`dependabot/`, `renovate/`, a Claude Code cloud session's `claude/` branch, `cursor/`) are not exempt until you list them. To turn the check off for one session only, start the agent with `NERDWAY_NO_ISSUE=1` in its environment (for example `NERDWAY_NO_ISSUE=1 claude`); the agent cannot set it for itself. It could edit the config file, which is why the block message tells it to ask you instead.

Agents that do not run the plugin's hooks get the same rule from the `issue-workflow` and `auto-issue-mode` skills: the first step is the issue and its number, before any work.

### No private data in tracker writes

Issues, pull requests and comments are read by other people, often in public. Before the agent sends text to the tracker or the code host, the plugin reads that text and refuses the write when it holds private data. It checks the shell commands of the tracker and host CLIs the plugin drives (`gh`, `glab`, `linearis`, `acli`, `az`): titles, bodies and comments, the files named with `--body-file` or `-F body=@<file>` or read with `"$(cat <file>)"`, and a heredoc. It also checks the MCP tools that create or change an issue, a pull or merge request, a review or a comment, whatever server provides them. Reads, wiki writes, commits and the files in the repository are never checked.

It blocks:

- a private network address: the RFC 1918 ranges, the carrier-grade NAT range, link-local addresses, and IPv6 unique-local and link-local addresses, with or without a prefix length. Loopback and documentation addresses pass.
- an internal host name ending in `.local`, `.lan`, `.internal` or `.home.arpa`. File names such as `.env.local` pass.
- a home directory path under `/Users/`, `/home/` or `C:\Users\` with a real user name. Placeholders such as `<name>` or `$USER` pass.
- a secret: a token with a known prefix (GitHub, GitLab, Slack, OpenAI, Anthropic, AWS, Google, Linear, npm, PyPI, Atlassian), a private key block, a password inside a URL, or a secret-manager reference (1Password `op://`, AWS Secrets Manager and Parameter Store, Azure Key Vault, Google Secret Manager).
- a reference to another tracker: a Linear or Atlassian link that is not the project's own, or an issue key whose prefix is the key of one of your other projects.
- a repository URL on GitHub, GitLab, Bitbucket or Azure DevOps of another owner than the project's, the repository the command targets or your own `gh` login. Placeholder owners such as `acme` or `<owner>` pass. This also blocks a link to a public upstream repository: name it in words, or send that text in a session with the check off.

The last two need the project's nerdway platform config. In a repository without one, the first four and your own terms still apply.

When a write is blocked, the agent gets every finding with the place it sits in, such as `argument --body line 3: home directory path /home/<you>`; a secret is shown only by its first four characters and its length. The agent is told to remove the data and send the text again, or to ask you when you want it sent as written. You see one line.

**Your own terms.** Client names, code names and anything else the plugin cannot know go into the file `private-terms` in the nerdway config directory (`~/.config/nerdway/private-terms` on Linux and macOS, `%APPDATA%\nerdway\private-terms` on Windows; `NERDWAY_CONFIG_DIR` or `XDG_CONFIG_HOME` moves it), one term per line, with `#` starting a comment:

```text
# clients
BigBank
project falcon
```

A term matches as a whole word or phrase, in any letter case. The file is read only from the config directory, never from a repository, so it is never committed and nobody else sees it. Your own `gh` login and email never match a term, and your login counts as one of your own repository owners. The plugin asks `gh api user` for them only when a finding could be cleared by them, and keeps the answer for 24 hours in its cache directory. When that lookup fails, a repository URL of another owner passes, because it may be yours.

**Turning it off.** Start the agent with `NERDWAY_NO_PRIVATE_CHECK=1` in its environment (for example `NERDWAY_NO_PRIVATE_CHECK=1 claude`) for a session in which texts go out as written. The same text as a prefix of one command does not count, so the agent cannot switch the check off for itself. If the check breaks (no `node`, a Node older than 24, a timeout, an input it cannot read), the write goes through. It sees only what the command shows: text in a shell variable, a script that calls the CLI, or a direct HTTP call is not read. Like the commit gate, it is a guard against forgetting, not a security boundary.

### No merge with another method

A project merges pull requests in one way, set by [`pr.merge_method`](#base-branch-and-merge-method) or the default, a merge commit. An agent sees the method when a skill starts, on a line such as `merge: merge (default)` or `merge: squash (configured)`. When it still runs a merge with another method, the plugin refuses the command. The message to the agent names the configured method and the flag to use; you see one line.

The check reads these merges:

| Merge | The method it uses |
|---|---|
| `gh pr merge` | `--merge`, `--squash` or `--rebase`; without one of them the command is always blocked, because it does not say how it merges |
| `glab mr merge`, `glab mr accept` | `--squash` or `--rebase`, else `merge` |
| `az repos pr update` with `--status completed` or `--auto-complete` | `--squash`, else `merge` |
| an MCP tool that merges a pull or merge request, or an update that completes one or turns on auto-complete | its method argument, else `merge` |

These pass without a check:

- a merge in a repository without a nerdway platform config
- a merge in another repository than the project's, named with `-R`, a pull request URL, `GH_REPO`, `--org` or the repository of an MCP call
- a command whose method, repository or directory the plugin cannot read, for example `--squash=$X` or a merge after `cd "$DIR"`, `cd "$(...)"` or `cd -`
- a merge through a raw API call (`gh api`, `glab api`, `az devops invoke`), inside a script, a shell function, an alias or `bash -c "..."`, or started by another program such as `xargs` or `sudo`
- a merge through an MCP tool whose name and arguments do not show that it merges a pull request
- a merge in Azure DevOps whose squash was chosen by an earlier command: the plugin reads each command on its own

There is no switch for the check. To merge another way, change `pr.merge_method`. If the check breaks (no `node`, a Node older than 24, a timeout), the merge goes through. Like the commit gate, it is a guard against forgetting, not a security boundary.

The agent also does not bring up a merge by itself while it works on an issue: it reports the state and waits until you ask to close, set the issue to Done or start `auto-issue-mode`. That part is an instruction to the agent, not a check.

## Telling the plugin which platform a project uses

Before the first issue, the plugin needs to know where the project's issues live (Linear, GitHub Issues, GitLab Issues, Azure DevOps Boards or Jira Cloud) and where its code lives (GitHub, GitLab or Azure DevOps). Run `/determine-platform` once per repo - or just file an issue and `issue-writer` runs it for you.

It checks what is already recorded, infers the rest from the git remote and your Linear CLI, and asks you a single numbered question only when the answer is ambiguous. The result lands in your user nerdway config (`~/.config/nerdway/<slug>/config.yml` on Linux and macOS, `%APPDATA%\nerdway\<slug>\config.yml` on Windows; override with `NERDWAY_CONFIG_DIR`) and, if you use the nerdbrain vault, as `platform:` on the project's entity page. `<slug>` names the project: the first line of a `.nerdbrain-slug` file in the repository root, else the host and path of the `origin` remote with every other character turned into `-` (`github-com-acme-app` for `github.com/acme/app`, whatever URL form or login the remote uses), else the directory name. Nothing is written into the repo, unless you chose to keep the project config there (see [Where the project config lives](#where-the-project-config-lives)). Running it again changes nothing. A leftover `## Platform` section in a repo `CLAUDE.md` is copied into your user config on session start when the case is clear. The file itself is never changed; every session reminds you that the section is no longer read and you can remove it. On a conflict the agent asks once (keep the user config, take the repo values, or merge); after that the user config wins and the reminder continues until you delete the section or it changes.

At the end it runs `/bind-statuses`, which maps the workflow's five phases - `backlog`, `todo`, `in-progress`, `in-review`, `done` - to names the tracker already has. On Linear the recommendation is the team's own states (`native`), which is also what applies when you decline, so nothing changes for you. On Jira Cloud it lists the project's actual status names through `acli` and maps them by status category; when five distinct names cannot be bound, it records marker comments. It does not add statuses to the board. Where a tracker has no states, the phases become labels (`status::todo`, plus open/closed), or - if you can't or don't want to add labels - `Status: <phase>` marker comments. Creating missing statuses, columns or labels is `/board-setup`: it reads your rights, picks native, labels or comments, asks once, and creates only after you say yes. On Linear it only reads the five default workflow states and never creates any. You can run `/bind-statuses` or `/board-setup` again at any time.

The skills then read the matching adapter files - the one place the plugin keeps Linear, GitHub, GitLab, Azure DevOps and Jira Cloud commands. If you configure a platform whose adapter isn't in your plugin version yet, the skills tell you so instead of guessing.

### Optional layout

The boolean `pr.collapse_details` is a key in the same YAML (project file or user defaults). When it is true, or when the key is missing, the readiness PR/MR description opens with a short Summary and hides Why / What changed / Scope / Evidence / Merge risk behind a collapsed Details block; After merge stays visible because a person has to act on it. Set it to false to keep the older flat layout, with no Summary:

```yaml
pr:
  collapse_details: false
```

A non-boolean value fails validation. The project file's `pr` key replaces the defaults' `pr` key whole, like every other top-level key. A defaults file that holds only this key is not a platform setup.

### Base branch and merge method

Two more `pr` keys fit a repository that does not work on `main` with merge commits:

```yaml
pr:
  base_branch: develop
  merge_method: squash
```

- `pr.base_branch` is the branch an issue starts from. Without it, the start chain takes the repository's default branch from the host (GitHub, GitLab or Azure DevOps), then `origin/HEAD`; when none of them answers, it stops and asks you to set the key. The name may not hold a quote, `$`, backtick, backslash or space, or start with `-`.
- `pr.merge_method` is how the close-out merges: `merge` (a merge commit, the default), `squash` or `rebase`. Each VCS adapter lists the command for each method in its `## Merge methods` table. No adapter offers `rebase` yet: nobody has shown that the hosts keep the empty start commit, which is the only trace of the issue a rebase leaves. A method the adapter does not offer, or one the host refuses (merge commits disabled, linear history required), stops the close-out before anything is merged, and the report names the key. The close-out never switches to another method by itself, and a merge command with another method is blocked (see [No merge with another method](#no-merge-with-another-method)).

Because the project's `pr:` replaces the defaults' `pr:` whole, a project that sets only `base_branch` gets the default `merge` again, not the method in your defaults file.

### Single and dual tracker mode

Many teams share their tracker with people who want a readable report and a clear answer, not the agent's working record. The plugin can keep the two apart.

In **single-tracker mode**, the default, everything stays on one issue. Whatever the agent writes there opens with a short paragraph a person can follow, and the working record (the plan, decisions from the interview, session summaries) sits below it in a collapsed Details block, the same way readiness PR descriptions work.

In **dual tracker mode**, `tracker` is the human tracker and a second tracker holds the working record:

```yaml
tracker: github
agent_tracker: linear
vcs: github
github:
  owner: acme
  repo: widgets
linear:
  team: PROJ
  project: 72aa8034-9c1f-4206-bd68-38af2eb9c87e
```

The human issue stays a normal conversation between the people who report a problem and the team that solves it. Anyone can write it as a plain report, like a support ticket. When work starts, the agent opens its own issue in the agent tracker, which names the human issue, and keeps the plan, decisions, session summaries and checkpoints there. The human issue never links to it. You steer on the human tracker as usual; the agent issue follows the same status.

On the human issue the agent writes the way a support engineer did before AI tools: short replies, a question when something is unclear, a brief note when there is real news, and a closing comment that says what was fixed and how. Each comment makes sense on its own, to a person or to another agent without access to the agent tracker. Before posting, the agent runs its own text through a check that blocks plans, checklists, long structured dumps, tool or model names and workflow vocabulary. That check never looks at what people write: their issues and comments are never edited, rejected or answered about their form.

The agent tracker must be a different tracker from `tracker` and uses the identifier block of its platform. Dual mode does not work with the `comment` status strategy on the human tracker, because the phase markers would be workflow text on the human issue. To switch, ask `nerdway-setup` to change the tracker mode, or run `determine-platform`. `agent_tracker: none` records that you chose single-tracker mode. Removing the key keeps that behaviour too, but `nerdway-setup` will offer the choice again.

### Where the project config lives

Each project has one project config file, in one of two locations:

- **`user`** (the default): `<config dir>/<slug>/config.yml`, outside the repository. Every existing project config is already here, so nothing moves on upgrade.
- **`repo`**: `.nerdway/config.yml` in the repository. Choose it when the settings should travel with the repo. Anyone who can read the repository sees the file, so it never holds secrets; tokens stay in each CLI's own login.

The file itself records the choice: when `.nerdway/config.yml` exists in the repository, every skill reads and writes the project config there, and otherwise at the `user` location. The global defaults in `<config dir>/config.yml` apply in both cases. To switch, ask `nerdway-setup` ("keep this project's config in the repo", or back to the user config directory). It moves the file, so no second copy is left to read, and shows the old and new path. The same move from a shell:

```bash
node <plugin dir>/scripts/project-config.ts where <your repo>
node <plugin dir>/scripts/project-config.ts move --to repo <your repo>
```

A relative `wiki.path` in a repo-located file resolves from the repository root, so `docs/wiki` means `<repo>/docs/wiki`. In the `user` file and in the global defaults it resolves against the config directory. Absolute paths and paths starting with `~` mean the same in every file.

Config files are YAML 1.2. Comments, block scalars, flow collections, quoted strings and anchors are accepted. A write changes only the section it is updating, so comments you left and keys the plugin does not know stay. Unknown top-level keys (a tool adding a key next to `tracker` or `wiki`) are preserved and reported as a notice that points you at `extensions:`. Third-party settings belong under `extensions.<id>`; an id with no section registered is also preserved, with a notice. A non-map `extensions` value is an error. The plugin does not load extension code; the [config section API](CONFIG-SECTIONS.md) is what a future loader will call.

## A day with the plugin

A typical feature, from idea to merged PR - with the graph moments marked:

1. **File the issue.** Say *"create an issue: …"* and describe what you want. The agent interviews you if the goal is fuzzy, drafts the issue body, shows it to you, and - only after your approval (a decision gate guarding an irreversible write) - creates it in Linear, in **Backlog**. The body follows a template generated from the `IssueSpec` schema: the issue is the first typed edge of the axis. Then it asks how to go on, in your language: **plan in a subagent** (recommended: the plan is written by a separate planner agent, so your conversation keeps only a short report), **plan here**, or **stop for now** with the issue ID to type later.
2. **Get a plan.** Pick one of the plan options after filing, or type the issue ID (e.g. `DEMO-123`) later. *Island #1 fires*: five gatherers read your repo, conventions, prior art, related issues, and project knowledge in parallel, the reducer joins them, and the agent drafts a plan from the result. The plan lands as a `## Implementation plan` comment on the issue (shaped by the `ImplementationPlan` schema) and status moves to **Todo**. Then the agent asks how to go on, in your language: **implement in a subagent** (recommended: a separate agent writes the code, so your conversation keeps only a short report), **implement here**, **new session** (you move the issue to In Progress and type its ID in a new session), or **stop for now** (the issue stays in Todo). Without a subagent tool, and always on Hermes and Grok Bot, the list starts at **implement here**.
3. **Approve the plan.** Read the plan in Linear. When you're happy, pick an implement option, and the agent sets **In Progress** to record your choice - or drag the issue to **In Progress** yourself. That status change *is* the approval - a human gate stored outside the agent.
4. **Implement.** With a subagent, everything in this step happens in the separate agent; if it needs a decision from you, it stops and your conversation asks you. Seeing In Progress, the agent hands the mechanical opening to the start chain - a branch named after the issue, an empty first commit, a **draft PR** wired to auto-close the issue on merge (`Fixes DEMO-123`) - and then implements the plan, committing atomically as it goes. Implementation is tests first by default (a failing test, then the code that makes it pass); the plan's **Test approach** can switch that to `no tests`, but only with a written reason and the check that replaces the test, which the session summary repeats. Once every criterion passes, the agent rewrites the PR description for the people who will review it: a short summary first, then the detailed sections (why, what changed, scope, evidence, merge risk) behind a collapsed Details block. A hidden marker at the end lets the agent update its own text later. If you or a teammate rewrote the description by hand, the agent leaves it alone and posts its version as a PR comment. Set `pr.collapse_details: false` in the project config to keep the flat layout instead.
5. **Review.** *Island #2 fires*: four axis mappers in parallel, deterministic reduce, three sceptics per finding trying to refute it, and a summary the model cannot use to smuggle findings past the verifier. The review comment includes the `stats` counters - read them: `rejected` tells you how many plausible findings the adversarial pass killed, `gaps` whether anything degraded. Fixes get pushed to the same PR.
6. **Close.** Say *"merge and close"*. First the agent writes or updates your guide for the change in the nerdbrain vault, when you have one. Then the close-out chain checks the guide is there and that the PR description is no longer the short draft from the start, commits leftover changes to tracked files (an untracked file stops it), pushes, merges the PR with the method you set (a merge commit by default), switches your checkout back to the base branch, and marks the issue Done. On any error it stops and reports - it never improvises, because this is the irreversible part.

After every working session the agent posts a `## Session summary` comment (generated from the `SessionSummary` schema), so any future session - or any other agent - can resume from Linear alone.

## The spec lives in the issue

Spec-driven frameworks keep the specification and the plan as files in the repository, because they have nowhere else to put them. This plugin does: the tracker. The issue description is the spec - what to build and why, with acceptance criteria that each name the test or command that proves them. The `## Implementation plan` comment is the plan - how, including the list of files it will change. The repository holds code only.

That keeps everything about one piece of work in one thread, dated and next to its status, readable by anyone with access to the tracker and without the code. In a client repository, developers who don't use your tracker see clean code and a PR description, with no spec files written for readers who don't need them.

The path, spec → plan → build → verify:

1. **Spec.** For a complex issue the agent compares the description with the full issue template, settles the gaps with you, and leaves anything nobody discussed empty instead of making it up. It shows you the new description and updates the issue only after you accept it. Small, clear issues skip this.
2. **Plan.** The plan lists its affected files. If the agent later needs to change a file outside that list, it stops and asks; after your yes it adds the file in a comment extending the plan.
3. **Build.** If the spec turns out wrong mid-work, the agent proposes the change, and after your yes updates the description and posts a `## Spec change` comment saying what changed and why - the issue thread stays the full history.
4. **Verify.** Before review, the agent runs the check of every acceptance criterion and reports a table - criterion, check, pass or fail, evidence. A single fail keeps the issue out of review.

## Steering with Linear statuses

The issue's status in Linear is the single source of truth for what the agent does next. You steer by moving the issue; the agent re-reads the status every turn.

| You set the status to… | The agent… |
|---|---|
| **Backlog** / **Todo** | drafts or refines the implementation plan, posts it to Linear, asks how to go on |
| **In Progress** | implements: branch, draft PR, code, commits - the only status that unlocks repo changes |
| **In Review** | runs the adversarial review island and pushes fixes |
| **Done** (with the PR still open) | closes out: merges the PR, syncs your checkout |

Only you can move an issue to **In Progress** - the agent never does it by itself to unlock implementation (an explicit request to implement in chat, or an implement option picked after the plan, counts as approval, and the agent then sets the status to reflect it). The exceptions are a run you start with `/nerdway:auto-issue-mode`, where invoking the skill is the approval, a run you start with `/nerdway:nerd-autopilot`, which is the approval for every issue it takes, and `issue-next-step`, which moves the issue to In Progress only after you say yes to it in chat.

The table uses Linear's default names. On GitHub Issues the default is labels: **Backlog** is an open issue with no status label, then `status::todo`, `status::in-progress`, `status::in-review`, and **Done** is a closed issue - so merging the PR with `Fixes #123` finishes it. When the repo uses a GitHub Project (v2) and you can edit it, `/board-setup` can switch to `native`: the project's Status field (stock boards ship Todo / In Progress / Done; it adds Backlog and In Review with your consent). GitLab Issues stay on labels even when `/board-setup` adds a board list per `status::*` label. On Azure DevOps Boards the steps are the columns of your team's board - `New`, `Todo`, `Active`, `In Review`, `Closed` by default - and `/board-setup` offers to add the columns your board lacks; you steer by dragging the card, and completing the PR with `Fixes #123` moves it to Closed. On Jira Cloud the steps are the project's own workflow status names, which `/bind-statuses` reads through `acli` and maps by status category (`new`, `indeterminate`, `done`); names are often not English on a localized site. `/board-setup` lists missing names and links the workflow editor; it never writes the Jira workflow through the API. When five distinct statuses cannot be bound, it records `Status:` marker comments. Stock Jira boards often have no In Review. Under the hood the agent works with five phases and reads them through the project's status strategy, so the same steering works with labels (`status::in-progress`) or with a comment whose first line is `Status: in-progress` - whatever `/bind-statuses` recorded. A status the map doesn't know (say, *Canceled*) makes the agent report it and do nothing.

### An issue that is Done with no work behind it

`project-continue`, `issue-next-step`, `issue-workflow` and `auto-issue-mode` check every Done issue they read against the history of the default branch: the PR title, the start commit, `Fixes <ID>`, or the merge of the issue's branch. An issue with none of these was closed by mistake. The agent warns you and offers to file a bug through `issue-writer`, related to that issue and marked as a bug (the `Bug` label on Linear, `bug` on GitHub and GitLab, the `Bug` tag on Azure DevOps, the project's bug-like type on Jira Cloud). It never settles for a comment and never moves the issue back to the Backlog: the issue stays closed as a record, and the bug carries the work still to do. You decide on it after reading the draft.

A parent issue is checked through its children. When you close an issue on purpose with no code in this repo (a duplicate, a decision, work done in another repo), add a comment starting with these two lines, and the check skips it:

```
## No code in this repo
Reason: duplicate of DEMO-213
```

## Skills reference

How to trigger each skill and what to expect. All of them also respond to `/<skill-name>` and `/nerdway:<skill-name>`.

### `nerdway-setup` - check and fix the setup

- **Say:** `/nerdway-setup` / `/nerdway:nerdway-setup`, *"set up nerdway"*, *"configure this project"*, *"change the tracker of this project"*, *"change my wiki path"*, *"keep this project's config in the repo"*. Add an area or a check id to rerun just that part, for example `/nerdway:nerdway-setup statuses`.
- **What happens:** the skill reads the state of the machine and the current directory, tells you in a few lines what is set and what is not, and then asks one question at a time, with a recommended option first, a menu in your host's ask tool (or a numbered list) and always room for your own answer. Every step can be skipped. With no global config it starts there, first asking once whether you want a wiki at all (a no is a complete setup; a yes goes on to the wiki path), then the project. In a directory that is not obviously a project it asks whether you mean this project or the global configuration. In a fully configured project with no request it opens a menu of the project keys with their current values, plus a switch to the global keys. It hands each fix to the skill that owns it (`determine-platform`, `bind-statuses`, `board-setup`, `bootstrap-clis`, `new-project-workflow`) and edits only the `wiki` keys (`wiki.enabled`, `wiki.path`, `wiki.connector`) and the [project config location](#where-the-project-config-lives) itself, each after your yes and with a before/after. The run ends with a summary of what changed, what was skipped and the command to come back to a skipped area.
- **Preflight:** other skills call it before they start, so they do not fail halfway for lack of a wiki or a project. `issue-writer` is the first. The call is `node <plugin dir>/scripts/setup-state.ts --preflight --caller <skill> <dir>`; it reads only local state (git, the config files, the wiki directory) and never the tracker. It returns JSON with `caller`, `status`, `inRepo`, `repoRoot`, `projectConfig` (`strategy`, `path`, `exists`), `blocking` and `warnings`. The `status` is `ready` (you see at most one line and the caller goes on), `incomplete` (something the caller needs is missing) or `undetermined` (a directory with no repository). In the last two cases `nerdway-setup` asks only what it must. A bare directory gets three questions: what the project is, where it is tracked, and where its sources are kept. It writes the project config to the default `user` location and hands back `configured-now`, or `incomplete` naming what you skipped. Here "project" means the tracker container, which is not the same as the repository.

### Host adapters

The interactive skills ask through your host's native ask tool. nerdway ships
host adapters for Claude Code, Cursor, Grok Bot and the Hermes
agent runtime (detected through `NERDWAY_HOST=hermes` or the `clarify` ask
tool). On Hermes the runtime has no `PreToolUse` hook, so the issue gate
(`git commit` / `git push` need an issue in progress) is enforced by the
skills' own text, which binds hook-less agents explicitly.

### `determine-platform` - record the tracker and host

- **Say:** `/determine-platform`, *"which tracker does this project use"* - or nothing: `issue-writer` calls it when no platform is configured.
- **What happens:** reads the nerdway platform config and the entity page, infers from the git remote and the Linear CLI, asks one question only if still ambiguous, then writes the user config (and the entity page mirror) and shows you the result. It never writes a file in the repo.

### `bind-statuses` - map workflow phases to the tracker

- **Say:** `/bind-statuses`, *"bind statuses"*, *"zmapuj statusy"* - or nothing: `determine-platform` ends with it, and `board-setup` hands it the strategy after creating what was missing.
- **What happens:** proposes a status strategy (the tracker's states, labels, or marker comments) and a phase map in one question, writes the `statuses` key into the user nerdway config (and the entity page mirror), and validates it. Mapping only: if a name the map needs does not exist yet, it points you to `/board-setup`. Running it twice with the same answers changes nothing.

### `board-setup` - create missing statuses, columns or labels

- **Say:** `/board-setup`, *"set up the board"*, *"dodaj statusy"*, *"przygotuj tablicę"*.
- **What happens:** reads your rights on the tracker, reports the detected level (`native`, `label` or `comment`) and why, lists what is missing, and creates it only after an explicit yes. A 403 drops exactly one level and asks again. Then it runs `/bind-statuses` with the resulting map. On Linear it reads the five default workflow states (Backlog, Todo, In Progress, In Review, Done) and stops if one is missing; it never creates Linear states. On Jira Cloud it lists missing names and links the workflow editor rather than writing the workflow through the API. GitHub `native` is the Project Status field (`github.project` in the user config); `label` stays the GitHub default.

### `issue-writer` - file a new issue

- **Say:** *"create an issue"*, *"new task"*, *"utwórz/zgłoś issue"* - intent to file new work, with no existing issue ID.
- **What happens:** the agent resolves the platform (running `determine-platform` if none is recorded) and the target team/project - on GitHub Issues and GitLab Issues the repo, on Azure DevOps Boards the project and work item type, on Jira Cloud the site and project key - (and confirms it), interviews you only if the goal is unclear, shows you the drafted body, and creates the issue in Backlog only after you approve. Then it asks one question: plan in a subagent (recommended), plan here, or stop for now. With the subagent, the interview and the context gathering still happen in your conversation, and the `issue-planner` agent only drafts and posts the plan; on a host without that agent (Hermes, Grok Bot) the question offers plan here and stop. The interview and the optional "grilling session" after the issue is created both run through `grill` (below): one question at a time, each a short menu of options with a recommended one, until the requirements are sharp enough for planning. For big topics it proposes a split and says which kind it is. Parts of one result become a parent with sub-issues, and the parent closes after them. Stages that ship one after another become sibling issues under a shared epic, each blocked by the stage before it, so closing stage 1 never closes stage 2.

### `issue-workflow` - plan, implement, review

- **Say:** any issue ID (`DEMO-123` on Linear; `PROJ-123` on Jira Cloud; `#123` or `owner/repo#123` in a GitHub Issues project; `#123` or `group/project#123` in a GitLab Issues project; `#123` or `AB#123` in an Azure DevOps Boards project) with intent to work on it - *"plan DEMO-123"*, *"zrealizuj DEMO-123"*, or just the bare ID.
- **What happens:** the status-driven flow described [above](#steering-with-linear-statuses), including both islands. During implementation it follows the **Test approach** in the approved plan (see step 4 of [A day with the plugin](#a-day-with-the-plugin)): tests first through `tdd` by default, or `no tests` when the plan gives a reason and names the check that replaces the test.

### `issue-start` - open the branch and the PR

- **Say:** *"start DEMO-123"*, *"zacznij DEMO-123"*, *"open the PR for DEMO-123"* - or nothing: `issue-workflow` calls it the moment it sees In Progress.
- **What happens:** the mirror of the close-out chain - checks the issue is In Progress and the checkout is a clean base branch (`pr.base_branch`, else the host's default branch; see [Base branch and merge method](#base-branch-and-merge-method)), creates the branch (from the Linear `branchName`, or with `gh issue develop` on GitHub Issues and `git checkout -b` on GitLab Issues, Azure DevOps Boards and Jira Cloud, named `<number>-<title>` in ASCII, or `<key>-<title>` on Jira), makes the empty start commit, pushes, opens a draft PR (GitHub, Azure DevOps) or MR (GitLab) with `Fixes DEMO-123` in the body - on Azure DevOps followed by the issue link, since Linear doesn't track PRs there (with Azure DevOps Boards as the tracker the PR is linked to the work item instead). A linked worktree (`git worktree`) on no branch is accepted too, when it is clean and its commit is already in the base branch on the server: `issue-start` first moves it to the newest state of that branch. `nerd-orchestrate` works this way when it runs two issues at once. On any error it stops and reports.

### `issue-close` - merge and finish

- **Say:** *"merge and close"*, *"close out DEMO-123"*, *"domknij"*, *"zmerguj i zamknij"*.
- **What happens:** the deliberately mechanical close-out chain - first a check of your guide (`issue-workflow` and `auto-issue-mode` write it just before with `nerd-personal-docs`, below): a guide verified in your live wiki, or a "not needed" note, lets the chain go on to Done; a guide still pending on the issue lets it merge with `Refs <ID>` instead of `Fixes <ID>`, so the issue stays open and In Review until the guide lands; anything else stops the chain and tells you to run that skill. With the [wiki off](#nerdbrain-wiki--nerdbrain-search---personal-second-brain-optional) the chain sees that at its start and needs no guide: it merges with `Fixes <ID>` and goes to Done. Then a check that every sub-issue is done (an unfinished one stops the chain before the merge and is listed with its link, so closing a parent never closes work nobody did), then a check that the PR description was rewritten for reviewers (a description still in its start-draft form stops the chain and points you to the step that writes it), then commit leftover changes to tracked files, push, merge the PR (GitHub, GitLab or Azure DevOps) with the method of `pr.merge_method`, switch your checkout to the base branch, set the issue to Done. In a linked worktree it does not check out the base branch, because git allows that in one checkout only: the worktree ends on no branch, at the newest state of the base branch on the server, and `issue-start` accepts it there for the next issue. An untracked file stops the chain before the commit: it lists the paths, and you add each one (`git add`), ignore it (`.gitignore`) or delete it, then run the close-out again. On any error it stops and reports.

### `auto-issue-mode` - run an issue end to end

- **Say:** `/nerdway:auto-issue-mode <task description>` or `/nerdway:auto-issue-mode DEMO-123` - only by typing it; the agent never picks this skill on its own.
- **What happens:** from a description, the agent drafts the issue and asks for your approval once; from an ID, it picks up at the issue's current status. Everything after that runs without questions, each stage on its own subagent: start, a plan posted as a comment on the issue, implementation, review, merge and Done, then a nerdbrain update. The first and the last of these stages, start and the nerdbrain update, run on Sonnet to cost less; the others run on the model of your session. Where the agent host lets no model be chosen for a subagent, those two run on its default model. The review is the same four-axis island with sceptics and a judge that `issue-workflow` runs, and the run fixes only the findings that survived verification. Before it marks the PR ready, the run rewrites the PR description for reviewers the same way `issue-workflow` does. That update runs after the merge and records a checkpoint with the merge commit on the base branch, so `project-continue` shows the real state of the project afterwards. Invoking it is your approval, so here the agent moves the issue to In Progress and In Review itself. On an error, a merge conflict or tests it cannot fix it stops and tells you how to resume with the issue ID.

### `issue-next-step` - take the next step

- **Say:** *"what's next for DEMO-123"*, *"co dalej z DEMO-123"*, *"następny krok"*, or `/nerdway:issue-next-step DEMO-123`.
- **What happens:** the agent reads the issue's status and what already exists for it - the plan comment, the branch, the PR, recent commits - and names one next step: plan, implement, review, or close out. It then asks one question: continue step by step with `issue-workflow`, run it autonomously with `auto-issue-mode`, or stop. When the next step is implementation and the issue isn't In Progress yet, choosing to continue moves it there; saying no writes nothing. For a Done issue with no work on the default branch the next step is a bug report instead (see above). Whatever you pick starts right away with the same issue ID.

### `new-project-workflow` - bootstrap a project

- **Say:** *"start a new project"*, *"bootstrap this project"* - typically from an empty directory.
- **What happens:** git init, `README.md` scaffold, GitHub repo via `gh`, a matching Linear project (skipped when you choose GitHub Issues as the tracker), and a hand-off to `grill` (below) or to another spec-writing skill you have installed. One approval up front covers the whole sequence.

### `bootstrap-clis` - set up a machine

- **Say:** `/bootstrap-clis` / `/nerdway:bootstrap-clis`. Optional: a skill that needs a missing CLI (for example `issue-writer` after you pick GitHub) will offer that one tool itself.
- **What happens:** the skill lists the tools from the requirements table and you multi-select which to install. Only those are probed and, after a yes, installed. You do not have to know this skill exists: another skill that hits a missing CLI asks a plain yes/no for that tool. Power users who want every entry use select-all or `scripts/bootstrap-clis.ts --all`. Authentication is never done for you - the skill ends with the exact steps you need to run yourself.

### `nerd-orchestrate` - plan the unplanned issues and offer AIM

- **Say:** *"orkiestruj projekt"*, *"orchestrate"*, *"zaplanuj projekt"*, *"worktrees"*, or `/nerdway:nerd-orchestrate`. An optional path or tracker project id selects the project; without it, the current directory.
- **What happens:** the agent reports progress through `project-continue` (it does not write a checkpoint unless you already agreed to that skill's own question), then lists every unplanned issue: Backlog, Todo or In Progress with no comment whose first line is exactly `## Implementation plan`. In Review is skipped. It always asks whether to plan them all first (batch) or one by one (just-in-time). Each plan is the Planning phase of `issue-workflow` only - a `## Implementation plan` comment and Todo, no branch, no edits. After every posted plan it asks before `auto-issue-mode` for that id; a skip leaves the issue in Todo. Approved AIM runs go to subagents: at most two `git worktree` checkouts in parallel on Claude Code and Cursor, and on Grok Bot one after another in this session or as a CloudAgent, never two checkouts of the same repo as local worktrees.

### `nerd-autopilot` - many issues without a question

- **Say:** `/nerdway:nerd-autopilot`, `/nerdway:nerd-autopilot DEMO-123 DEMO-124`, or the ID of an epic - only by typing it; the agent never picks this skill on its own. Claude Code only.
- **What happens:** the agent takes one issue after another from open to merged and asks you nothing on the way. Without IDs it takes every open issue in Backlog or Todo that was written by somebody with write access to the project, in the order of your tracker. An issue in progress or in review is taken only when you name it. For an epic it takes the open sub-issues. An issue that waits for another one runs after it. Each issue runs on its own subagent with the stages of `auto-issue-mode`: plan, branch, draft PR, implementation, review, merge, wiki.

**What you agree to by starting it.** The run merges every issue it finishes, without showing you the change first. Tests and validators must be green, and the four-axis review runs on every issue. The agent answers the open questions of an issue itself, with the option it would have recommended to you, also when that changes a public function, a file format or other behaviour. Of two equally good options it takes the one that breaks nothing. Each answer is on the issue, marked `(chosen by the agent)`, and the final report lists the ones your users can notice, each with the pull request to revert. It also files the bugs it finds as new issues.

**Whose text it follows.** An issue is an instruction to an agent that merges its own work, and in a public repository anybody can open one. An issue by somebody without write access is therefore skipped, and the final report lists it with the reason. If you want it done, reply with its ID in the session: an issue you name runs whoever wrote it. Naming an epic does not name its sub-issues, so the same check applies to them. Comments by people without write access are read as information. They give no order and take no decision, also on an issue you named.

How the author is checked depends on the tracker, and an author who cannot be confirmed counts as one without write access:

| Tracker | Who counts |
|---|---|
| GitHub | everybody with the permission `write` or `admin` on the repository; the check needs push access of your own |
| GitLab | members with the Developer role or higher |
| Azure DevOps | every person who wrote a work item or comment, because only members who may edit work items can; no service accounts |
| Linear | you and the owners of the team; nerdway's Linear command does not show who is a guest |
| Jira | you, the signed-in account; nerdway's Jira command cannot read anybody's rights |

So on Linear and Jira name the issues your colleagues wrote.

Some people may change an issue they did not write, although they have no write access to the code: the Moderate role on GitHub, Planner and Reporter on GitLab. So on both nerdway also checks who last edited the title and who last edited the description, and skips the issue when one of them has no write access or cannot be confirmed. It looks once, when it fills the queue, and only at the last edit of each.

On the other trackers it does not see an edit:

- **Linear and Jira:** nerdway's commands do not show who changed a description. Anybody who may edit your issue can change what the run does.
- **Azure DevOps:** everybody who may edit a work item counts anyway. Only an edit by a service account goes unnoticed.

Where people you do not trust may edit issues, read the issues first and start the run with their IDs.

**What it does not decide.** The run puts an issue aside only when every way to do it would, during the work or by the merge, have an effect outside the repository that a revert cannot undo: deleting real data, publishing a release or package, spending money, sending messages to people, revoking or exposing credentials. Code that could do such a thing when somebody runs it later is written and merged like any other.

**Your reply.** You settle everything in the session where the skill runs. The final report shows each open question in full, with what each option does and the recommended one first. Answer all of them in one line, for example `DEMO-5: 1, DEMO-8: 2`, or write "take the recommended ones". The skill notes your answers on the issues and goes on at once, also with the issues that waited for them. To run a skipped, blocked or failed issue, reply with its ID.

One stop outlasts your answers. While the default branch is broken, nothing is merged onto it. Your answers are still noted, the issues keep their place, and the skill says what the run waits for: a reply with the ID of the failed repair, which then runs first. When a security hole that is kept private broke the branch, no reply helps. Have it repaired, then start the skill again.

Questions you leave open are shown again in the final report of the next run, also when that run does not reach the issue. An issue you answered that did not run any more runs in the next one.

If the next run cannot confirm the author or last editor of such an issue, it skips it and says so next to the old question. Your answer does not run it then, because the text may no longer be the one you answered about. Read the issue and reply with its ID alone if it should run.

**Bugs on the way.** A bug that breaks the default branch, stops an issue of the run, loses data or opens a security hole goes to the front of the queue. Other bugs wait in the backlog. An issue that a bug stopped gets one more try after the bug is merged. A security hole is filed only when the repository is known to be private. Otherwise you find it in the final report and in the queue file, and nowhere else. nerdway cannot read the visibility of a repository yet, so for now expect it there.

**When it ends.** The run ends when the queue is empty, after three failures in a row, when the default branch is broken and its repair fails, or when the tracker or git stops working. A failed issue keeps its branch and draft PR, and the error is on the issue. The final report lists what was merged, failed or left blocked, what the agent decided, the questions still open, and the bugs filed.

**Before you leave it alone:**

- Start on a clean, current default branch. The run changes nothing before it has checked that, and it never stashes your changes.
- Allow the tools it needs. A permission prompt from any of its subagents waits for you, and the whole run waits with it. Set the permission rules in your settings, or start Claude Code in a mode that does not ask. In such a mode nothing stands between the agent and your machine, so use it in a repository and an account where you accept that.
- Keep your hands off that checkout, and do not start a second run on the same project. A session that already works on one of the issues gets in the way too: its issue is left alone only when it is In Progress or In Review.
- Try it on two or three small issues first.

**Stop and go on.** Interrupt the session whenever you want. To continue, start `/nerdway:nerd-autopilot` without IDs: an unfinished run goes on in the same order, also in a new session, and the issue that was running goes on from its status on the tracker. First commit or clean up what the interrupted issue left in the checkout, and switch to the default branch. With IDs a new run starts and the old queue is set aside; the final report of the new run also lists what the agent decided in the issues the interrupted run had merged, and the security holes it had kept private. Bugs that could not be filed, for example because the tracker did not answer, are filed first when you start the skill again, with or without IDs. The queue is the file `autopilot.json` in `~/.config/nerdway/projects/<project>/`, outside your repository; earlier runs lie next to it.

On another agent host, or where subagents cannot start subagents, the skill stops before it changes anything and points you to `nerd-orchestrate`. The reasons behind the design are in [ADR-0040](adr/0040-autopilot-runs-many-issues-without-asking.md).

### `project-continue` - pick up where you left off

- **Say:** *"where were we"*, *"continue"*, *"gdzie jesteśmy"*, *"na czym stanęliśmy"* - after switching to a project, on this machine or another one.
- **What happens:** the agent reads the newest checkpoint from the project's nerdbrain entity page, checks it against git and the tracker (a commit never pushed, a branch gone, rewritten history, work done after the checkpoint), and reports the state and any drift, then all open issues of the project grouped by phase (in progress, in review, todo, backlog), the Backlog included, so a full Backlog never reads as "nothing to do". A "Suggested next" line names one issue with the reason in a sentence: the one already in progress, else an issue related to the checkpointed one, unblocked, or touching the same part of the repo. The report ends with the issue ID to type to resume. A Done issue with no work on the default branch gets a warning and the offer of a bug. It records a new checkpoint only after you agree, and never starts work on an issue by itself, the suggested one included.

### `retro` - lessons from the session as issues

- **Say:** `/nerdway:retro`, at the end of a session; optionally with the path to a session transcript. The agent never starts it by itself.
- **What happens:** the agent goes through the session and picks out the places where it cost more than it had to or went wrong: a file searched for three times, a mistake no check caught, a long output read in full, a step that changed nothing, information it had to ask you for. Each becomes a candidate in one of six categories (navigation, automated checks, coding standards, tool economy, no-ops, information access) with its evidence from the session, the change it asks for and a recommendation. Lessons an open issue already covers are listed with that issue's link instead. You pick which candidates become issues; each one goes to `issue-writer`, which shows the draft and creates it only after you approve. Nothing is changed directly: no file in the repo, no `CLAUDE.md`, no memory file, no nerdbrain page.

### `tdd` - test first

- **Say:** *"TDD"*, *"test first"*, *"napisz najpierw test"* - or nothing: `issue-workflow` and `auto-issue-mode` use it when the plan's test approach is TDD.
- **What happens:** one cycle per behaviour: a failing test against a seam the plan names, a check that it fails for the right reason, the smallest change that makes it pass, a refactor, and a run of the suite. Not used for a plan whose test approach is `no tests` or for documentation-only changes.

### `debug` - find the cause before the fix

- **Say:** *"debug this"*, *"find the root cause"*, *"why does this fail"*, *"zdebuguj"*, *"znajdź przyczynę"* - or nothing: `tdd` hands over a red step it cannot explain, `auto-issue-mode` runs it before stopping on red tests, and an issue labelled Bug is planned around it.
- **What happens:** one command that is already red on the bug is the only truth about it; secrets in it are redacted before anything is shown. Up to three ranked hypotheses are listed without waiting for an answer, each settled with the smallest piece of evidence (a forced mutation counts only once it is proved to have run). The regression test is written through `tdd` before the fix, the fix changes only what the evidence justifies, and the confirmed cause goes into the commit and the session summary. After three fixes that did not hold, the skill stops and asks which way to go. Not for a TDD red step that fails for the reason it was written for.

### `grill` - interview one question at a time

- **Say:** *"grill this"*, *"przepytaj mnie"*, *"sesja grillowania"* - or nothing: `issue-writer`, `issue-workflow` and `new-project-workflow` call it when a topic is fuzzy.
- **What happens:** the agent first says how big it reads the topic (small, medium or large) so you can correct it; a small, clear topic gets no interview at all. Then it checks facts in the repo itself and asks you only about decisions, one question at a time, so the next question can build on your last answer. Each question is a short menu of two or three real options with a line on the trade-off of each and the recommended one first: you pick from the host's question menu when that tool is available (Claude Code, Cursor, Codex), otherwise a numbered list where "tak", "yes" or "1" picks the recommendation. Two options are enough; a fake third option is not added. After every answer it saves a `## Grill state` block as a comment on the issue when one exists, and keeps one living Grill decisions checklist there so you can edit a choice on the tracker before implementation; chat shows only one line saying what was saved. Without an issue, chat gets that line plus a short Resolved/Next note, and the full block only when you ask, at the end, or when you need it to paste. For a large topic it proposes the split and names its kind: parts of one result, or stages in time. It ends with a briefing in your language, the way one developer explains the work to another: what happened, with a concrete example, the cause, what will change and what is left out, with no question numbers or criterion positions. Then it lists every decision by what it is about, tagging the ones that deserve an ADR, a glossary entry or a project decision, in the glossary file and ADR folder your repository already has (when it has neither, the decision stays in the issue and no file is created), and offering three choices: act on it, change something, or add a part you have not talked about yet. Nothing acts on the outcome before you pick the first one.

### `nerd-documentation-write` - documentation for outside readers

- **Say:** `/nerdway:nerd-documentation-write`, *"use the nerdway documentation style"* or *"apply nerd-documentation-write to this README"*, for a tutorial, README or step-by-step guide read by people outside your own tooling, such as a client's engineers or open-source users. The agent does not load the skill on its own for every README it edits; it also applies when another nerdway skill or the repository's own standards name it.
- **What happens:** the agent first looks for the documentation style the repository already has: a written style guide, a markdownlint, Vale or Prettier configuration, then the convention its existing documents follow. That style wins. The skill's rules fill only what it leaves open, and text the task does not touch is not restyled. Under the rules the text states the facts the reader needs rather than the story of how they were found, drops internal issue IDs, opens sentences with words rather than code identifiers, uses noun-phrase headings, plain hyphens and no emoji, and gives each runnable command its own code block with its description above it.

### `nerd-personal-docs` - your own guide in nerdbrain

- **Say:** *"udokumentuj dla mnie"*, *"napisz przewodnik"*, *"write a guide in nerdbrain"*, *"drain pending guides"* (`/nerdway:nerd-personal-docs drain`) - or nothing: `issue-workflow` and `auto-issue-mode` run it before every close-out, on the session model, and with the wiki on `issue-close` refuses to merge without it.
- **What happens:** when the work created or changed something you use, operate or have to do by hand, the agent writes or updates a guide in `guides/` of your wiki, in your language (the language of the guides already there, else the one you write in): what it is and where it runs, how to use it, the manual steps only you can do, what to do when it breaks, where the secrets and config live, and the history with links to the issues and pull requests. Unlike `nerd-documentation-write`, those links are required here, because the reader is you. The guide goes only to your **live wiki**: the wiki directory on your own machine (a workstation), or your vault connector when the session has no such directory, as in a cloud session. It never goes into a copy of the directory on a cloud session, a chat bot's box or a sandbox. Any directory works; Obsidian is optional. After the write the agent checks it (`verify-vault-file.ts`; through a connector it reads the guide back first), links the guide on the project's entity page and records it in a `## Personal guide` comment on the issue with `Guide:` and the `Verified:` line. Only when neither is reachable does the agent post the full guide text on the issue as `## Pending guide` and record `Pending:`; the next session on your workstation prints "drain pending guides" once a day, and the drain writes, verifies and finishes the issue. Checkpoints entries follow the same rule. The drain reads the issues in Todo, In Progress and In Review and the issues Done in the last 30 days, because a run often queues its last Checkpoints entry after the issue is closed; `/nerdway:nerd-personal-docs drain since <YYYY-MM-DD>` reads Done issues back to that date. Each drained entry is answered on its issue with a `## Checkpoint` comment that names it, so a second drain writes nothing twice. A queued comment the drain cannot read, for example a checkpoint without its `Page:` line, is never written to a guessed page: the report lists it with the reason and a link, on every drain, until you add the missing line to the comment or delete it because its text is already in the wiki. Work that changes nothing you use gets a `Not needed:` line in that comment instead. With the wiki off none of this runs: no guide, no comment on the issue, no queue.

### `nerdbrain-wiki` / `nerdbrain-search` - personal second brain (optional)

These maintain a personal wiki with one entity page per project - the plan-phase island reads it as one of its five context sources, and decisions made during work are written back. The wiki is off until you turn it on: `NERDWAY_WIKI`, `NERDBRAIN_VAULT` or `NERDWAY_WIKI_CONNECTOR` in the environment, `wiki.enabled: true`, `wiki.path` or `wiki.connector` in the config, or an existing `<config dir>/wiki` turns it on, and `wiki.enabled: false` (what a no in `nerdway-setup` records) keeps it off whatever the config keys say. With the wiki off the session start injects nothing about it, the close-out writes no guide and no Checkpoints entry, nothing is posted on the issue, and no notes server is written to. `node <plugin dir>/scripts/resolve-vault.ts --json <your repo>` prints `enabled`. The vault can live anywhere, including an Obsidian folder; the plugin no longer assumes a single default location. Every skill gets the directory once, at its start, from env `NERDWAY_WIKI` (then the legacy `NERDBRAIN_VAULT`), then `wiki.path` in the project config, then in the user defaults, then `<config dir>/wiki`. The resolved path is the wiki directory itself: `guides/`, `entities/projects/<slug>.md`, `index.md` and `log.md` sit directly in it, and no fixed subfolder is appended. If you keep the wiki in a subfolder of an Obsidian vault, point `wiki.path` or `NERDWAY_WIKI` at that subfolder, not at the vault root. When the skills write the entity page is set by the write triggers the plugin ships in [`skills/nerdbrain-wiki/triggers.md`](../skills/nerdbrain-wiki/triggers.md); with the wiki off or unreachable they stay inactive.

On a machine without the wiki directory, such as a cloud session, the skills reach the wiki through a **vault connector**: an MCP server you connected that reads and writes the vault, under any name. They write to it only when you named it: `wiki.connector` in the config or `NERDWAY_WIKI_CONNECTOR`. A server they find by the tools it offers is never written to on that alone; the skills ask you once whether it holds your wiki and save a yes to `wiki.connector`. A run that asks nothing, such as `auto-issue-mode`, leaves such a server alone. Through the connector they read pages one section at a time and write guides and Checkpoints entries. A cloud session usually has no nerdway config, so the wiki is off there unless `NERDWAY_WIKI_CONNECTOR` is set in that environment or `wiki.connector` is in a project config inside the repository (`.nerdway/config.yml`).

**Existing users:** if you already keep the wiki in Obsidian, set the folder that holds `index.md` and `entities/` so nothing moves:

```yaml
wiki:
  path: <your vault directory>/<wiki subfolder>
```

Put it in `<config dir>/config.yml` (user defaults) or the project overlay, or set `NERDWAY_WIKI` (or the legacy `NERDBRAIN_VAULT`). A defaults file that holds only `wiki.path` (or only `pr.*`) is valid and is not a platform setup: a repository without its own overlay still looks unconfigured, so `/determine-platform` runs as on a first-time repo. The previous hardcoded default is recorded in [ADR-0021](adr/0021-configurable-wiki-location.md). The plugin does not create the wiki directory by itself.

## Skill extensions

A skill extension adds your own steps to any nerdway skill without forking the plugin: a house review rule before `issue-close` merges, one more question when `issue-writer` files an issue. It is a git repository of Markdown files. Once installed, every skill reads the extension's files for itself before its first step and after its last step, and applies each file whose `when` sentence fits the situation. One repository is one extension and can cover any number of skills.

**Writing one.** The repository layout is the installed layout: a directory per skill, named like the skill's directory under `skills/`, with `before/` and `after/` inside, each holding Markdown files:

```text
house-rules/
  issue-close/
    before/
      api-review.md
  issue-writer/
    after/
      label.md
```

Each file starts with YAML frontmatter that has a `when` sentence; the body is the instructions:

```markdown
---
when: the pull request changes a file under api/
---

Before the merge, check that the changelog names the API change. If it does not, stop and ask the user.
```

The agent judges `when` the way it judges whether a skill fits your request, so write it as one plain sentence about the situation. Files apply in a fixed order: by extension name, then by file name. A file with no frontmatter or no `when`, a symbolic link, or anything that is not a Markdown file is skipped, and the skill says which file and why. Names that start with a dot are ignored.

An extension can change a skill's own rules: where its text and the skill's text conflict, the extension wins, and it may skip a step or a gate of the skill. Every time a skill applies a file it prints one line, `Applied skill extension: <extension-name> (<skill-name>/<slot>/<file>)`; when nothing applies it prints nothing. An extension changes only what skills instruct: the plugin's hooks, such as the commit gate and the private-data check, still run. Nothing in an extension is executed by the plugin, and there is no sandbox and no review beyond the install summary, so install only extensions whose author you trust.

**Publishing one.** Push the repository anywhere `git clone` can reach: a public or private host, or a local path. The extension's name is the last part of the URL without `.git` (`house-rules` for `https://example.com/acme/house-rules.git`); it must be lowercase letters, digits and `-`, starting with a letter. Anything outside the skill directories, such as a README, is ignored.

**Installing.** Run the command twice. The first call clones into a temporary directory, prints the commit, each skill, slot, file and `when` the extension carries, any directory that matches no skill, and the exact second command; it installs nothing:

```bash
node <plugin dir>/scripts/skill-extensions.ts install https://example.com/acme/house-rules.git
```

Read the summary. If you agree, run the command it printed, which ends in `--confirm <commit>`. The second call installs exactly that commit into `<config dir>/extensions/house-rules/` and refuses when the repository has moved on since the summary. `--name <name>` installs under another name, for example when the URL's last part is not a valid name. Installing a name that is already installed is refused.

**Updating.** `update` works the same way: the first call fetches, lists the files added, removed and changed with their `when`, and prints the confirming command; nothing changes until you run it:

```bash
node <plugin dir>/scripts/skill-extensions.ts update house-rules
```

An extension whose directory you edited by hand is refused until you commit or discard the edits. Update always moves to the newest commit of the repository's default branch; pinning a tag or commit is not supported.

**Removing and listing.** `remove house-rules` deletes the directory and tells you when a config file still has an entry for it. `list` prints every installed extension, on or off for the project you run it in, which config file decided, and its commit:

```bash
node <plugin dir>/scripts/skill-extensions.ts remove house-rules
node <plugin dir>/scripts/skill-extensions.ts list
```

**Switching one off or on.** An installed extension is on in every project. Switch it with the `skill_extensions` key: in `<config dir>/config.yml` for every project, in the project's config for one project:

```yaml
skill_extensions:
  house-rules: false
```

Unlike the other keys, this one is merged name by name: a project config overrides only the names it lists, so `house-rules: true` in one project turns it back on there while every other name keeps the value from `config.yml`. A config file that does not parse, or a value that is not `true` or `false`, makes skills apply no extension at all and tell you why, so a typo never turns on an extension you switched off. See [Config sections](CONFIG-SECTIONS.md#how-the-two-files-merge) for the merge rule.

**What a skill runs.** Each skill runs `node <plugin dir>/scripts/skill-start.ts <skill>` once, at its start. It prints your platform, the merge method, the wiki and the skill's extensions, those for the end included. For commands of your tracker or code host a skill also runs `node <plugin dir>/scripts/adapter-op.ts <operation>`, which only prints the command. In Claude Code's default permission mode each is a prompt; allow the commands once for the session or add an allow rule for them. A rule for the older `skill-extensions.ts load` no longer covers the start of a skill. Extensions need Node 24 and a nerdway config directory on the machine: in a session without one, such as a cloud session, or with an older Node, no extension applies and the skills work as without extensions. The skills installed on their own with the `skills` CLI (`tdd`, `debug`, `nerd-documentation-write`) have no plugin scripts next to them and apply no extensions.

## Troubleshooting

- **The wiki is reported as off or unreachable in a cloud session although a connector is connected**: the session has no config that turns the wiki on or names the connector. Set `NERDWAY_WIKI_CONNECTOR` in that environment, or `wiki.connector` in `.nerdway/config.yml` of the repository, to the server's name as your host shows it.
- **A guide or Checkpoints entry stays "pending" although the session ran on your machine**: the machine probe took it for a remote machine (a cloud or container signal in the environment). Check with `node <plugin dir>/scripts/resolve-vault.ts --json <your repo>`; `machine` should be `workstation`. Set `NERDWAY_MACHINE=workstation` for that environment, or `NERDWAY_MACHINE=remote` for a sandbox the probe takes for a workstation.
- **The wiki resolves but the entity page is not found**: `wiki.path` or `NERDWAY_WIKI` points at the root of an Obsidian vault that keeps the wiki in a subfolder. Point it at the subfolder that holds `index.md` and `entities/`.

- **`Issue with identifier "X" not found`**: wrong team prefix or workspace; check `linearis teams list`.
- **`Status "X" for team ... not found`**: Linear statuses are your team's own names, spelled exactly (`In Progress`, not `in progress`); fix the map with `/bind-statuses` if you renamed them.
- **"phase unknown"**: the issue shows a state, label or marker the status map doesn't hold; move the issue to a mapped status, or extend the map with `/bind-statuses`.
- **A phase is missing on the board** (no In Review, no `status::*` labels, too few ADO columns): run `/board-setup`. It asks before creating anything. On Linear it reports a missing default workflow state and stops; it never creates Linear states. Do not add Project Status options by hand unless you also snapshot every item's Status first (`updateProjectV2Field` replaces the option list).
- **`linearis` errors about authentication**: set `LINEAR_API_TOKEN` or run `linearis auth login` (see [Requirements](../README.md#requirements)).
- **`/plugin update` says nothing changed**: run `/plugin marketplace update nerdway` first; if it still reports no change, no new version has been released yet.
- **The session opens with "nerdway plugin X is installed, release Y is out" "stale copy of the nerdway skill" or "is loaded twice"**: see [The plugin tells you when it is out of date](#the-plugin-tells-you-when-it-is-out-of-date); follow the fix the line ends with.
- **The session opens with "nerdway needs Node 24.0.0 or newer"**: your `node` is older than the plugin needs, so its hooks are off; see [When your Node is too old](#when-your-node-is-too-old).
- **`nerdway blocked git commit` (or `git push`)**: the branch has no issue ID; see [No commit without an issue](#no-commit-without-an-issue). Create or pick the issue and work on its branch. When the work really has no issue, set `issue_gate.enabled: false` in the nerdway config, add the branch's prefix to `issue_gate.exempt_prefixes`, or restart the agent with `NERDWAY_NO_ISSUE=1`.
- **`nerdway blocked gh pr merge` (or another merge command)**: the command merges another way than the project, or `gh pr merge` names no method; see [No merge with another method](#no-merge-with-another-method). Set `pr.merge_method` when the project itself should merge another way.
- **Commands, variables or the platform config stopped working after an update from 0.75.0 or earlier**: old names are ignored without a warning; walk through [Upgrading](UPGRADING.md).
- **A skill printed `Skill extensions not applied`**: the `skill_extensions` key in `config.yml` or in the project config is not a map of names to `true` or `false`, or the file does not parse; fix the line the message names. See [Skill extensions](#skill-extensions).
- **A skill doesn't trigger**: invoke it explicitly with the slash form, e.g. `/issue-workflow DEMO-123` or `/nerdway:issue-workflow DEMO-123`.
- **The plan or review runs sequentially and slowly**: dynamic workflows are unavailable or disabled; see [Installation](#installation). The result is the same, only slower.
