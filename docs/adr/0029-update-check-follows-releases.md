# The update check follows releases, and a release is cut by hand

*2026-12-18.*

*Amended by [ADR-0041](0041-a-merged-version-bump-releases-itself.md) (2027-01-02): a version bump merged to `main` is released by itself once its checks pass, and a start by hand is the way back. The install check still follows releases, as described here.*

#94. The install check at session start compared the installed version
with the manifest on `main`. Every merge with a bump therefore warned
every user, the warning told the model to repeat it verbatim before
anything else, a failed fetch was retried at every session start, and no
switch turned the check off. Releases stopped at 0.89.0 while `main`
moved on to 0.92.x, so the tags said nothing about what users ran, and
nothing recorded what changed between versions short of the commit log.

**The check compares the installed version with the tag of the newest
GitHub release (`releases/latest` of the REST API) and links that
release. A failed fetch is cached for the same 24 hours as a success, and
`NERDWAY_NO_UPDATE_CHECK=1` skips the version comparison without a cache
read or a fetch. Claude Code shows the notice as a `systemMessage` and
the model's context marks it as already shown; Cursor, whose
`sessionStart` output has no channel to the user, gets the same lines as
plain context. Every version has an entry in `CHANGELOG.md`, which the
manifest guard enforces, and a maintainer releases by running the manual
`release` workflow on `main`. It creates the tag and the GitHub release
with the entries of every version since the previous release.**

This replaces the comparison with `main` and the uncached failure that
`docs/ARCHITECTURE.md` described since 2026-10-11.

## Considered Options

- **Keep comparing with `main`** - rejected: a bump is a merge, not a
  release, and users were told to update several times a day.
- **A release on every merged bump** - rejected: it warns users as often
  as following `main` did.
- **A documented `gh release create` command without a workflow** -
  rejected: the notes and the tag would be assembled by hand each time,
  and a forgotten guard would release a version without a changelog entry.
- **A manual `workflow_dispatch` release** - chosen: one action, the
  guard runs first, and the notes come from the same file the guard
  checks.
- **The redirect of the `releases/latest` page or the tag list as the
  source** - rejected: the redirect has to be parsed from a header, and
  the tag list includes tags that were never released.
- **Show the notice only on request, in `/nerdway-setup`** - rejected for
  now: neither runtime tells users about third-party plugin updates, and
  the off switch serves those who do not want the notice.

## Consequences

- The cache file is `release-version.json`; an older `main-version.json`
  is no longer read. `NERDWAY_RELEASE_VERSION` replaces
  `NERDWAY_MAIN_VERSION` for the manual run of the check.
- A short outage of the API silences the check for a day. A missed day
  delays a notice and never produces a false one.
- `scripts/release-notes.ts` is release tooling in the plugin tree, which
  ADR-0026 otherwise keeps out. It stays because it is a thin reader over
  `scripts/lib/changelog.ts`, the same code the contributor-facing
  manifest guard runs, and because any fork that releases needs it.
- A bump without a `CHANGELOG.md` entry fails CI, so parallel pull
  requests that take the same version collide there instead of on a tag.
- Until the first release after this change, the newest release is
  0.89.0 and no install is told to update.
