# Contributing

This document is for developers who change the plugin itself: how to check a change locally and how to cut a release. How the pieces fit together is in [ARCHITECTURE](ARCHITECTURE.md); the coding standards a review checks a change against are the `## Standards` section of [`CONTEXT.md`](../CONTEXT.md), and the decisions behind the design are in [`docs/adr/`](adr/).

## Checking a change

The checks need Node.js 24 or newer and nothing else: there is no `package.json` and no build step. Run every command from the repository root.

Run the test suite (keep the glob quoted, so Node expands it rather than the shell):

```bash
node --test 'scripts/**/*.test.ts' 'hooks/*.test.ts'
```

The hook tests sit next to the hooks. They cover the session-start inject, the issue reminder and gate of `hooks/require-issue.ts`, the private-data check of `hooks/private-data.ts` and the merge check of `hooks/merge-method.ts` (all three including runs against throwaway git repos), the commands in `hooks/hooks.json` and `hooks/cursor.hooks.json`, and the hook launcher `hooks/launch.cjs` (`hooks/launch.test.ts`). The suite runs on Node 24 only, so it cannot show that the launcher still parses on an older Node; its syntax guard rejects what an old Node cannot parse. Merging a change to `hooks/launch.cjs` may release it, so before the merge run it once on an old Node and check that it exits 0 with no error text:

```bash
echo '{}' | npx -y node@20 hooks/launch.cjs require-issue --runtime claude --event gate
```

Check that every edge, gate and adapter in the workflow contract is consistent:

```bash
node scripts/validate-workflow-graph.ts
```

Check the CLI dependency list the `bootstrap-clis` skill installs from:

```bash
node scripts/validate-cli-dependencies.ts
```

Check the user-owned platform config of this repo (exit `0` found, `3` absent, `4` invalid, `5` migration-needed) and the default status map of every tracker adapter:

```bash
node scripts/validate-platform-config.ts --print "$(git rev-parse --show-toplevel)"
node scripts/validate-platform-config.ts
```

Check the evals of every skill that has them. The check reads `skills/*/evals/evals.json` and reports a missing or mistyped field, a `skill_name` that differs from the skill's directory, an `id` used twice, a case without a `reason`, and a number of cases that differs from `max_cases`; it runs no model:

```bash
node scripts/validate-evals.ts
```

A change to a skill includes a review of its cases, described in [Reviewing the eval cases of a skill](#reviewing-the-eval-cases-of-a-skill). That review runs no model.

Check that every term of the `## Language` glossary in `CONTEXT.md` is used, as the same phrase in any letter case, in at least one tracked file outside `CONTEXT.md` and `docs/research/`. A term nothing else uses is dead vocabulary: use it where its concept is described, or drop it.

```bash
node scripts/validate-context-terms.ts
```

Run the session-start install check by hand, the way the hooks in `hooks/hooks.json` (Claude Code) and `hooks/cursor.hooks.json` (Cursor) run it. The three environment variables exist for this run only: `NERDWAY_RELEASE_VERSION` replaces the version of the newest release and skips the cache and the network, `NERDWAY_SKILL_DIRS` replaces the scanned skill directories (separated by `:`, or by `;` on Windows; empty scans nothing), `NERDWAY_CACHE_DIR` moves the 24-hour cache. `NERDWAY_NO_UPDATE_CHECK=1`, the switch users turn the version check off with, skips the comparison altogether. A release newer than the installed version prints the notice; an installation that is current prints nothing:

```bash
echo '{"cwd":"'"$PWD"'"}' | NERDWAY_RELEASE_VERSION=9.9.9 NERDWAY_SKILL_DIRS= node scripts/check-install.ts --runtime claude
```

Run the session-start nerdbrain inject by hand the same way. `NERDWAY_WIKI` (then the legacy `NERDBRAIN_VAULT`) points it at another vault directory (a missing one gives the `mcp` hint, which names a connector only when `NERDWAY_WIKI_CONNECTOR` or `wiki.connector` pins one), `NERDBRAIN_INJECT_BUDGET` changes the byte budget, and `--runtime cursor` prints Cursor's envelope instead. Without those env vars the path comes from `wiki.path` or `<config dir>/wiki` (`scripts/resolve-vault.ts`), and on a machine where nothing turns the wiki on (`enabled: false`) the inject prints nothing at all:

```bash
node hooks/session-start.ts --runtime claude <<< '{"cwd":"'"$PWD"'"}'
```

Check the token budget of what the plugin makes an agent read. The check estimates tokens as UTF-8 bytes divided by 4, rounded up, for every `skills/*/SKILL.md`, the frontmatter of all skills summed, every `adapters/**/*.md`, and every flow listed in `skill-budget.json` (a flow is what one session reads together: the files listed under `files`, plus what `skill-start.ts` and `adapter-op.ts` print to it on the example platform named under `platform`). Every operation the files of a flow name is counted without listing it; `operations` adds the ones a called skill uses. `scripts/lib/flow-prints.ts` holds the example platforms. An example is `issue-workflow/github+github/planning`, the core of `issue-workflow` with the files of its planning phase. The number is a trend guard, not the billed token count.

```bash
node scripts/validate-skill-budget.ts
```

`skill-budget.json` holds a ceiling for each of those values and `slackPercent`, the headroom allowed above every ceiling (5 when the key is missing). The check fails when a value is above `ceil(ceiling * (1 + slackPercent / 100))`, when a skill or adapter has no ceiling, or when a listed file does not exist. Any other file with a ceiling in `skill-budget.json`, such as a phase file of `issue-workflow`, is held to it the same way. The budget is a ratchet: when a change makes a file smaller, run `node scripts/validate-skill-budget.ts --lower` and commit the lowered ceilings, which locks the saving in. `--lower` never raises a ceiling. Raising a ceiling or `slackPercent` is a hand edit of `skill-budget.json`, so it shows in the pull request and has to be argued for there. A new skill or adapter gets its ceiling by hand too: the check prints its measured value.

Check the descriptions of the skills the agent can start by itself. `description` and `when_to_use` together may hold at most 300 characters, because Claude Code lists them in every session and cuts them when the list grows too long. Every phrase that `skill-triggers.json` records for a skill must stand in that text as whole words; letter case and line breaks do not matter:

```bash
node scripts/validate-skill-descriptions.ts
```

A new skill gets its entry in `skill-triggers.json` in the same pull request; a skill with `disable-model-invocation: true` gets none. To change a trigger phrase, edit the description and `skill-triggers.json` together, and say in the pull request why the old phrase may go. The check proves that the words are there, not that a model reacts to them.

After editing a schema body in `workflow-graph.json`, regenerate the skill templates built from it. A test fails if one of them was edited by hand instead:

```bash
node scripts/render-templates.ts
```

CI runs the test suite and every check in this section on every pull request and every push to `main`, together with the release guards below. `render-templates.ts` is the exception: it is a generator, not a check, and the test suite already fails when a template drifts from the contract.

## Adding a setup check

`nerdway-setup` works from the core check registry in `skills/nerdway-setup/checks.json`, never from a list in its `SKILL.md` or its scripts. A guard test fails when either names a check id. Every check follows one contract (`contract: 1`), enforced by `scripts/lib/setup-checks.ts`:

| Field | Meaning |
|---|---|
| `id` | kebab-case, unique in the registry |
| `title` | the one line the user sees for the step |
| `area` | `machine`, `global`, `project`, `platform`, `statuses` or `wiki`; the user can rerun an area by name |
| `scope` | `global` (the machine and `<config dir>/config.yml`) or `project` (the current repository and its project config) |
| `probe` | which read-only probe in `scripts/lib/setup-state.ts` detects the state: `ok`, `warn`, `missing`, or `unknown` when only the owning skill can tell |
| `preflight` | `true` when the quick pass other skills run includes the check |
| `explain` | one or two sentences on why the check matters |
| `handoff` | the existing skill that owns the fix; the normal case |
| `fix` | only for an edit `nerdway-setup` owns: `{kind: "config-key", key: "wiki.enabled" | "wiki.path" | "wiki.connector", layer}`, `{kind: "location-strategy"}`, or `{kind: "env-hint", variable}` |

A check has exactly one of `handoff` and `fix`. A `fix` never runs a tracker, VCS, board or install step: those belong to the skill named in `handoff`. Order in the file is run order: the question whether the user wants a wiki comes first, then the wiki root. A check that reuses an existing probe is data only. A new probe is a function in the `PROBES` table, and it only reads.

`mergeChecks` is the rule any later source of checks must pass: each entry is validated against the same contract, and an id already taken (by a core check or an earlier addition) is rejected and never overrides it.

New built-in checks are proposed by pull request, with a unit test for the probe. A new check needs no eval case. Check the registry with:

```bash
node --test scripts/lib/setup-checks.test.ts scripts/lib/setup-state.test.ts scripts/types/nerdway-setup.test.ts
```

**Extensions (forward-looking).** Extensions that add setup checks or config sections are planned and not implemented; their design is not final. When they exist, they and their configuration will live in the user's nerdway config directory (`<config dir>`), never in this repository or the nerdway skill folders. This repository holds only the core checks and the contract. Skill extensions, Markdown steps for skills, already exist and live there too, under `<config dir>/extensions/` ([ADR-0032](adr/0032-skill-extensions.md)). A new skill carries the same skill-extensions paragraph below its title as every other skill; `scripts/skill-extension-pointer.test.ts` checks it.

## Reviewing the eval cases of a skill

An eval case is a real Claude Code session with a judge, so each one costs money on every run. A case stays only when both of these hold:

- A wrong decision there does harm (a merge, a write without consent, work without a plan), or the model gets it wrong without the plugin.
- No free test can check it.

One decision gets one case. Whoever changes a skill reads its cases in `skills/<name>/evals/evals.json` in the same pull request and removes those that lost their purpose: the decision is gone, a free test now checks it, or another case judges the same one. This review runs no model, and no pull request has to show an eval run.

Each case carries a `reason`: one sentence that names the decision the case judges and why a free test cannot check it. `max_cases` at the top of the file is the ceiling for that skill and equals the number of cases, so removing a case also lowers it. Adding one means raising `max_cases` by hand and explaining it in the pull request. `node scripts/validate-evals.ts` fails when a reason is missing or the two numbers differ; whether a reason is a good one is for the review of the pull request.

When a case is removed or renamed, delete its entry in `evals-baseline.json` by hand in the same change. When the prompt or an assertion of a case changes, give the case a new `id` and delete the old entry, because the old result no longer describes it. No test may require a particular case to exist, so a case can always be removed.

## Running the evals

A run shows whether the skills behave as the cases say. It is voluntary, and it is up to the maintainer whether and when to do one. Only a person starts it, never an agent, and no acceptance criterion may depend on it. CI does not run the evals, since they need a login and cost money.

The evals run through Claude Code's eval runner, `claude plugin eval`. It needs Claude Code 2.1.269 or newer with plugin evals enabled (an early-access feature), and it runs on your own login: every case is a real Claude Code session plus a few judge calls, billed to your plan or API account like any other session.

`evals.json` stays the only place the cases are written. `scripts/run-evals.ts` converts them into the runner's format in a temporary `eval-cases/<timestamp>/` directory, starts `claude plugin eval` on the repository root and deletes the directory afterwards. Each eval becomes one case: the prompt as written, one judge grader per assertion, one for the expected output, and a check that the skill was invoked. The sessions get only Read, Glob, Grep and Skill. With no shell and no MCP tools they cannot reach the tracker or the VCS host, so a case states its facts in the prompt and the graders judge the steps and the decision the answer describes. A judge sees only the final reply, never the prompt, so an assertion names what it checks ("the first question asks where the Export button goes") instead of pointing back at the prompt ("the question from the pasted notes"). A case whose skill needs an observation to go on, such as a logged value or the code of a function, states that observation in the prompt; without it, an agent that follows the skill correctly stops before the step the assertion checks.

See what a run would do and cost. `--dry-run` starts nothing and works everywhere, in an agent session too:

```bash
node scripts/run-evals.ts --dry-run
```

Without a selection the script takes only the skills whose files differ from `main`, uncommitted and new files included. When no skill with evals changed, it says so and starts nothing. To choose yourself:

| Option | What runs |
|---|---|
| none | the skills whose files differ from `main` |
| `--skill issue-close` | every case of that skill; repeat the option or separate names with commas |
| `--case 'issue-close--merge-*'` | the cases whose name (`<skill>--<id>`) matches; `*` and `?` are wildcards, and the option can be repeated |
| `--all` | every case of every skill |

Every case runs once, with the plugin only. `--runs 3` repeats each case and records the median, which evens out chance. `--ablation with-without` adds a run without the plugin for each one, to measure what the plugin adds, and doubles the number of sessions.

Before it starts, and with `--dry-run`, the script prints the number of sessions and the estimated cost. The estimate adds up the costs recorded in `evals-baseline.json`; a case with no record counts as the average of the recorded ones, and the line says how many cases that is. All 73 cases, once and with the plugin, come to about $18.50 by the current records.

**In an agent session the script refuses to start a run.** It recognises the session by a variable the host sets (`CLAUDECODE`, `CURSOR_AGENT`, `CODEX_THREAD_ID` and the others in `scripts/lib/agent-session.ts`), prints the command for a person to run with its estimated cost, and exits with code 2. No option turns this off. `--dry-run` and `--results` still work there. A host that sets none of these variables is not recognised, so there the rule that an agent never starts a run has no script behind it.

Every other option goes to `claude plugin eval` unchanged, for example `--no-publish` to keep the report local, `--max-cost-usd 5`, `--model`, `--judge-model` or `--json results.json`. Granting Bash or an MCP tool (`--allow-tools Bash`, `--allow-tools 'mcp__*'`), `--mocks off`, `--allow-real-servers`, `--scaffold` and `--eval-dir` are refused, because they would let a run reach real services or bypass the converter. `--keep-cases` keeps the converted cases after the run so you can read them.

`--max-cost-usd` is checked between cases, not inside one: a case that starts below the ceiling runs to its end, so the total can pass the ceiling by the cost of one case. The case that crosses it keeps its session but skips its judge graders, so its score is not a verdict, and the cases after it do not run at all. The run then exits with code 2 and keeps the partial results. Set the ceiling to the estimate plus one case, or run fewer cases, rather than a ceiling below the estimate that ends the run early.

The first run in a directory asks whether you trust it; answer yes, or pass `--trust-plugin` when nobody can answer.

Results go to `results/<timestamp>/`: `aggregate-result.json` with the score of every case, its cost, and the Claude Code version, and `report.html` with every grader's verdict and the judge's explanation. Both `results/` and `eval-cases/` are ignored by git. A case passes when its score reaches `--threshold` (1.0 by default), so the command exits 1 as soon as one case scores below it. Read the report rather than the exit code alone.

### Recording and comparing a baseline

The baseline, `evals-baseline.json` at the repository root, keeps earlier results so a later run can show what a change did to the score and the cost. It holds, per case and arm (`with` the plugin, `without` it when the run had both), the number of runs and the median score, cost (session plus judge), turns and duration.

`--record-baseline` writes a finished run into it. Only the cases and arms that ran are replaced; every other record stays, so a run of one skill is enough to refresh that skill. Each recorded arm carries its own plugin version, Claude Code version, model and date. An older record without them takes the values at the top of the file.

```bash
node scripts/run-evals.ts --skill issue-close --runs 3 --no-publish --record-baseline
```

A run whose results say `partial` (for example one stopped by `--max-cost-usd`) is refused, and a run that errored or skipped its paid graders is left out of the medians. A case left with no verdict at all is named after a recording or a comparison, and its old record stays. Only `schemaVersion` 1 of the results file is read; any other version stops with an error, so a change in the runner cannot skew a baseline. Recording follows a run, so it is as voluntary as the run itself: a maintainer does it on a machine with a logged-in Claude Code CLI, never in CI, and commits the file.

`--compare-baseline` prints the change in score, cost and turns for each case and arm of the run, with the number of runs and the plugin version of both sides. Records of different ages can stand in one file, so read those two before the difference: one run against three says less than three against three. It only prints: the exit code stays the one of the run. `--results <dir>` records or compares an existing results directory without starting a new run, for example when `--output-dir` or `--json` put the results elsewhere:

```bash
node scripts/run-evals.ts --results results/<timestamp> --compare-baseline
```

`node scripts/validate-evals.ts` also checks the shape of `evals-baseline.json` when it exists, so CI covers it without running an eval. Token counts are not part of the baseline yet: a `schemaVersion` 1 results file has none per run.

## The diff gate

`scripts/diff-gate.ts` is run by `issue-workflow` (step 6a, in `implementation.md`) and `auto-issue-mode` before a PR leaves draft. It compares the diff `<base>...HEAD` with the approved plan and reports four kinds of finding, each with the file or command, the rule and how to clear it:

- `out-of-plan`: a changed file that no entry of the plan's **Affected Files** covers (an exact path, a `*` glob within one directory, or a directory prefix; a bare file name beside a path in the same cell is read in that path's directory).
- `risky-without-test`: a code file that adds a branch, a loop, parsing or money/security-looking names (`price`, `token`, `password`, ...) in a diff that has no test file at all.
- `check-not-run`: a backticked `check:` command of the acceptance criteria (each part of `a && b` on its own) that the session record does not show, or shows only as `pending`, `not run` or `skipped`. The record is any text passed with `--record`, normally the Criteria verification table. In a table row an escaped pipe (`\|`) also counts as a plain `|`, so a command with a pipe is found in either spelling.
- `check-manual`: a criterion whose check names no command.

It needs no network and no model. It runs in warn mode and exits 0; `--enforce` makes an out-of-plan file the user has not approved (`--approve <path>`) exit 1. Blocking stays off until the false-positive rate is known.

```bash
node scripts/diff-gate.ts main --plan plan.md --record record.md
```

The false-positive set is four merged pull requests of this repository, in `scripts/fixtures/diff-gate/` (the plan comment, the PR description as the record, and the changed files). On 117 changed files it gives one `out-of-plan` warning (an adapter the plan named by description, not by path), no `risky-without-test` warning (each PR carried tests), 4 `check-not-run` warnings out of 31 check commands (commands the descriptions did not name), and 3 `check-manual` notes. `node --test scripts/diff-gate.test.ts` pins these counts, so a rule change that moves them shows in its PR.

## Releasing

Five manifest fields carry the version, and they move together:

- `.claude-plugin/plugin.json` → `version`
- `.claude-plugin/marketplace.json` → `metadata.version`
- `.cursor-plugin/plugin.json` → `version`
- `.cursor-plugin/marketplace.json` → `metadata.version`
- `plugin.json` → `version` (the Agent Plugins v1 manifest Hermes installs, [ADR-0033](adr/0033-agent-plugins-manifest-for-hermes.md))

The Claude Code installed version comes from `.claude-plugin/plugin.json`. Bumping it is what forces Claude Code to refresh its `cache/<marketplace>/<plugin>/<version>/` copy: an unchanged number makes `/plugin update` a no-op even when `main` has moved on. The marketplace files version the marketplaces themselves and do not drive that cache. The Cursor fields and the root manifest must stay on the same string so every runtime sees one release.

Bump the version when a change reaches what the plugin loads at runtime: skills, agents, adapters, hooks, workflows, manifests. A change limited to `docs/` or to the README changes nothing an installed plugin reads, so it ships without a bump.

Every bump adds a `## <version>` section at the top of [`CHANGELOG.md`](../CHANGELOG.md): what changed for someone who uses the plugin, and an upgrade note when they have to do something. `validate-manifests.ts` fails while the manifest version has no entry there.

A merged bump is released by itself ([ADR-0041](adr/0041-a-merged-version-bump-releases-itself.md)). When the `validate-plugin` run of the merge passes, the `release` workflow creates the tag `v<version>` on the tested commit, together with the GitHub release. Its notes are the `CHANGELOG.md` entries of every version newer than the previous release. The install check at session start compares an install with the newest GitHub release, not with `main` ([ADR-0029](adr/0029-update-check-follows-releases.md)), so this is how users hear about a version.

A merge that does not raise the version releases nothing, and its `release` run ends green. When the checks of a bump fail, nothing is released either; the merge that repairs them releases the bump.

When a `release` run fails, rerun it from the Actions tab or with the GitHub CLI:

```bash
gh run rerun <run-id>
```

A version can stay unreleased, for example 0.111.4, which was merged before releases became automatic, or a bump whose failed `release` run nobody repeated. Later merges without a bump do not release it. Its notes go out with the next bump, or you start the workflow by hand from the Actions tab (**Run workflow** on `main`) or with the GitHub CLI:

```bash
gh workflow run release.yml --ref main
```

A start by hand releases the version on the newest `main` and fails when that version is already released. It also helps when GitHub refuses the tag because the workflow files on `main` have changed since the tested commit.

Preview the notes of the next release:

```bash
node scripts/release-notes.ts --after "$(gh release view --json tagName --jq .tagName)"
```

Claude Code must never see a Cursor file: it reads `hooks/hooks.json` and a root `plugin.json` by convention, whatever its manifest says, and the claude.ai marketplace sync rejects what the CLI only warns about ([ADR-0007](adr/0007-dual-runtime-packaging.md)). Cursor's hooks therefore live in `hooks/cursor.hooks.json`, named in `.cursor-plugin/plugin.json`, while `hooks/hooks.json` holds only Claude Code hooks in Claude Code's format; `validate-manifests.ts` rejects a Cursor-shaped file at that path, and a root `plugin.json` unless it is the Agent Plugins v1 manifest for Hermes ([ADR-0033](adr/0033-agent-plugins-manifest-for-hermes.md)). Each Cursor command starts with `node` ([ADR-0007](adr/0007-dual-runtime-packaging.md)): a bare `.sh` path is opened through the Windows file association, which does not connect the hook's stdin and stdout. Every hook command of both runtimes starts with `node` and the launcher `hooks/launch.cjs`, so no hook needs bash, a missing `node` is a non-blocking hook error that lets the action through, and a Node older than the minimum in `cli-dependencies.json` turns the hooks off with one line at session start instead of an error on every prompt. The sync also checks claude.ai's upload rules, which the CLI does not, and reports a breach as a warning: the plugin description is at most 500 characters (one text in all five manifests), and a skill or agent `name` or `description` holds no `<` or `>` (write `{slug}`, not `<slug>`).

CI runs the test suite on Linux and Windows on every pull request and every push to `main`. The macOS tests start only by hand, because GitHub often has no free macOS machine and cancels the job after 15 minutes. They run on an Intel Mac (`macos-26-intel`), a separate pool from the Apple Silicon machines behind `macos-latest`; run the suite locally to check Apple Silicon. A release does not need them; start them when you want them:

```bash
gh workflow run validate-plugin.yml --ref main
```

A `test-macos` job cancelled before its first step means that no machine was free, not that a test failed: run it again.

CI runs the guards below on every pull request and every push to `main`, and a bump is released only when they pass. Run them locally before you merge one.

Check that the five versions are equal and `CHANGELOG.md` has an entry for that version, that the Cursor manifest fits Cursor's schema, that nothing Cursor-only sits at Claude Code's paths, and that the claude.ai upload rules hold:

```bash
node scripts/validate-manifests.ts
```

Run `claude plugin validate`, where any warning fails (needs the Claude Code CLI):

```bash
node scripts/validate-claude-plugin.ts
```

Check that every mention of `## Platform` in a skill, agent or adapter points at `adapters/platform.md`, and that writers call `write-platform-config.ts`:

```bash
node scripts/validate-platform-references.ts
```

Check that no tracked file calls a skill of the `superpowers` or `mattpocock-skills` plugins ([ADR-0009](adr/0009-no-external-skill-references.md)):

```bash
node scripts/validate-external-references.ts
```

Check that the documentation for humans (`README.md` and the files directly in `docs/`) holds no em dash, following the plugin's documentation style:

```bash
node scripts/validate-human-docs.ts
```

Check that the vendored `yaml` library matches the recorded checksums, so the copy is not edited by hand. Refresh it with `node scripts/vendor-yaml.ts <version>`:

```bash
node scripts/validate-vendor.ts
```

Merging to `main` does not update anyone's install on its own. An installed copy is refreshed only by `/plugin marketplace update <marketplace>`, followed by `/plugin update <plugin>@<marketplace>`.
