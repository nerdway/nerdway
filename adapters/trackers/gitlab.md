# Tracker adapter: GitLab Issues

Selected by `tracker: gitlab` in the platform config. Identifiers come from
the config's `gitlab` block and the checkout:

- `<HOST>` — the host of `git remote get-url origin` when it contains
  `gitlab` (a self-managed instance), otherwise `gitlab.com`.
- `<CODE_PROJECT>` — `gitlab.group/gitlab.project` (subgroups stay in
  `group`), the project the code and MRs live in.
- `<PROJECT>` — the project holding the issue: `<CODE_PROJECT>` for `#123`,
  the named one for `group/project#123` (see `## Issue ID`).
- `<REPO>` — `<HOST>/<PROJECT>`, the value of every `-R`.
- `<ENC>`, `<CODE_ENC>` — `<PROJECT>` and `<CODE_PROJECT>` with every `/`
  written `%2F`, for `glab api` paths.
- `<n>` — the issue number (IID) without `#`.

The project is the container, so `team.*` and `project.*` are `—`. Epics
and iterations are not used. Issue boards are label lists: `board-setup`
may add a list per `status::*` label; the status strategy stays `label`.

## CLI

`glab` is the GitLab CLI. Pass `-R <REPO>` on every `glab issue` and
`glab label` command and `--hostname <HOST>` on every `glab api` call, so the
result never depends on the checkout's remote — `glab api` has no `-R` and
otherwise resolves `:fullpath` and the host from the current directory. Never
use `--force` or confirmation-bypassing flags other than `--yes` on
`glab issue create`.

- `glab api` has **no `--jq` flag** (unlike `gh api`); pipe its output
  through `jq`.
- `glab issue create` prints the new issue URL as its last line; the number is
  its last path segment. gitlab.com URLs read `/-/work_items/<n>`; older
  self-managed instances print `/-/issues/<n>`.
- Multi-line bodies go through `--description-file body.md` (`glab issue
  create`, `glab issue update`) and `--message "$(cat body.md)"` (`glab issue
  note`, which has no file flag); newlines, backticks, markdown and Polish
  diacritics survive as-is.
- `glab issue view <n> --output json` carries `iid`, `title`, `description`,
  `state` (`opened` or `closed`), `labels` (names) and `web_url`. A number
  that is not an issue fails with `404 Not Found`, exit 1. MR numbers are a
  separate sequence, so an issue number never resolves to an MR.
- `glab issue view -c` returns at most 20 notes (in `Notes`). Notes are read
  through `glab api "projects/<ENC>/issues/<n>/notes?…" --paginate`, which
  follows every page and prints one merged JSON array. Each note carries
  `system` (`true` for GitLab's own activity lines), `created_at`,
  `author.id`, `author.username` and `body`.
- **Adding a label that does not exist creates it** — `glab issue update
  --label` and `glab issue create --label` both exit 0 and add the label to
  the project. Every label write first checks the name against
  `label.list`, so a label never appears without the user's consent.
- `glab issue close` / `glab issue reopen` on an issue already in that state
  exit 0.
- `glab label create` fails with HTTP 409 `Label already exists`, exit 1.
- `glab issue create --linked-issues <p>` **creates the issue before linking
  it**: when the link fails (unknown `<p>`: `404 Not Found`, exit 1) the issue
  already exists, no URL is printed, and a recovery file is written under
  `glab-cli/recover/`. `issue.create-child` therefore reads the parent first.
- Token scopes: the token from `glab auth login` needs `api` (issue, label
  and note writes, `glab api`) and `write_repository` (push).

### label

- `glab issue update --unlabel <name>` is a no-op (exit 0) for a label the
  issue does not carry and for a label that does not exist. `--unlabel` and
  `--label` combine in one call.
- `status::` labels are **not** mutually exclusive on the Free tier: an issue
  can carry `status::todo` and `status::in-progress` at once. Scoped-label
  exclusivity is a Premium feature, so a status write removes the other mapped
  labels itself.
- `glab issue list --label a --label b` means **a and b** and there is no OR;
  `issue.list-active` lists open issues and filters labels in `jq`.

## Issue ID

Recognised only when the platform config says `tracker: gitlab` — elsewhere
`#123` is just a number in prose.

- `#123` — an issue in `<CODE_PROJECT>`; `<PROJECT>` = `<CODE_PROJECT>`.
- `group/project#123` — an issue in another project on the same host;
  `<PROJECT>` = `group/project`. The branch and the MR still go to
  `<CODE_PROJECT>`.
- `!123` is a merge request, never an issue ID.

The ID is written `#123` (or `group/project#123`) wherever a skill writes
`<ID>` — MR titles, commit messages, the `Fixes <ID>` magic word.

`issue.resolve-from-branch` reads the leading number of the branch name
(`123-some-title`), the shape `issue.read-branch` produces and GitLab's own
default branch template (`%{id}-%{title}`), and keeps it only when it
resolves to an issue in `<CODE_PROJECT>`. A branch with no leading number
resolves to nothing: stop and ask the user for the ID — never guess it.

## Operations

| Operation | Command | Notes |
|-----------|---------|-------|
| `auth.check` | `glab auth status --hostname <HOST>` | exit 0 → installed and authenticated on `<HOST>`; scopes in `## CLI` |
| `team.list` | — | the project is the container; no team to pick |
| `team.check` | — | the project is the container; no team to pick |
| `project.list` | — | the project is the container, taken from the `gitlab` block |
| `project.create` | — | the project is the container, taken from the `gitlab` block |
| `issue.read` | `glab issue view <n> -R <REPO> --output json`, then the notes recipe below | state, labels, full description, then every note; an issue's JSON plus the note array |
| `issue.read-relations` | `glab issue view <n> -R <REPO> --output json`, then the relations recipe below | parent, children, blockers and other linked issues, told apart by the `Parent: #<n>` first line and the link type |
| `issue.read-status` | the read recipe of the resolved strategy in `## Status strategies` | the issue's canonical phase; cheap enough to run every turn |
| `issue.read-branch` | `glab issue view <n> -R <REPO> --output json`, then the branch-name recipe below | `<ID>` = `#<n>` (or `group/project#<n>`), `<title>`, `<url>` = `web_url`, `<branchName>` |
| `issue.url` | the recipe in `## URL` | the issue link to print for the human; `web_url` from any issue JSON already read, else built |
| `issue.create-branch` | the create-branch recipe below | from the current checkout, which the caller has already put on `<base>`; stops when `<branchName>` exists locally or on `origin` |
| `issue.resolve-from-branch` | the loop below | prints `#<n>`, nothing when the branch carries no issue number |
| `issue.list-active` | the active-list recipe below | open issues in `<CODE_PROJECT>` whose phase is `todo`, `in-progress` or `in-review` |
| `issue.list-open` | the open-list recipe below | every open issue in `<CODE_PROJECT>`, Backlog included, with its phase; a value the map does not hold is phase unknown and that issue is dropped |
| `issue.list-done` | the done-list recipe below | issues in `<CODE_PROJECT>` in phase `done` updated on or after `<SINCE>` (`YYYY-MM-DD`); closing and a note both count as an update |
| `issue.create` | `glab issue create -R <HOST>/<CODE_PROJECT> --title "<title>" --description-file body.md --yes` | `<ID>` = `#` + the last segment of the printed URL; the backlog recipe below gives the new issue its phase |
| `issue.create-child` | `glab issue view <PARENT-n> -R <HOST>/<CODE_PROJECT> --output json` (must succeed), then `glab issue create -R <HOST>/<CODE_PROJECT> --title "<title>" --description-file body.md --linked-issues <PARENT-n> --link-type relates_to --yes` | `body.md` starts with the line `Parent: #<PARENT-n>`, then a blank line; create the parent first; the backlog recipe below gives the new issue its phase |
| `issue.add-blocked-by` | `glab api --hostname <HOST> --method POST "projects/<ENC>/issues/<n>/links" -f target_project_id=<ENC> -f target_issue_iid=<m> -f link_type=is_blocked_by` | `#<n>` is blocked by `#<m>`; blocking links need GitLab Premium. When the call fails with a licence error (GitLab Free), the documented equivalent is the same call with `link_type=relates_to`, then `issue.comment` on `#<n>` with the body `Blocked by #<m>` |
| `issue.update-description` | `glab issue update <n> -R <REPO> --description-file body.md` | replaces the whole description; keep a child's `Parent:` first line |
| `issue.set-status` | the write recipe of the resolved strategy in `## Status strategies` | writes a canonical phase; never `in-progress` on the agent's own initiative |
| `issue.comment` | `glab issue note <n> -R <REPO> --message "$(cat body.md)"` | markdown body; prints the note URL |
| `issue.relate` | `glab api --hostname <HOST> --method POST "projects/<ENC>/issues/<n>/links" -f target_project_id=<ENC> -f target_issue_iid=<m> -f link_type=relates_to` | a `relates_to` link, available on GitLab Free and shown on both issues; `<m>` is the other issue's IID, and `target_project_id` takes the other project's URL-encoded path when it lives elsewhere. Not run live; it follows the issue links API |
| `status.list` | — | GitLab issues have only opened/closed; phases live in labels or marker comments |
| `label.list` | `glab api --hostname <HOST> "projects/<ENC>/labels?per_page=100" --paginate` | the project's labels with those inherited from its groups; names in `.[].name` |
| `label.create` | `glab label create -R <HOST>/<CODE_PROJECT> --name "<name>"` | only with the user's consent; HTTP 409, exit 1 when it already exists |
| `board.rights` | the rights recipe below | `{ native, label, reason }`: compare the current user's project access level with GitLab's documented thresholds — board lists (Planner, 15) and labels (Reporter, 20) |
| `status.create` | the board-list recipe below | `label.create` for each missing `status::*` label, then a board list per label via `glab api`. Strategy stays `label`. Only with the user's consent |

Sub-issues: GitLab Free has no parent/child relation between issues (epics
and child tasks are Premium or work-item-only), so a child is an ordinary
issue linked `relates_to` to its parent, whose description starts with the
line `Parent: #<PARENT-n>`. The link is symmetric; the `Parent:` line is what
tells the parent from a sibling. A child whose `Parent:` line was removed by
hand still shows as a linked issue, without the parent role.

Notes recipe for `issue.read` (newest first):

```bash
glab api --hostname <HOST> "projects/<ENC>/issues/<n>/notes?sort=desc&order_by=created_at&per_page=100" --paginate \
  | jq '[.[] | select(.system | not) | {id, created_at, author: .author.username, author_id: .author.id, body}]'
```

Relations recipe for `issue.read-relations` — each linked issue with its role
towards `<n>`: `parent` when `<n>`'s own description starts with
`Parent: #<iid>`, `child` when the linked issue's description starts with
`Parent: #<n>`, `blocked-by` and `blocks` from the `link_type` of a blocking
link (GitLab Premium), `related` otherwise. On GitLab Free a blocker shows as
`related`, and the `Blocked by #<m>` comment from `issue.add-blocked-by`
tells it apart. Run it again on the parent to reach the
siblings:

```bash
parent=$(glab issue view <n> -R <REPO> --output json | jq -r '.description // "" | split("\n")[0] | capture("^Parent: #(?<p>[0-9]+)$").p // ""')
glab api --hostname <HOST> "projects/<ENC>/issues/<n>/links" \
  | jq --arg n "<n>" --arg parent "$parent" '[.[] | {iid, title, state, ref: .references.full, link_type,
      role: (if (.iid | tostring) == $parent then "parent"
             elif ((.description // "") | split("\n")[0]) == ("Parent: #" + $n) then "child"
             elif .link_type == "is_blocked_by" then "blocked-by"
             elif .link_type == "blocks" then "blocks"
             else "related" end)}]'
```

Branch-name recipe for `issue.read-branch` — the ASCII name `<n>-<title
slug>`, at most 50 slug characters; the same title always yields the same
name:

```bash
node -e 'const [n,t]=process.argv.slice(1);const s=t.normalize("NFKD").replace(/[̀-ͯ]/g,"").replace(/[łŁ]/g,"l").replace(/[đĐ]/g,"d").replace(/[øØ]/g,"o").toLowerCase().replace(/[^a-z0-9]+/g,"-").slice(0,50).replace(/^-+|-+$/g,"");console.log(s?`${n}-${s}`:n)' "<n>" "<title>"
```

Create-branch recipe for `issue.create-branch`:

```bash
if git show-ref --verify --quiet "refs/heads/<branchName>" || git ls-remote --exit-code --heads origin "<branchName>" >/dev/null; then
  echo "branch <branchName> already exists" >&2; exit 1
fi
git checkout -b "<branchName>"
```

`issue.resolve-from-branch`:

```bash
n=$(git branch --show-current | grep -oE '^[0-9]+')
[ -n "$n" ] && glab issue view "$n" -R <HOST>/<CODE_PROJECT> --output json >/dev/null 2>&1 && echo "#$n"
```

Rights recipe for `board.rights`. The project JSON carries the current
user's access. GitLab documents Planner (15) and above for creating board
lists, Reporter (20) and above for creating labels (Guest 10, Planner 15,
Reporter 20, Developer 30, Maintainer 40, Owner 50).

```bash
glab api --hostname <HOST> "projects/<ENC>" \
  | jq '[.permissions.project_access.access_level, .permissions.group_access.access_level] | map(select(. != null)) | max // 0'
```

`>= 15` → `native` yes (board lists); `>= 20` → `label` yes; below 15 →
both no; a 401/403 or missing `permissions` → `unknown`.

Board-list recipe for `status.create` — only with the user's consent. For
each missing `status::*` label run `label.create`, then add a list on the
project's issue board. Strategy stays `label`. HTTP 403 → drop one cascade
level and ask again.

```bash
glab api --hostname <HOST> "projects/<ENC>/boards"
board_id=$(glab api --hostname <HOST> "projects/<ENC>/boards" | jq -r '.[0].id')
label_id=$(glab api --hostname <HOST> "projects/<ENC>/labels?search=<name>" --paginate \
  | jq -r --arg n "<name>" '.[] | select(.name == $n) | .id')
glab api --hostname <HOST> --method POST "projects/<ENC>/boards/${board_id}/lists" -f label_id="$label_id"
```

No board → ask which board to create a list on, or skip lists and keep
labels only. Several boards → ask which one.

### label

Active-list recipe:

```bash
glab api --hostname <HOST> "projects/<CODE_ENC>/issues?state=opened&per_page=100" --paginate \
  | jq '[.[] | select(any(.labels[]; . == "<map.todo>" or . == "<map.in-progress>" or . == "<map.in-review>")) | {iid, title, labels, web_url}]'
```

Open-list recipe — in tracker order; as in `issue.read-status`, the value is
the mapped name among `labels`, none → `open`:

```bash
glab api --hostname <HOST> "projects/<CODE_ENC>/issues?state=opened&per_page=100" --paginate \
  | jq '[.[] | {iid, title, author_id: .author.id, labels, web_url}]'
```

Done-list recipe — a closed issue is `done`:

```bash
glab api --hostname <HOST> "projects/<CODE_ENC>/issues?state=closed&updated_after=<SINCE>T00:00:00Z&per_page=100" --paginate \
  | jq '[.[] | {iid, title, web_url}]'
```

Backlog recipe — add `--label '<map.backlog>'` to the create command, unless
that value is `open` or missing from `label.list`.

### comment

Active-list recipe — keep the issues whose phase (`issue.read-status`) is
`todo`, `in-progress` or `in-review`:

```bash
glab api --hostname <HOST> "projects/<CODE_ENC>/issues?state=opened&per_page=100" --paginate \
  | jq '[.[] | {iid, title, author_id: .author.id, web_url}]'
```

Open-list recipe — the active-list recipe, keeping the issues whose phase is
`backlog`, `todo`, `in-progress` or `in-review`.

Done-list recipe — keep the issues whose phase (`issue.read-status`) is
`done`:

```bash
glab api --hostname <HOST> "projects/<CODE_ENC>/issues?updated_after=<SINCE>T00:00:00Z&per_page=100" --paginate \
  | jq '[.[] | {iid, title, web_url}]'
```

Backlog recipe — nothing to add: an issue without a marker reads as `backlog`.

## Children on close

The children are the linked issues whose role in `issue.read-relations` is
`child` (their description starts with `Parent: #<n>`); read each one's
phase with `issue.read-status`.

On GitLab Free a child is an ordinary linked issue, so closing the parent, by
hand or through `Fixes #<n>` on a merged MR, changes no child: the closing
pattern closes only the issues it names.

## URL

Take the link from the issue JSON's `web_url` field. Without it, build
`https://<HOST>/<PROJECT>/-/issues/<n>` — gitlab.com serves it as well as
the `/-/work_items/<n>` form its API returns.

## Statuses

GitLab issues are only opened or closed, so the default strategy is `label`:
one `status::<phase>` label per middle phase, `open` for `backlog` and
`closed` for `done` — an MR merged into the default branch with
`Fixes #<n>` closes the issue and so lands on `done` with no label write. The
three labels do not exist in a new project; `board-setup` creates them with
the user's consent, and can also add a board list per label. The status
strategy stays `label`: GitLab board columns are label lists, not a separate
state field.

Default strategy and map, used when the platform config has no `statuses`
block (semantics in `adapters/statuses.md`):

```yaml
strategy: label
map:
  backlog: open
  todo: status::todo
  in-progress: status::in-progress
  in-review: status::in-review
  done: closed
```

## Status strategies

GitLab issues carry no state field beyond opened/closed. `<value>` is
`map[<phase>]`; the value read back is looked up in the map, following the
rules of `adapters/statuses.md`.

| Strategy | Read | Write |
|----------|------|-------|
| `native` | — | — |
| `label` | `glab issue view <n> -R <REPO> --output json` — `state` `closed` → value `closed`; `opened` → the mapped names among `labels`, none → `open` | `closed` → `glab issue close <n> -R <REPO>`; a label `<value>` (not `open`) missing from `label.list` → stop: "label `<value>` does not exist — run `/board-setup`"; otherwise `glab issue update <n> -R <REPO> --unlabel '<mapped label on the issue>'` once per other mapped label the read found, plus `--label '<value>'` unless `<value>` is `open` (skip the update when neither applies), then `glab issue reopen <n> -R <REPO>` when the read found `closed` |
| `comment` | the notes recipe of `issue.read`, then `### comment` below | `glab issue note <n> -R <REPO> --message "Status: <value>"` |

### comment

Walk the notes newest first, keep those whose first line is `Status: <value>`
and take the first whose author may write (`## Author check`); a failed check
→ stop, phase unknown. No marker left → `backlog`.

## Author check

Anyone who can see an issue can comment on it, and on a public project any
signed-in user can open one. Whether an `author_id` (`author.id` in the issue
JSON) may write to `<PROJECT>`, one call per author:

```bash
glab api --hostname <HOST> "projects/<ENC>/members/all/<author_id>" | jq .access_level
```

Inherited group members are included. 30 (Developer) or more may write: Guest,
Planner and Reporter can comment but not push. HTTP 404 is no member and
may not; any other failure (401, 403) means the caller can check nobody.

Planner and Reporter edit anybody's issue, so the last editors of title
and description count like its author; one call per issue:

```bash
glab api --hostname <HOST> graphql -f query='{namespace(fullPath:"<PROJECT>"){workItem(iid:"<n>"){widgets(onlyTypes:[DESCRIPTION,NOTES]){...on WorkItemWidgetDescription{edited lastEditedBy{id}} ...on WorkItemWidgetNotes{discussions(filter:ONLY_ACTIVITY,sort:CREATED_DESC,first:100){nodes{notes{nodes{author{id} systemNoteMetadata{action}}}}}}}}}}' \
  | jq '.data.namespace.workItem.widgets | [.[] | select(.edited).lastEditedBy.id] + [[.[].discussions.nodes[]?.notes.nodes[] | select(.systemNoteMetadata.action == "title")][:1][].author.id]'
```

`[]`: never edited; an ID ends in the `author_id`. `null` or an error cannot
be confirmed.

## Bugs

A bug is an issue with the label `bug`. GitLab creates no default labels, so
look for it in `label.list` (group labels included); when it is there,
`issue.create` gets `--label bug`. When it is missing, ask before running
`label.create` for it.
