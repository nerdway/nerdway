# VCS adapter: GitLab

Selected by `vcs: gitlab` in the platform config. Identifiers come from the
config's `gitlab` block (`group`, `project`).

## CLI

`glab` is the GitLab CLI. Every MR command runs against the MR of the current
branch.

An operation whose command is `—` is not available on GitLab in this plugin
version: stop and report it — never substitute another platform's command.

## Detection

Used only when no platform config exists: read `git remote get-url origin`.

- Host contains `gitlab` → GitLab.
- Host contains `github.com` → GitHub (`adapters/vcs/github.md`).
- Host `dev.azure.com`, `ssh.dev.azure.com`, `*.visualstudio.com` or
  `vs-ssh.visualstudio.com` → Azure DevOps (`adapters/vcs/ado.md`).
- Ambiguous → fall back to whichever CLI is installed (`command -v gh` /
  `command -v glab` / `command -v az`). If the needed CLI is missing, stop and
  report.

## Operations

| Operation | Command | Notes |
|-----------|---------|-------|
| `auth.check` | `glab auth status` | not authenticated → stop with "Run `glab auth login` and re-run." |
| `repo.view` | `—` | project bootstrap supports GitHub only |
| `repo.create` | `—` | project bootstrap supports GitHub only |
| `repo.default-branch` | `glab repo view --output json` | `default_branch` is the project's default branch; read-only. Not run (same reason as `pr.review-comments`) |
| `pr.create-draft` | `glab mr create --draft --yes --target-branch <base> --title "<ID>: <title>" --description "<body>"` | `<base>` from `## Base branch` in `adapters/platform.md`; body per `## Magic words` |
| `pr.view` | `glab mr view --output json` | the MR's `title` and `description`; read-only |
| `pr.diff` | `glab mr diff` | the MR's diff; read-only |
| `pr.review-comments` | `glab mr note list --type diff -F json` | diff threads of the current MR. Thread id is `id`. Author `notes[].author.username`, text `notes[].body`, place `notes[].position.new_path` and `notes[].position.new_line`. Not run: glab 1.99.0 is installed and its `--help` shows these flags, but the CLI is unauthenticated (401) and this machine has no GitLab project. The CLI marks `mr note` experimental |
| `pr.review-reply` | `glab mr note create --reply <id> -m "$(cat <file>)"` | write the reply paragraph to `<file>` first. The shell inserts the file and does not rescan it, so `$(...)` and backticks in the reply stay data. `<id>` is the discussion id from the list, full or a unique prefix of at least 8 characters. No resolve flag. Not run against a GitLab project (same reason as `pr.review-comments`). The quoting was checked locally: `$(cat <file>)` printed a file that contained `$(echo pwned)` as text |
| `pr.edit-body` | `glab mr update --description "$(cat <file>)"` | replaces the whole description of the current MR with `<file>`; write the description to `<file>` first. The shell inserts the file and does not rescan it, so `$(...)` and backticks in it stay data. GitLab limits a description to 1048576 characters. Not run against a GitLab project (same reason as `pr.review-comments`) |
| `pr.comment` | `glab mr note create -m "$(cat <file>)"` | a comment on the current MR, outside any diff thread; write the text to `<file>` first, quoting as in `pr.edit-body`. Same 1048576-character limit. Not run against a GitLab project (same reason as `pr.review-comments`) |
| `pr.list-merged` | `glab mr list --merged --per-page 5` | the last merged MRs; read-only |
| `pr.view-base` | `glab mr view --output json` | read **before** merging: `target_branch` is the branch to switch to afterwards, `draft` the draft flag |
| `pr.mark-ready` | `glab mr update --ready` | only when `draft` is `true` — `glab mr merge` refuses a draft MR (exit 1) |
| `pr.merge` | the row of `pr.merge_method` in `## Merge methods` | a project that refuses the method → stop and name `pr.merge_method`; never retry with another method |

## Merge methods

`pr.merge` runs the row of `pr.merge_method` (absent: `merge`). On `—`, stop
before the merge and name the key.

| Method | Command | Notes |
|--------|---------|-------|
| `merge` | `glab mr merge --yes` | no method flag: the project's merge-method setting decides (merge commit, or fast-forward) |
| `squash` | `glab mr merge --yes --squash` | one commit; GitLab's default squash message is the MR title. Not run (same reason as `pr.review-comments`) |
| `rebase` | `—` | unproven that the empty start commit, a rebase's only trace, survives |

## Magic words

The MR description starts with the line `Fixes <ID>` (one line per issue if
the MR closes several), then a blank line, then the summary:

```
Fixes <ID>

<one-paragraph summary>
```

There is no Linear↔GitHub-style auto-close on GitLab, so with a Linear
tracker the close-out sets the issue to Done explicitly.

With `tracker: gitlab` the ID is the GitLab one: `Fixes #123` for an issue in
the same project, `Fixes group/project#123` for an issue in another project.
GitLab closes the issue itself (`Fixes`, `Closes` and `Resolves` behave the
same), but only when the MR merges into the project's **default branch** and
the project has automatic issue closing enabled; the close-out writes `done`
anyway, and closing an already closed issue succeeds.

The non-closing form is `Refs <ID>`: GitLab links the issue and does not close
it at merge. `issue-close` switches the line from `Fixes <ID>` to `Refs <ID>`
before merging when the personal guide is still pending; the rest of the
description stays as it is (`node scripts/pr-body-state.ts --refs`).

## URL

`glab mr create` prints the MR URL.
