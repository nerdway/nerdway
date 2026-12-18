---
name: new-project-workflow
description: Bootstrap a new development project end-to-end — resolve the target directory, initialize git, scaffold README.md, create a GitHub repo via gh, create a matching Linear project, optionally record the project in a nerdbrain wiki, then route the user to a spec-creating skill of their choice. Use whenever the user wants to "start a new project", "bootstrap a project", "kick off a new repo", "set up a new project the nerdway way", or invokes /new-project-workflow / /nerdway:new-project-workflow. Also use proactively when the user is sitting in an empty or near-empty directory and signals they're about to begin fresh work (e.g. "let's build X", "new idea I want to start on"), even if they don't say "workflow" explicitly.
---

# new-project-workflow

**Skill extensions.** Before the first step run
`node <base>/../../scripts/skill-extensions.ts load new-project-workflow before`, with
`<base>` this skill's base directory, and after the last step the same with
`after`. Follow what it prints; a failed command or a missing script means no
extensions.

This skill bootstraps a new project in **one approval gate**. The user reviews a single plan; everything else runs automatically.

## Why one approval gate

People reaching for this skill have already decided to start a project. They don't want five separate y/n prompts for git init, README, gh, Linear, and spec routing — they want to read the plan once, say yes, and have everything wired up. The cost of getting one of these steps wrong is low (each is reversible), so the friction of per-step confirmation isn't worth it. Save interruptions for genuinely ambiguous decisions: which Linear team, which spec skill, and any name/visibility choices not already supplied as flags.

## Core principle — every step is idempotent

The skill must be safe to re-run on a partially-set-up project. Before *any* step runs, inspect whether its effect already exists. If it does: skip and surface the existing artifact (URL, file, commit) in the plan. Never overwrite, never `--force`, never create duplicates.

This applies to git init, README, GitHub repo, Linear project, and the nerdbrain entity page.

## Platform and adapters

This skill bootstraps a **Linear + GitHub** or a **GitHub Issues + GitHub**
project — the only combinations it supports; `<tracker>` is `linear` or
`github`, chosen in Step 2. Tracker and VCS commands live in adapter files at
the plugin root, never in this skill; run each operation by its ID from the
adapter's `## Operations` table:

```
${CLAUDE_PLUGIN_ROOT}/adapters/trackers/<tracker>.md
${CLAUDE_PLUGIN_ROOT}/adapters/vcs/github.md
```

With `tracker: github` the adapter lists `team.*` and `project.*` as `—`: the
GitHub repo is the container, so every team and project step below is skipped
for it.

If `${CLAUDE_PLUGIN_ROOT}` was not substituted, the plugin root is two
directories up from this skill's base directory; when no `adapters/` directory
is there, stop with `nerdway plugin root not found: this skill needs the
nerdway plugin install (README, Install)` and improvise no tracker or VCS
command.

## Inputs

The skill accepts an argument string with the following forms (all optional):

| Argument | Meaning |
|----------|---------|
| `<path>` (bare) | Target directory. Default: `$PWD`. |
| `--public` / `--private` | Set GitHub repo visibility. If omitted, ask the user (default public). |
| `--name=<name>` | Override the project name (otherwise = directory basename). |

Examples:
- `/new-project-workflow` / `/nerdway:new-project-workflow`
- `/new-project-workflow ~/src/my-thing`
- `/new-project-workflow ~/src/my-thing --private`
- `/new-project-workflow ~/src/scratch-1234 --name=cool-app --public`

Parse leniently — accept arguments in any order. If the resolved directory doesn't exist yet, ask the user whether to create it before continuing.

## Step 1 — Inspect (silent, parallel)

Run these checks in one tool batch. Their results feed into the plan and the skip/run decisions for each step.

| Check | Command | Used for |
|-------|---------|----------|
| Is it a git repo? | `git -C <dir> rev-parse --is-inside-work-tree` | Skip `git init` if yes |
| Does git have commits? | `git -C <dir> rev-list -n 1 HEAD` | Skip initial commit if yes |
| Current branch? | `git -C <dir> symbolic-ref --short HEAD` | Rename to `main` if different |
| README present? | `ls README.md` | Skip scaffold if yes |
| Remote configured? | `git -C <dir> remote get-url origin` | Skip repo creation if yes |
| GitHub CLI authenticated? | `auth.check` (VCS adapter) | Flag if not |
| GitHub repo exists? | `repo.view` (VCS adapter) | Skip repo creation if yes; surface URL |
| Nerdbrain reachable? | The tier probe of `nerdway:nerdbrain-wiki`: resolve `<WIKI>` with `node "${CLAUDE_PLUGIN_ROOT}/scripts/resolve-vault.ts" "$(git rev-parse --show-toplevel)"` and `test -d <WIKI>` (tier `file`), else a connected vault connector (tier `mcp`) | Decide whether to include wiki step |

The Linear-project existence check is deferred to **Step 2** because it requires the team selection to disambiguate.

Once you have the inspection results, evaluate the project name (see next subsection) before building the plan.

### Sanity-check the project name

The basename of `<dir>` is the default project name. It will become the public GitHub repo slug and the Linear project name, so a bad default is expensive.

If the user passed `--name=<name>`, use that — no question.

Otherwise apply a heuristic to the basename:

- **All digits, or 10+ consecutive digits anywhere** (timestamp-looking) → suspicious
- **Generic placeholders**: contains `tmp`, `temp`, `scratch`, `test`, `untitled` as a whole `-`/`_` segment → suspicious
- **Single-char or empty** → suspicious

If suspicious, **ask the user once** before building the plan:

```
The directory name '<basename>' looks like a placeholder.
This will be the public GitHub repo slug. Use this name, or pick a new one?
  1. Use '<basename>' anyway
  2. Use a different name (you type it)
```

If they pick option 2, take the new name and use it everywhere downstream. Do **not** rename the local directory — only the remote repo + Linear project + README title. The local path stays as-is.

## Step 2 — Gather remaining decisions

Ask for whatever is still undecided after parsing flags:

1. **Repo visibility** — only if neither `--public` nor `--private` was supplied. Default: `public`.
2. **Tracker** — always ask: Linear (default) or GitHub Issues. With GitHub
   Issues skip the rest of this step: no team, no project check.
3. **Linear team** — always ask. Run `team.list` (tracker adapter); user picks one. Why ask: teams vary across users; silent defaults land projects in the wrong workspace.

After the team is chosen, run the **Linear project existence check**: `project.list` (tracker adapter) — match `name` **and** the chosen team key client-side, as the adapter describes. If found, capture its `id` (UUID) and `url` — this turns Linear's plan-step into a skip.

If the Linear CLI is missing from PATH or the tracker adapter's `auth.check` exits non-zero, skip Linear creation entirely and note in the plan: `Linear step skipped — Linear CLI unavailable or not authenticated`.

## Step 3 — Present the plan, get single approval

Each line shows either `[run]` or `[skip — <reason>]` based on inspection results. Format:

```
Plan for new project: <name>
────────────────────────────────
  Directory:   <absolute-path>
  Visibility:  public | private
  Tracker:     Linear team <team-name> | GitHub Issues
  Nerdbrain:   <enabled | disabled — vault not detected>

  1. git init + branch main          [run] | [skip — already a repo on main]
  2. Create README.md                 [run] | [skip — exists, keeping]
  3. Initial commit                   [run] | [skip — repo has commits]
  4. GitHub repo <name> --<vis>, \
       remote origin, push            [run] | [skip — exists: <url>]
  5. Linear project '<name>' in <team>
                                      [run] | [skip — exists: <uuid>] | [skip — GitHub Issues]
  6. Nerdbrain wiki entity page      [run] | [skip — disabled]
  7. Pick spec skill from menu

Proceed? [Y/n]
```

If a step is a `[skip]`, also include its existing URL/path/UUID on the same line so the user can sanity-check. Anything other than `y`/`Y`/`yes`/empty (default Y) → abort cleanly with "Cancelled. No changes made."

## Step 4 — Execute

Run steps in order. **Skip any step marked `[skip]` in the plan.**

### 4.1 — git init + main branch

```
git init && git branch -M main
```

Defer the initial commit until after the README step.

### 4.2 — README.md

Only create if absent. **Use a title-cased project name** in the heading:

- Split the name on `-`, `_`, and spaces.
- For each segment: capitalize the first letter, leave the rest of the characters untouched (so `MyAPI` stays `MyAPI`, not `Myapi`).
- Join with spaces.

Examples:
- `nerdway-repo` → `Nerdway Repo`
- `my_cool_project` → `My Cool Project`
- `MyAPI` → `MyAPI`
- `cool-app` → `Cool App`

Minimal scaffold:

```markdown
# <Title-Cased Name>

> One-line description.
```

Don't pad with TODOs or boilerplate the user will just delete.

### 4.3 — Initial commit

```
git add -A && git commit -m "chore: initial commit"
```

Skip if the repo already has commits.

### 4.4 — GitHub repo

Run `repo.create` from the VCS adapter with the project name and the chosen
visibility (it creates the repo, wires `origin` and pushes).

Failure paths:
- GitHub CLI not installed → say that creating the repo needs `gh` and ask
  yes/no to install it. Yes →
  `node ${CLAUDE_PLUGIN_ROOT}/scripts/bootstrap-clis.ts --only gh`. No → stop with the
  printed `manualInstall` hint (or https://cli.github.com). Do not mention
  `/bootstrap-clis` or install other CLIs. Earlier steps remain.
- GitHub CLI not authenticated → stop with the adapter's `auth.check` message.
- Repo already exists on GitHub but no local remote → don't recreate; instead `git remote add origin <existing-url>` and `git push -u origin main`. Surface the existing URL.

Never use `--force` or `--confirm`-bypassing flags.

### 4.5 — Linear project

Create the project with `project.create` from the tracker adapter — the
response JSON already carries everything needed: take `.id` (UUID) and `.url`
straight from the output. Step 4.6 needs that
UUID for the entity-page frontmatter; surface the `url` to the user. If the
existence check in Step 2 already found a matching project, skip creation and
reuse the UUID it captured. With GitHub Issues this step is skipped: the repo
from step 4.4 is the container.

### 4.6 — Nerdbrain entity page (conditional)

Only run if inspection confirmed nerdbrain is reachable. Create `<WIKI>/entities/projects/<slug>.md` using the `nerdbrain-wiki` skill's `entity-page-template.md`, prefilled with:

- `slug: <name>`
- `remote: <github-url>`
- `local-paths: [{host: <hostname>, path: <absolute-path>}]`
- `platform:` — the project's platform config, the same YAML object
  `nerdway:determine-platform` writes:
  `{tracker: linear, vcs: github, linear: {team: <team>, project: <uuid-from-step-4.5>}, github: {owner: <owner>, repo: <name>}}`.
  Both Linear fields are REQUIRED; prefill them directly from step 4.5 (the
  project was just created or found there, so the UUID is known). With GitHub Issues write
  `{tracker: github, vcs: github, github: {owner: <owner>, repo: <name>}}`
  instead — no `statuses` block, so the adapter's `label` default applies. If
  step 4.5 was skipped (no working Linear CLI), omit the `platform:` block — the
  tracker was not checked, and `tracker: none` means a confirmed "no tracker";
  backfill in a later session with `/determine-platform`. Never write the
  legacy `linear:` key.
- `created` / `updated`: today

Then append a one-liner to `<WIKI>/index.md` under its heading that lists the project pages and a log entry to `<WIKI>/log.md`. Write the page, `index.md` and `log.md` through `nerdway:nerdbrain-wiki` (the vault adapter of the probed tier).

If nerdbrain is *not* reachable (this is the common case for users installing the open-source plugin), this whole step is silently skipped — no error.

### 4.7 — Summary

After execution, print a compact summary:

```
Created:
  Directory: <path>
  GitHub:    <url>
  Linear:    <team>/<name> (<uuid>)   (or 'GitHub Issues — run /board-setup to create the status labels')
  Wiki:      <vault-path> (or 'disabled')
Now picking spec skill...
```

## Step 5 — Pick a spec-creating skill (dynamic)

Do **not** hardcode the menu. The set of installed skills varies per user and grows over time. Instead:

1. **Scan your currently-available skills.** In each Claude session, available skills are listed in the system context (the `available skills` system reminder). Read that list.

2. **Filter to spec-creating skills.** A spec-creating skill is one whose description matches at least one of these signals:
   - Produces a structured artifact: PRD, SPEC, plan, design doc, ADR, mockup.
   - Drives ideation through questioning: brainstorming, grilling, interviewing, Socratic exploration.
   - Routes a fuzzy idea toward a concrete deliverable.

   Exclude: review skills (CEO/eng/design review), execution skills (implement-task, ship), debugging, and skills that operate on existing artifacts only.

3. **Rank and present.** Item 1 is always **`nerdway:grill`** — the plugin's own interview, one question at a time, until shared understanding, always available. Below it, show the filtered external skills (**3–9 total**), most general-purpose first, domain-specific lower. Skills whose frontmatter carries `disable-model-invocation: true` may be listed for reference but mark them **(manual — user runs the slash command)**; the agent cannot invoke them. Format:

   ```
   Pick a spec skill to drive the next step:
     1. nerdway:grill — interview one question at a time until shared understanding
     2. /to-prd — turn current context into a PRD
     3. /office-hours — YC forcing questions + design brainstorm
     ...
   Pick [1-N] or 'skip':
   ```

4. **Invoke the chosen skill.** Item 1 → invoke `nerdway:grill` with the two argument lines `issue: none` and `topic: the scaffolded README and the user's project idea`, via the Skill tool when that tool exists; if it does not (Cursor and other Agent Skills clients), `Read` `skills/grill/SKILL.md` under the plugin root and follow it — the same degradation as ADR-0003. Another agent-invocable skill → invoke it the same way (Skill tool, or `Read` its `SKILL.md`). Do not summarize what it will do — hand off or follow through. A manual-only wrapper → tell the user to type the slash command themselves; no Skill-tool handoff. `skip` → exit with the summary from Step 4.7.

### Why dynamic discovery

A hardcoded list rots within weeks: skills get renamed, new ones appear, the user adds personal favourites. By reading the live skill list, the menu always reflects what's actually installed. The trade-off is a slightly different menu each run — that's fine, the user is picking based on the descriptions, not on muscle memory of "always option 2".

## Failure modes & graceful degradation

| Situation | Behavior |
|-----------|----------|
| Target directory doesn't exist | Ask whether to create it. Don't silently `mkdir`. |
| Basename looks like a placeholder | Ask once for a name override; use the override everywhere remote-facing. |
| GitHub CLI not installed | Before step 4.4, ask yes/no to install `gh` (`--only gh`). No → stop with the manual hint. Earlier steps remain. |
| GitHub CLI not authenticated | Stop before step 4.4 with the adapter's `auth.check` message. |
| Repo already has remote `origin` | Skip repo creation; use existing remote. |
| GitHub repo with same name exists, no local remote | Wire the existing remote with `git remote add origin <url>` and push. No duplicate created. |
| Linear CLI missing or not authenticated | Skip Linear creation; continue. |
| Linear project with same name already exists in team | Surface existing UUID; do not create duplicate. |
| Nerdbrain vault not reachable | Silently skip step 4.6. This is normal for users without nerdbrain. |
| User aborts at approval gate | Print "Cancelled. No changes made." Step 1 is read-only. |
| No external spec-creating skills found in session | The menu always offers **`nerdway:grill`** as item 1; a wrapper marked manual-only can only be run by the user. |

## Examples

**Example 1 — fresh directory, full happy path:**

```
User: /nerdway:new-project-workflow ~/src/my-side-project --public
Claude: [inspects: empty dir, GitHub CLI authed, nerdbrain reachable]
        Linear teams:
          1. nerdway
          2. open-source
        Team [1]: 1
        [Linear existence check: no match]
        [shows plan with all steps [run]; user hits Y]
        [executes: git init, README "My Side Project", commit, GitHub, Linear, wiki]
        [shows spec skill menu]
        Pick [1-N]: 1
        [invokes nerdway:grill]
```

**Example 2 — existing repo with README, GitHub repo also already created:**

```
User: bootstrap this folder as a nerdway project
Claude: [inspects: git repo on main with commits, README exists,
         GitHub repo 'mything' exists under user, no local origin]
        Visibility (public/private) [public]: <enter>
        Linear team: nerdway
        [Linear existence: project 'mything' already exists → uuid X]
        Plan:
          1. git init   [skip — already a repo on main]
          2. README     [skip — exists, keeping]
          3. commit     [skip — repo has commits]
          4. GitHub     [skip — exists: github.com/user/mything; will wire remote + push]
          5. linear     [skip — exists: uuid b705df47-ca9b-…]
          6. nerdbrain  [run]
          7. spec menu
        Proceed? [Y/n]: y
        [wires remote, pushes; writes wiki entry; shows menu]
```

**Example 3 — placeholder basename triggers name prompt:**

```
User: /nerdway:new-project-workflow /tmp/scratch-1747569600
Claude: The directory name 'scratch-1747569600' looks like a placeholder.
        This will be the public GitHub repo slug. Use this name, or pick a new one?
          1. Use 'scratch-1747569600' anyway
          2. Use a different name (you type it)
        Pick: 2
        New name: agent-evals
        [continues with 'agent-evals' as remote name, README title 'Agent Evals',
         Linear project 'agent-evals'; local dir path unchanged]
```

## Conventions to keep

- **English-only in committed files** (README scaffold, commit messages) — tokenization efficiency, matches the user's global guidance for entity pages.
- **Initial commit message**: `chore: initial commit`. Don't editorialize.
- **Default branch**: `main`. Run `git branch -M main` after `git init` to make this explicit.
- **Never `--force` anything.** No forced repo creation, no `git push --force`. This skill must be safe to re-run.
- **Title-case README headings** as defined in 4.2, never the raw slug.
