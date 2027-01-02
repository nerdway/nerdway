# ADR-0041: A merged version bump releases itself

## Status

Accepted (2027-01-02)

## Context

[ADR-0029](0029-update-check-follows-releases.md) made the install check at
session start compare an install with the newest GitHub release, and left the
release to a maintainer who starts the `release` workflow by hand. It rejected
a release on every merged bump, because users would be warned as often as when
the check followed `main`.

In practice nobody started the workflow. The newest release stayed at 0.89.0
while `main` reached 0.111.4, so people with an old install were never told
that a newer version exists. A forgotten release is worse than a frequent
notice, and the check asks GitHub at most once in 24 hours, which limits how
often anybody sees one.

## Decision

**A version bump merged to `main` is released as soon as its checks pass.** The
`release` workflow starts after every completed `validate-plugin` run on `main`
(`workflow_run`) and goes on only when that run passed and came from a push. It
checks out, releases and tags the commit of that run, not the newest `main`.
This replaces the release by hand of ADR-0029. The install check keeps
following releases, as that ADR decided.

**A version counts as raised against the last commit that passed.** The commit
is released when its version is higher than the newest release and higher than
at the nearest earlier first-parent commit of `main` whose push run passed.
Without such an earlier commit only the newest release counts.

- A merge that leaves the version alone releases nothing and ends green.
- A bump whose checks failed is released with the merge that repairs them.
- A late run for an older commit releases nothing, because its version is not
  higher than the newest release. So it cannot take the "latest" mark either.

**A failed query is never an answer.** A `gh` or `git` call that fails, an
empty list of passed commits and a version that cannot be read stop the run
with an error. The commit of the run has just passed, so an empty list means
that the query went wrong.

**Release runs wait in one queue** (`queue: max`). By default GitHub cancels a
waiting run when a newer one arrives, and a bump could be lost.

**A start by hand stays.** It skips the question whether the version was raised
and releases the version on the newest `main`. It still fails on a version that
is already released.

**The macOS tests are not required for a release.** They start only by hand,
because GitHub often has no free macOS machine.

**The decision is a tested script.** `scripts/release-due.ts` reads git and the
list of passed commits, and `scripts/lib/release-due.ts` decides. They are
release tooling in the plugin tree, which
[ADR-0026](0026-no-maintainer-only-tooling-in-the-plugin-tree.md) otherwise
keeps out. They stay for the reason ADR-0029 gives for
`scripts/release-notes.ts`: any fork that releases needs them.

## Considered options

- **Keep the release by hand**: rejected. It was forgotten for 35 versions.
- **Compare only with the newest release**: rejected. Any merge would release
  a version that an earlier merge left unreleased, although it changes no
  version itself.
- **Compare with the direct parent**: rejected. A bump whose checks failed
  would be lost, because the merge that repairs them changes no version.
- **A release job inside `validate-plugin.yml`**: rejected. The workflow that
  also runs on pull requests would get write access, and one queue for the
  releases would delay the checks.
- **Start on the push and wait for the checks**: rejected. `workflow_run`
  gives the result of the checks without a job that polls for it.

## Consequences

- Merging a bump publishes. Reverting the commit does not take the release
  back, so the guards have to pass before the merge.
- Users see a notice more often than with releases by hand.
- 0.111.4 was on `main` before this change and is not released by it. Its notes
  are part of the next release, as are those of every version after 0.89.0.
  Somebody can also release it by hand.
- When a release run fails and the next merge has no bump, that merge counts as
  unchanged. The failed run stays red; rerunning it or starting the workflow by
  hand releases the version, and the next bump carries its notes in any case.
- GitHub may refuse the token of the workflow a tag on a commit whose workflow
  files differ from those on the default branch. The run is red then, and a
  start by hand on the newest `main` releases the version.
- A rerun of `validate-plugin` for a commit older than this change has no
  `scripts/release-due.ts`, so its release run is red and releases nothing.
- At most 100 release runs can wait. GitHub cancels the ones beyond that.
- `workflow_run` works only from the default branch, so a change to the trigger
  cannot be tried on a pull request. `scripts/release-workflow.test.ts` pins the
  shape of the file instead.
