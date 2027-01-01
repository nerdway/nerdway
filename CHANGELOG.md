# Changelog

What changed in each version of the nerdway plugin, newest first. A GitHub release carries the entries of every version since the previous release. Steps for moving an older install forward are in [Upgrading](docs/UPGRADING.md). Versions before 0.86.0 have no entry here; their changes are in the [commit history](https://github.com/nerdway/nerdway/commits/main).

## 0.111.4

The diff gate that `issue-workflow` and `auto-issue-mode` run before a review no longer warns that a check with a pipe was not run when the results table shows it as passed. Inside a Markdown table a pipe has to be written as `\|`, and the gate now finds the command in that spelling too. You no longer have to repeat the command below the table. A check marked as `pending`, `not run` or `skipped` is still reported.

[#151](https://github.com/nerdway/nerdway/issues/151)

## 0.111.3

On Claude Code and Cursor, `/nerdway:nerd-orchestrate` now really runs two approved issues at once. Until now git refused to create the second copy of the repository, and the issues ran one after another.

- Each issue gets its own worktree next to the project directory, never inside it, at the newest state of the base branch on the server. If a worktree cannot be created, you see the git error in one line, and the remaining issues run one at a time.
- A worktree is removed when its run ends. One that still holds uncommitted work is kept, and its path is reported.
- `issue-start` and `issue-close` now work in a linked worktree. If you use worktrees yourself, a close-out there ends on no branch, at the newest state of the base branch, and `issue-start` accepts that for the next issue. Nothing changes in an ordinary checkout.
- `auto-issue-mode` reports the merge commit of its own issue, also when another issue was merged right after it.

`issue-start` in a linked worktree and every `issue-close` need git 2.31 (March 2021) or newer.

[#144](https://github.com/nerdway/nerdway/issues/144)

## 0.111.2

You can now change `wiki.enabled`, `wiki.path` and `wiki.connector` when your config file names a tracker or a VCS host. Until now `project-config.ts set`, which `/nerdway:nerdway-setup` uses, refused every such file and printed an empty list of allowed trackers, so the wiki could not be turned off for one project. A config with a tracker that does not exist is still refused, and the message now lists the allowed ones. When the `wiki` section itself holds an invalid value, such as `enabled: "yes"` in quotes, `set` now refuses the file and names the invalid key instead of deleting the other wiki settings.

[#149](https://github.com/nerdway/nerdway/issues/149)

## 0.111.1

A security hole that `/nerdway:nerd-autopilot` keeps private no longer gets lost when the run is interrupted and you start a new one with issue IDs. The final report of the new run lists it with its evidence. It is still never filed as an issue, also when the new run finds that the repository is private. If you replaced an interrupted run with an earlier version, look for `kept private` in the `autopilot-<time>.json` files in `~/.config/nerdway/projects/<project>/`: a hole found there may never have been reported to you.

[#148](https://github.com/nerdway/nerdway/issues/148)

## 0.111.0

A new skill, `/nerdway:nerd-autopilot`, takes many issues from open to merged on Claude Code without asking you anything. Give it issue IDs or an epic, or start it without arguments for the open issues in Backlog or Todo. Starting it is your approval for the whole run, merges included.

- Each issue runs on its own subagent with the stages of `auto-issue-mode`, one issue at a time. The main conversation holds only the queue and short reports.
- The agent answers the open questions of an issue with the option it recommends, also when that changes behaviour others can notice, and marks each answer on the issue as its own. The final report lists those changes, each with the pull request to revert.
- An issue is put aside only when every way to do it has an effect a revert cannot undo, such as publishing a package or deleting real data. The final report then shows the whole question in the session. One short reply, for example `DEMO-5: 1, DEMO-8: 2`, settles all of them, and the run goes on. You never have to answer on the tracker.
- Without IDs only issues written by people with write access to the project run. On GitHub and GitLab whoever last edited the issue needs that access too; the other trackers do not check this. The others are skipped and listed in the final report; an issue you name runs whoever wrote it. Comments by people without write access give no orders and take no decisions. On Linear and Jira nerdway can confirm only few authors, so name the issues your colleagues wrote there.
- Bugs found on the way are filed as issues, urgent ones first in the queue. A security hole is not filed unless the repository is known to be private; it is in the final report.
- The run ends after three failures in a row or when the default branch is broken and cannot be repaired. Your answers do not lift that last stop; the skill says what does. An interrupted run continues in the same order when you start the skill again without arguments.
- The four-axis review now also runs from a Claude Code subagent, which has no `Workflow` tool, and its reducer is found in every repository. Until now that path named only Cursor's tool, and its commands worked only inside the nerdway repository.

Read [the user guide](docs/USER-GUIDE.md#nerd-autopilot---many-issues-without-a-question) before you leave a run alone: a permission prompt stops it until you answer. The reasons are in [ADR-0040](docs/adr/0040-autopilot-runs-many-issues-without-asking.md).

[#143](https://github.com/nerdway/nerdway/issues/143)

## 0.110.0

A skill no longer works out by itself which tracker, code host, wiki and agent host your project uses. One command tells it at the start, and a second one gives it each tracker or code host command ready to run, with your repository, project and status names filled in. Before, the agent read those rules in every skill and replaced the placeholders on its own, and could pick the wrong platform or a wrong value.

- The platform is read only from the nerdway config. If a project has it only on its wiki page, run `/nerdway:determine-platform` there once; it reads the page and saves the platform to the config.
- If you allowed `skill-extensions.ts load` in your agent's permissions, allow `skill-start.ts` and `adapter-op.ts` as well. Both only print text.
- A config value that could change a command, such as one with a quote, `$(` or a line break, is left out of the printed command, with a note that names it. A config file inside a repository can be changed by a pull request, so its values are not trusted.
- Only the way your project tracks statuses is printed, not all three, also in the commands that list and create issues. By our estimate `issue-workflow` reads 14 to 22 percent less text for the same operations, depending on the tracker, before the files of a phase are added.
- An agent without a shell follows one short recipe, *By hand* in `adapters/platform.md`, instead of rules spread over the skills.

[Upgrading](docs/UPGRADING.md#01100-one-start-up-command-and-the-platform-only-from-the-config) has the steps. The reasons are in [ADR-0039](docs/adr/0039-one-resolver-and-one-start-up-command.md).

[#120](https://github.com/nerdway/nerdway/issues/120)

## 0.109.1

For people who use the plugin, two texts change. `tdd` now says that a person runs the evals of a skill, never the agent, and the plan template no longer ties its optional Reuse section to them. The rest is for contributors: running the skill evals costs less and always takes a person.

- 66 eval cases remain of 180. One full run with the plugin comes to about $17 by the recorded costs, down from about $45. Each case now says in one sentence which decision it judges and why a free test cannot check it, and each skill has a ceiling on its number of cases.
- `node scripts/run-evals.ts` takes only the skills that differ from `main`, one run per case, without the comparison run that has no plugin. `--all` runs every case. The number of sessions and the estimated cost are printed first.
- In an agent session the script refuses to start a run and prints the command for a person instead.
- `--record-baseline` updates only the cases that ran, and `--compare-baseline` shows the number of runs and the plugin version of both sides.

[#128](https://github.com/nerdway/nerdway/issues/128)

## 0.109.0

Every operation an adapter has to offer now says what it needs, what it gives back, whether it changes anything, and whether a tool may leave it out. Nothing changes in how the skills behave.

- If you write or change an adapter, `node scripts/validate-workflow-graph.ts` now also rejects a row with no command, and an operation marked unsupported when it is not optional. The adapters shipped with the plugin already pass.
- The files in `adapters/hosts/` gained three rows: how the host asks the user, how it runs subagents, and who chooses the executor. They write down what the skills already do; the skills do not read them yet.
- The descriptions live only in `workflow-graph.json` and are never printed to the agent, so sessions do not read more because of them.

[#119](https://github.com/nerdway/nerdway/issues/119)

## 0.108.4

An unattended run with `auto-issue-mode` asks for Sonnet for its two simplest stages: opening the branch and draft PR, and saving the result to the wiki. In two earlier runs these stages made up about a fifth of the cost of all stages. Planning, implementation, review and the merge stay on the model of your session. Where your agent host lets no model be chosen for a subagent, the two stages run on its default model, and the run goes on. If you set one model for all subagents, or your organisation limits the models, that setting still decides.

[#140](https://github.com/nerdway/nerdway/issues/140)

## 0.108.3

When the close-out stops because the PR description is still the starting text, its message now says that this text may end with the link to the issue. Until now it named only the `Fixes` line and one paragraph. What stops the merge does not change.

[#131](https://github.com/nerdway/nerdway/issues/131)

## 0.108.2

A new PR description that ends with the link to its issue is now recognised as the starting text nerdway wrote. Until now it counted as changed by hand: the full description went out as a comment, and the starting text stayed in the pull request. Other text after the first paragraph, or a link to something else, still counts as yours and is not overwritten. One gap remains: with a bare `#12` nerdway cannot tell the repository, so a lone link to issue 12 of another repository also passes as the starting text. `issue-start` also stops adding that link by itself; it goes in only where the instructions of your code host show it.

[#126](https://github.com/nerdway/nerdway/issues/126)

## 0.108.1

On a project that uses the Status field of a GitHub Project, the agent can read which phase an issue is in. Until now GitHub rejected the documented query every time, because it declared a variable it never used. A test now checks every GraphQL query in the adapters for the same mistake.

[#125](https://github.com/nerdway/nerdway/issues/125)

## 0.108.0

Sessions read less for the same steps. Nothing changes in what the skills do.

- Reading one section of a wiki page on disk now costs that section instead of the whole page. The new `scripts/wiki-section.ts` prints it with its line range and ignores headings inside code fences; `project-continue` uses it to find the last checkpoint. Without a shell the agent reads the file as before.
- Every skill that runs tracker or VCS commands prints just the operation it needs with `scripts/adapter-op.ts` instead of reading the whole adapter file, which stays the fallback. `--no-cli` now leaves out the `## CLI` section for every operation; for three of them it was still printed.
- The descriptions of the skills the agent starts by itself are at most 300 characters, so more of them fit in the list Claude Code loads in every session. The phrases that start a skill are unchanged, and a check now keeps them there. The skill evals were not run for this change, so how reliably a skill is picked with the shorter text has not been measured.
- `issue-start` and `issue-close` no longer ask for Haiku and run on the model of your session. The setting had no effect when the agent ran these skills. If you type `/nerdway:issue-start` or `/nerdway:issue-close` yourself, you now get your session model.

[#118](https://github.com/nerdway/nerdway/issues/118)

## 0.107.1

On a project with one tracker, the check that runs before every comment no longer refuses comments nerdway itself has to post: the list of settled decisions (`## Grill decisions`), the answer after a queued wiki entry is written (`## Checkpoint`), and each part of a guide too long for one comment (`## Pending guide (part 1/3)`). The decisions list is now folded under a short paragraph there, like the other working records. Any other heading at the top of a reply is still blocked.

[#116](https://github.com/nerdway/nerdway/issues/116)

## 0.107.0

After posting a plan, the agent asks how to go on instead of telling you to change the status and start a new session. The question is in your language: **implement in a subagent** (recommended), **implement here**, **new session**, which prints the old message, or **stop for now**. Picking an implement option is your approval; the agent sets In Progress to record it. The subagent opens the branch and the PR, writes the code, checks the criteria and the PR description, and returns a short report; your conversation then asks about the code review, and asks you when the subagent needs a decision. On Claude Code and Cursor the work happens where you picked, and is no longer handed to a cloud agent or a printed command. Hermes and Grok Bot ask the same question without the subagent option (see [A day with the plugin](docs/USER-GUIDE.md#a-day-with-the-plugin)).

[#111](https://github.com/nerdway/nerdway/issues/111)

## 0.106.0

Entries queued for your wiki no longer disappear silently. The drain now reads a queued guide or Checkpoints entry in the collapsed layout nerdway itself prescribes on a single tracker, and lists every queue comment it cannot read, such as a checkpoint without its `Page:` line, with the reason and a link; it writes nothing for those and never guesses the page. When the newest version of a queued guide is incomplete, the drain reports it instead of writing an older one. Two Checkpoints entries that begin alike are confirmed separately, because the `Entry:` line of a `## Checkpoint` answer now ends with a digest of the entry. A long guide is split so that no space or line break is lost between its parts. Update the plugin on every machine that runs the drain, and run it once with `drain since <YYYY-MM-DD>` to find entries skipped before (see [Upgrading](docs/UPGRADING.md#01060-the-drain-reports-what-it-cannot-read)).

[#113](https://github.com/nerdway/nerdway/issues/113)

## 0.105.0

Filing an issue no longer ends with "type the ID in a new session". Once `issue-writer` has created it, the agent asks one question in your language: **plan in a subagent** (recommended), **plan here**, or **stop for now**, which prints the old message. With the subagent, the interview, the spec questions and the context gathering still happen in your conversation; a new `issue-planner` agent, which has no file-editing tools, then drafts and posts the plan, and your conversation keeps only a three-line report. On Hermes and Grok Bot the question offers plan here and stop, and the issues `retro` files keep the old message (see [`issue-writer`](docs/USER-GUIDE.md#issue-writer---file-a-new-issue)).

[#110](https://github.com/nerdway/nerdway/issues/110)

## 0.104.0

The nerdway plugin installs on the Hermes agent runtime. The repository now ships an Agent Plugins v1 manifest at its root, the only format Hermes installs, so `hermes plugins install nerdway/nerdway --enable` puts every skill into a Hermes profile and `hermes plugins update nerdway` keeps it current; Hermes loads no hooks, so the issue gate stays prose-enforced there. Nothing changes for Claude Code and Cursor users, and the version now moves in five manifest fields instead of four (see [Hermes](README.md#hermes)).

[#108](https://github.com/nerdway/nerdway/issues/108)

## 0.103.0

You can add your own steps to any nerdway skill without forking the plugin. A skill extension is a git repository of Markdown files, one directory per skill with `before/` and `after/` inside, each file holding a `when` sentence and instructions. Install one with `node <plugin dir>/scripts/skill-extensions.ts install <git-url>`: the first call shows each skill, slot and `when` it touches and installs nothing, the command it prints installs exactly that commit. Every skill then applies the files whose `when` fits before its first step and after its last, names each one it applies, and lets it override its own text. An installed extension is on; `skill_extensions: { <name>: false }` switches it off in `config.yml` for every project or in a project config for one project, name by name. `update`, `remove` and `list` work the same way (see [Skill extensions](docs/USER-GUIDE.md#skill-extensions)). The name `extensions` is now reserved in the config directory (see [Upgrading](docs/UPGRADING.md#01030-skill-extensions-and-extensions-is-a-reserved-name)).

[#82](https://github.com/nerdway/nerdway/issues/82)

## 0.102.0

Starting and closing an issue no longer assume `main` and a merge commit. The start chain branches from `pr.base_branch` when you set it, else from the repository's default branch on GitHub, GitLab or Azure DevOps, else from `origin/HEAD`, opens the draft PR/MR against that branch, and its stop message names the branch it expected. The close-out merges with `pr.merge_method`: `merge` (the default, as before) or `squash`; `rebase` is not offered yet, because no host has been shown to keep the empty start commit, the only trace a rebase leaves. A method the host refuses stops the close-out with a message that names the key, and it never tries another method by itself. The close-out now commits only changes to tracked files: an untracked file stops it before anything is committed, with the list of paths and the ways out (`git add`, `.gitignore`, or delete it). A squash-merged issue is no longer reported as lost by `/nerdway:project-continue`, and an Azure DevOps squash commit counts as a trace of the work (see [Base branch and merge method](docs/USER-GUIDE.md#base-branch-and-merge-method)).

[#91](https://github.com/nerdway/nerdway/issues/91)

## 0.101.0

The agent can no longer post private data to your tracker or code host by accident. Before an issue, a pull or merge request, a review or a comment goes out, through the `gh`, `glab`, `linearis`, `acli` or `az` commands or through an MCP tool that writes to a tracker, its text is checked, including the files and heredocs the command reads it from. A private network address, an internal host name (`.local`, `.lan`, `.internal`, `.home.arpa`), a home directory path, a token or other secret, a link or issue key of another tracker or of another of your projects, or a repository URL of another owner blocks the write, and the agent is told what it found and where, with secrets masked. Add client names and code names of your own to `private-terms` in the nerdway config directory; start a session with `NERDWAY_NO_PRIVATE_CHECK=1` to send texts as written (see [No private data in tracker writes](docs/USER-GUIDE.md#no-private-data-in-tracker-writes)).

[#68](https://github.com/nerdway/nerdway/issues/68)

## 0.100.0

A project's slug no longer carries a login or a token from the git remote URL, and one repository gets one slug whatever URL form it was cloned with. The slug is now built from the host and the repository path of the `origin` remote only, and holds only `a-z`, `0-9` and `-`: `https://x-access-token:<token>@github.com/acme/app.git`, `ssh://git@github.com:22/acme/app.git` and `git@github.com:acme/app.git` all give `github-com-acme-app`, and the HTTPS and SSH forms of an Azure DevOps repository give one slug. Before, a token in the URL reached the session context, the config directory name and the entity page name. A project config stored under the old slug moves to the new one the first time the repository is opened. Slugs that were already clean, such as `github-com-acme-app`, do not change. If a project's slug changed, rename its entity page in your wiki by hand (see [Upgrading](docs/UPGRADING.md#01000-one-slug-per-repository-without-credentials)).

[#85](https://github.com/nerdway/nerdway/issues/85)

## 0.99.0

The wiki is opt-in. On a machine where you never turned it on, nothing about it is injected at session start, asked for or posted: closing an issue needs no personal guide, the pull request merges with `Fixes` and the issue reaches Done, and no `## Pending guide`, `## Pending checkpoint` or `Not needed:` comment appears on the issue. A notes server you connected is written to only when you name it in `wiki.connector` or `NERDWAY_WIKI_CONNECTOR`, or say yes when the skills ask about a server they found. `/nerdway:nerdway-setup` asks once whether you want a wiki, and a no is a complete setup. A wiki you already keep on your machine works as before; in a cloud session with a vault connector, set `NERDWAY_WIKI_CONNECTOR` there (see [Upgrading](docs/UPGRADING.md#0990-the-wiki-is-opt-in)). The write triggers of the project's wiki page now ship with the plugin.

[#89](https://github.com/nerdway/nerdway/issues/89)

## 0.98.0

Skills no longer write this repository's own layout into your issues. When a planning conversation settles a term or a hard-to-reverse decision, the glossary file and the ADR folder are the ones your repository already has (`GLOSSARY.md`, `docs/glossary.md`, `doc/adr/`, a folder named in `.adr-dir`, and so on), found in the repository rather than asked. The acceptance criterion for a glossary term is checked by your repository's own glossary validator when it documents one, else by `git grep` on the glossary file, never by `node scripts/validate-context-terms.ts`, which exists only in the nerdway repository. A repository with no glossary file or ADR folder keeps the decision in the issue and gets no new file unless you ask. The plan's conventions gatherer and the `repo-standards` review axis read your `CONTRIBUTING.md`, `AGENTS.md`, `CLAUDE.md`, glossary and ADRs, and say where they looked; the review's built-in list of code smells now applies only when none of them exists, so a repository whose rules live in `CONTRIBUTING.md` is reviewed against those rules.

[#88](https://github.com/nerdway/nerdway/issues/88)

## 0.97.0

The drain of pending guides and Checkpoints entries (`/nerdway:nerd-personal-docs drain`) also reads the issues Done in the last 30 days. A cloud session queues the last Checkpoints entry of a run on the issue after closing it, and the drain used to read only Todo, In Progress and In Review, so those entries were never written to your wiki. `drain since <YYYY-MM-DD>` reaches further back, for entries stranded before this version (see [Upgrading](docs/UPGRADING.md#0970-the-drain-reads-done-issues)). Each written entry is answered on its issue with a comment that names it, so two entries queued for one page are written one by one and a second drain writes nothing twice. The tracker adapters gain the operation `issue.list-done`.

[#55](https://github.com/nerdway/nerdway/issues/55)

## 0.96.0

The check that blocks commits and pushes on a branch without an issue ID follows the branch names a project already uses. On GitHub Issues, GitLab Issues and Azure DevOps Boards, `fix/123-login`, `jane/123-login` and `issue-123` now pass, while `release/1.4` and `2026-12-fix` still need an issue. A new `issue_gate` config key turns the check off or sets the branch prefixes that need no issue ID, for one project or for all of them, without a restart; `NERDWAY_NO_ISSUE=1` keeps working. A commit message given with `-F <file>` is read, a commit whose message is not known yet is no longer blocked, and in Claude Code the reminder comes once per session instead of on every prompt.

[#90](https://github.com/nerdway/nerdway/issues/90)

## 0.95.0

With a Node older than 24, the plugin's hooks no longer fail on every prompt, commit and push. Session start shows one line instead, naming the Node found and the Node needed, and the hooks stay off until Node is updated; commits and pushes go through. This includes Node 22.18 to 23.x, where the hooks used to run. Every hook now starts through one launcher, `hooks/launch.cjs`, and the install check no longer needs bash.

[#87](https://github.com/nerdway/nerdway/issues/87)

## 0.94.0

The README path for other coding agents installs only the three skills that work there: `debug`, `nerd-documentation-write` and `tdd`. The `skills` CLI copies the skill folders without the adapters and scripts the other skills need, so those skills now stop with `nerdway plugin root not found: this skill needs the nerdway plugin install (README, Install)` instead of improvising tracker commands. The install check no longer calls a copy of a current skill stale: it reports it as loaded twice, and only when your agent loads the folder it sits in.

[#93](https://github.com/nerdway/nerdway/issues/93)

## 0.93.0

The update check at session start follows releases instead of `main`. It compares the installed version with the newest [GitHub release](https://github.com/nerdway/nerdway/releases) and links its notes, so you hear about a new version once per release and not after every merge. A failed fetch is remembered for a day like a successful one, so a machine without access to GitHub no longer waits for the network at every session start. `NERDWAY_NO_UPDATE_CHECK=1` turns the version check off. The notice is a system message for you; the agent is no longer told to repeat it before anything else. On Windows, a Cursor local clone gets the right update command.

Releases are cut by a manual workflow that creates the tag and the GitHub release from this file. The manifest guard checks the version of the Cursor marketplace too, and fails when the version has no entry here. The repository has a security policy, a code of conduct, an issue form and a pull request template, and the test suite runs on Linux, Windows and macOS.

Upgrade note: the cache file of the check is now `release-version.json`; the old `main-version.json` in the same directory is no longer read and can be deleted. `NERDWAY_MAIN_VERSION`, used only for the manual run of the check, is now `NERDWAY_RELEASE_VERSION`.

[#94](https://github.com/nerdway/nerdway/issues/94)

## 0.92.2

`nerd-documentation-write` shows invented English examples, gives way to the documentation style a repository already has, and loads only when asked for by name or by a skill or standard that names it, not for every README.

[#92](https://github.com/nerdway/nerdway/issues/92)

## 0.92.1

A `## Platform` heading in a repository's `CLAUDE.md` counts as a leftover platform config only when a fenced `yaml` block in it names `tracker` or `vcs`. Any other section under that heading is an ordinary heading again: no migration report at session start and no "migration needed" from the platform read.

[#86](https://github.com/nerdway/nerdway/issues/86)

## 0.92.0

On a machine without the wiki directory, such as a cloud session, the skills reach the wiki through any connected MCP server that reads and writes the vault, found by the tools it offers; `wiki.connector` or `NERDWAY_WIKI_CONNECTOR` names one when several fit. Guides and Checkpoints entries are written through that connector and checked by reading them back. New guides follow the language of the existing ones, and the start-of-work commit is `Start work on <ID>`.

[#83](https://github.com/nerdway/nerdway/issues/83)

## 0.91.0

The Slack axis is removed: the `slack-thread` host, the `slack-intake` skill and the `slack` config section. A config that still has a `slack:` block gets the unknown-key notice; delete the block.

[#79](https://github.com/nerdway/nerdway/issues/79)

## 0.90.0

Project configs of the user strategy move from `<config dir>/<slug>/config.yml` to `<config dir>/projects/<slug>/config.yml`; the first session after the update moves them. A project whose slug resolves to `wiki` or `projects` gets a reserved-name error. A host adapter for the Hermes agent is added. Commit messages in the repository's standards are English only.

[#74](https://github.com/nerdway/nerdway/issues/74) [#76](https://github.com/nerdway/nerdway/issues/76) [#77](https://github.com/nerdway/nerdway/issues/77)

## 0.89.1

- A token budget for skills, adapters and flows with a ratchet, and a recorded eval baseline.
- `issue-workflow` loads one phase file at a time.
- Adapter operations are resolved one at a time with `adapter-op`.
- A diff gate checks a branch against its implementation plan, in warn mode.
- The plan names what already exists under "Reuse", and the review sceptics check it.
- Higher eval scores for `debug`, `tdd` and `grill`.
- Maintainer-only repository tooling is removed from the plugin tree.
- Dual tracker mode: a human tracker for reports, an agent tracker for the working record.
- Verified lines no longer carry the machine's host name.

[#38](https://github.com/nerdway/nerdway/issues/38) [#39](https://github.com/nerdway/nerdway/issues/39) [#40](https://github.com/nerdway/nerdway/issues/40) [#41](https://github.com/nerdway/nerdway/issues/41) [#42](https://github.com/nerdway/nerdway/issues/42) [#57](https://github.com/nerdway/nerdway/issues/57) [#66](https://github.com/nerdway/nerdway/issues/66) [#69](https://github.com/nerdway/nerdway/issues/69) [#71](https://github.com/nerdway/nerdway/issues/71)

## 0.89.0

Every linkable identifier in skill outputs (issue, PR or MR, repository, commit, branch, file, comment, host or service URL, vault page) is a clickable Markdown link, from one shared rule in `adapters/statuses.md`. A guard validator and tests catch bare IDs and an ID set apart from its URL.

[#36](https://github.com/nerdway/nerdway/issues/36)

## 0.88.0

`nerdway-setup` walks through machine and project setup one question at a time, reconfigures a single area on request, and gives other skills a read-only preflight (`issue-writer` is the first caller). The project config can live in the user store or in the repository (`.nerdway/config.yml`); under the repository location a relative `wiki.path` resolves from the repository root.

[#33](https://github.com/nerdway/nerdway/issues/33)

## 0.87.0

Guides and Checkpoints entries are written only to the live wiki on a workstation and count only after a verify command passes there. Otherwise the text is queued on the issue, the PR merges with `Refs` instead of `Fixes`, and the issue stays In Review until `/nerdway:nerd-personal-docs drain` runs on the workstation. The resolved wiki path is the wiki directory itself.

[#31](https://github.com/nerdway/nerdway/issues/31)

## 0.86.0

Slack thread intake and dispatch: a `slack-thread` host adapter, the `slack-intake` skill and a `slack` config section. Removed again in 0.91.0.

[#28](https://github.com/nerdway/nerdway/issues/28)
