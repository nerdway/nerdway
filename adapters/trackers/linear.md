# Tracker adapter: Linear

Selected by `tracker: linear` in the platform config. Identifiers come from
the config's `linear` block: `<KEY>` = `linear.team`, `<PROJECT>` =
`linear.project` (UUID; the project name is accepted too).

## CLI

`linearis` is the Linear CLI (npm, pure JS, JSON-only output, never
interactive).

- `--fields` takes comma-separated dot-paths and trims the JSON to exactly
  those keys. On `list` commands the result is `{nodes: [...]}`, so paths need
  the `nodes.` prefix — `--fields identifier` on a list returns `{}` with no
  error.
- `--with-comments` inlines every comment (`comments.nodes[].body`, markdown)
  into the issue JSON; linked PRs show up as comments from the GitHub sync.
  Inline images stay markdown URLs inside `description`/`body` — fetch one
  only when it matters.
- Multi-line bodies go through the flag, not stdin: `--body "$(cat body.md)"`
  and `--description "$(cat body.md)"` preserve newlines, backticks, markdown
  and Polish diacritics as-is. There is no `-` stdin sentinel, no
  `--body-file`, no `--description-file`.
- `projects list` has no `--team` filter; each returned project carries its
  owning teams, so filter on `teams.nodes[].key` client-side.
- `--status` on `issues list` requires `--team`.
- `linearis auth status` exits 0 even unauthenticated, so `auth.check` is a
  real API call.
- On create, add `--labels`, `--priority`, `--estimate` only when the user
  specified them — never invent metadata. Priority is **numeric** (`1`=urgent,
  `2`=high, `3`=medium, `4`=low); `--estimate` fails loudly on teams with
  estimates disabled.

## Issue ID

`TEAM-123` — team key, dash, number. `linearis` resolves `DEMO-123` but not
`demo-123`, so upper-case every candidate.

Linear's `branchName` is lowercase and there is no command mapping a branch
back to an issue, so `issue.resolve-from-branch` parses every
`letters-digits` fragment of the branch name as a *candidate* and keeps the
first one that actually resolves: the leftmost match of
`sprint-24-demo-456-fix` is `SPRINT-24`, and a status write could then close
somebody else's issue. If no candidate resolves, stop and ask the user for the
ID — never guess it.

## Operations

| Operation | Command | Notes |
|-----------|---------|-------|
| `auth.check` | `linearis teams list --limit 1` | exit 0 → installed and authenticated |
| `team.list` | `linearis teams list` | team keys for the user to pick from |
| `team.check` | `linearis issues list --team <KEY> --limit 1` | sanity-check that a team key exists |
| `project.list` | `linearis projects list --fields nodes.id,nodes.name,nodes.url,nodes.teams.nodes.key` | match `name` **and** the team key in `teams.nodes[].key` client-side; `id` is the project UUID |
| `project.create` | `linearis projects create "<name>" --team <KEY> --description "<one-line description>" --fields id,name,url` | take `.id` (UUID) and `.url` straight from the output |
| `issue.read` | `linearis issues read <ID> --with-comments` | state, full description and every comment in one JSON |
| `issue.read-relations` | `linearis issues read <ID> --fields identifier,title,state.name,parent,children,relations,inverseRelations` | parent, sub-issues and linked issues without the comments; run it again on the parent to reach the siblings |
| `issue.read-status` | the read recipe of the resolved strategy in `## Status strategies` | the issue's canonical phase; cheap enough to run every turn |
| `issue.read-branch` | `linearis issues read <ID> --fields identifier,title,branchName,state.name,url` | `branchName` is already safe for git |
| `issue.url` | the recipe in `## URL` | the issue link to print for the human; `<workspace>` from `project.list` when `url` is empty |
| `issue.create-branch` | `git checkout -b <branchName>` | from the current checkout, which the caller has already put on `<base>`; `<branchName>` from `issue.read-branch`; fails when the branch exists |
| `issue.resolve-from-branch` | the loop below | prints the first candidate that resolves, nothing when none does |
| `issue.list-active` | `linearis issues list --team <KEY> --project "<PROJECT>" --fields nodes.identifier,nodes.title,nodes.state.name` with the active-list recipe below | the issues whose phase is `todo`, `in-progress` or `in-review` |
| `issue.list-open` | `linearis issues list --team <KEY> --project "<PROJECT>" --fields nodes.identifier,nodes.title,nodes.state.name` with the open-list recipe below | every open issue of the project, Backlog included, in tracker order with its phase |
| `issue.list-done` | `linearis issues list --team <KEY> --project "<PROJECT>" --updated-after <SINCE> --limit 200 --fields nodes.identifier,nodes.title,nodes.url` with the done-list recipe below | the issues in phase `done` updated on or after `<SINCE>` (`YYYY-MM-DD`); completing an issue updates it |
| `issue.create` | `linearis issues create "<title>" --team <KEY> --project "<PROJECT>" --description "$(cat body.md)"` with the backlog recipe's `--status` | passed so the team default cannot override it; the JSON carries `.identifier`, no URL |
| `issue.create-child` | `linearis issues create "<title>" --team <KEY> --project "<PROJECT>" --parent-ticket <PARENT-ID> --description "$(cat body.md)"` with the backlog recipe's `--status` | the same state as `issue.create`; create the parent first and read its `.identifier` |
| `issue.add-blocked-by` | `linearis issues update <ID> --blocked-by <OTHER-ID>` | `<ID>` is blocked by `<OTHER-ID>`; a native relation shown on both issues, read back by `issue.read-relations` |
| `issue.update-description` | `linearis issues update <ID> --description "$(cat body.md)"` | replaces the whole description |
| `issue.set-status` | the write recipe of the resolved strategy in `## Status strategies` | writes a canonical phase; never `in-progress` on the agent's own initiative |
| `issue.comment` | `linearis issues discuss <ID> --body "$(cat body.md)"` | markdown body |
| `issue.relate` | `linearis issues update <ID> --relates-to <OTHER-ID>` | adds a `related` relation between two existing issues; Linear shows it on both |
| `status.list` | the default-states probe below | whether the five Linear default names exist on `<KEY>`: Backlog, Todo, In Progress, In Review, Done. `linearis` has no dedicated state-listing command; a wrong `--status` name fails |
| `label.list` | `linearis labels list --team <KEY> --limit 250 --fields nodes.name`, then `linearis labels list --scope workspace --limit 250 --fields nodes.name` | the union of both lists: the team's labels and the shared workspace labels. `--team` alone hides the workspace labels |
| `label.create` | `linearis labels create "<name>" --team <KEY>` | team-scoped label; only with the user's consent |
| `board.rights` | the rights recipe below | `{ native, label, reason }`: `native` yes when the viewer is a workspace admin or a team owner; `label` is `no` because Linear does not support the label strategy |
| `status.create` | — | every nerdway phase maps to a Linear default workflow state (Backlog, Todo, In Progress, In Review, Done); this adapter never creates states |

`issue.resolve-from-branch`:

```bash
for candidate in $(git branch --show-current | grep -oiE '[a-z]+-[0-9]+' | tr '[:lower:]' '[:upper:]'); do
  linearis issues read "$candidate" --fields identifier >/dev/null 2>&1 && { echo "$candidate"; break; }
done
```

Rights recipe for `board.rights`. Workspace admins and team owners can
edit workflow states.

```bash
linearis users list --fields nodes.email,nodes.displayName,nodes.admin,nodes.isMe
linearis teams members <KEY> --fields nodes.user.email,nodes.user.name,nodes.owner
```

A user with `isMe` (or the authenticated account, matched by email or
display name) and `admin` true → `native` yes. Else a member of `<KEY>`
with `owner` true matching that user → `native` yes. Otherwise `native`
no. Missing fields, a command failure, or no way to identify the viewer →
`native` unknown, and the skill asks.

Default-states probe for `status.list`. Print each of the five default
names that the team accepts as `--status`. A missing name is omitted
(the command fails). Never create a state.

```bash
for name in Backlog Todo "In Progress" "In Review" Done; do
  linearis issues list --team <KEY> --status "$name" --limit 1 --fields nodes.identifier >/dev/null \
    && echo "$name"
done
```

`board-setup` compares that list with the five defaults. Any name missing
→ report it and stop, no tracker write. All five present → bind the
adapter default map through `bind-statuses`.

### native

Active-list recipe — add
`--status '<map.todo>,<map.in-progress>,<map.in-review>'`.

Open-list recipe — add
`--status '<map.backlog>,<map.todo>,<map.in-progress>,<map.in-review>'`. The
phase is read from `state.name`; a state the map does not hold, such as
`Canceled`, is phase unknown and never listed.

Done-list recipe — add `--status '<map.done>'`.

Backlog recipe — add `--status '<map.backlog>'`.

### comment

Active-list recipe — keep the issues whose phase (`issue.read-status`) is
`todo`, `in-progress` or `in-review`.

Open-list recipe — keep the issues whose phase (`issue.read-status`) is
`backlog`, `todo`, `in-progress` or `in-review`.

Done-list recipe — keep the issues whose phase (`issue.read-status`) is
`done`.

Backlog recipe — add `--status 'Backlog'`.

## Children on close

The children are the `children` nodes of `issue.read-relations`; read each
one's phase with `issue.read-status`.

Linear can close children on its own: with the team setting **Sub-issue
auto-close** on (Settings → Team → Workflow, API field
`autoCloseChildIssues`), marking a parent Done marks every remaining
sub-issue Done too, including when the GitHub integration closes the parent
on a merged `Fixes <ID>`: a child can reach Done without any work when its
parent merges. The opposite setting, **Parent auto-close**,
marks a parent Done once all its sub-issues are done. Neither setting is
visible to `linearis`, so the plugin never relies on either: the close-out
reads the children before the merge.

## URL

Take the link from the issue JSON's `url` field (request it with
`--fields … ,url`). When a `linearis` release returns no `url`, build it as
`https://linear.app/<workspace>/issue/<ID>`, with the workspace slug taken
from the project's `url` (`project.list`).

## Statuses

States are the team's own **names**, not state types — `Backlog`, not
`backlog`; `In Progress`, not `started`. Spaces are fine
(`--status 'In Progress'`). A wrong name fails loudly with
`Status "X" for team ... not found`, naming nothing else — fix the name and
retry.

Default strategy and map, used when the platform config has no `statuses`
block (semantics in `adapters/statuses.md`):

```yaml
strategy: native
map:
  backlog: Backlog
  todo: Todo
  in-progress: In Progress
  in-review: In Review
  done: Done
```

## Status strategies

Linear has no open/closed flag separate from its states. `<value>` is `map[<phase>]`; the value read back is looked up in
the map.

| Strategy | Read | Write |
|----------|------|-------|
| `native` | `linearis issues read <ID> --fields identifier,title,state.name` — the value is `state.name`; exits non-zero for an ID that does not exist | `linearis issues update <ID> --status '<value>'` |
| `label` | — | — |
| `comment` | `linearis issues read <ID> --with-comments --fields identifier,title,comments.nodes.createdAt,comments.nodes.body` — sort by `createdAt`, take the newest body whose first line is `Status: <value>` | `linearis issues discuss <ID> --body "Status: <value>"` |

## Author check

`linearis` prints no creator and marks no guests. So only two kinds of author
may write: the signed-in account (`linearis auth status`, `user.id`) and the
owners of the team, who cannot be guests (`linearis teams members <KEY>`,
`owner` true). `linearis issues list --team <KEY> --project "<PROJECT>"
--creator <user id> --limit 250 --fields nodes.identifier` lists the issues of
one; a comment has `user.id`. Nobody else can be confirmed.

## Bugs

A bug is an issue with the label `Bug`. Look for it in `label.list`, which
also returns the workspace labels; when it is there, `issue.create` gets
`--labels Bug`. When it is missing, ask before running `label.create` for
it, as for any other label.
