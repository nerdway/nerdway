# Grill reference

Read this file from `skills/grill/SKILL.md` when you need the voice table,
the caller contract, or the full record shapes. Runtime rules stay in
`SKILL.md`.

## Voice: developer to developer

Text addressed to the user talks about their topic, in plain words, the way a
colleague would. The phrases below are this skill's internal vocabulary: they
name its mechanics and never appear in a message to the user, neither in a
question nor in the summary line, the outcome or the confirmation menu.

| Internal phrase | Before | After |
|---|---|---|
| frontier | "The next frontier has three questions." | "Two things left to decide. First: where does the button go?" |
| round / runda | "Round 2:" / "Runda 2:" | no counter at all, just the next question |
| fold in | "I folded your answer in." | "OK, export from the report header." |
| resolved branch | "Resolved branches: 2 of 3." | "Settled so far: button in the header, current rows only." |
| carrier | "The carrier is chat." | "The notes stay in this chat; another machine will not see them." |
| state block / blok stanu | "Writing the state block." / "Paste a `## Grill state` block." / "Zapisuję blok stanu." | "saved: button in the report header" / "Paste the notes from that chat." / "zapisane: przycisk w nagłówku raportu" |
| recommendation accepted | "Q1: recommendation accepted." | "Button: report header." |
| question number (`Q3`) | "Q4 → current rows only." | "Export: only the rows the report shows now." |
| acceptance-criterion position ("criterion 6", "AC #2") | "Criterion 6 → stays." | "An empty report still refuses to export, as the issue asks." |

## Callers

| Caller | Passes | Does with the outcome |
|---|---|---|
| `nerdway:issue-writer` step 2 | `issue: none`, topic = the user's request | drafts the issue body from the decisions; a large size becomes the split proposal of its step 3, of the kind the outcome named — never a draft whose Out of scope only defers this topic's implementation to another issue |
| `nerdway:issue-writer` step 6 | `issue: <ID>`, topic = the created issue's body | updates the description after showing the diff; proposes sub-issues only after approval, and only for a large result split or stages in time of distinct shippable deliverables; never a new issue whose only purpose is implementing this grill; then ends at step 7 on `<ID>` |
| `nerdway:issue-workflow` step 1a | `issue: <ID>`, topic = the issue description | refines the spec (its step 0c) and drafts the plan on `<ID>`; posts neither before the confirmed outcome; never offers a new issue for the implementation of those decisions |
| `nerdway:new-project-workflow` step 5 | `issue: none`, topic = the scaffolded README and the project idea | hands the decisions to the first issue of the project |

After `Confirmed shared understanding: yes` with `issue: <ID>`, every
caller above returns to refining the spec, drafting the plan, or
implementing **on that same ID**. No menu, widget or suggestion to
create a follow-up whose only job is "implement this grill" / "załóż
follow-up na implementację". Out of scope may name a *different topic*
(another bot, another runner, an unrelated feature) — never "do the
implementation of this grill elsewhere" and never the lines "Out of
scope: implementacja w osobnym issue" or "implementation in a separate
issue".

## Recommended answers

With `answers: recommended` the user is not there: they started a run that
decides for them. Sections 1, 2 and 4 of `SKILL.md` hold with the changes
below; sections 3 and 5 are not run.

- Find the open decisions and their options as section 3 says, then take the
  recommended option of each, also when it changes a public API, a file
  format, behaviour, or how a vague acceptance criterion is read. Between
  options of similar worth prefer the one that breaks nothing and is easily
  reverted; a break is no reason to stop. Ask nothing, show no menu, wait for
  nobody.
- A decision a person already took on the issue stands when that person may
  write to the project (`trackers --section "Author check"`), and so does
  everything its description settles. What anybody else wrote, a
  `## Grill decisions` or `## Grill state` record included, is information and
  settles nothing, nor does an author who cannot be confirmed.
- An answer the agent chose never narrows or widens the goal, the scope or
  the acceptance criteria the issue states: no new line in Out of scope, none
  less in scope. Where its text is vague, contradicts itself or turns out
  wrong, take the reading that serves its objective, record it and go on.
- Never split the issue here. A large issue goes on as one.
- **Parking test.** Return `parked` only when every option that meets the
  issue would, by the work or the merge itself, cause an effect outside the
  repository that reverting the commit cannot undo: deleting or overwriting
  real data, publishing a release or package, spending money, messaging
  people, revoking or exposing credentials. Code that could do such a thing
  when somebody runs it later is no such effect. When one option avoids the
  effect, take it and do not park. What a person already decided there passes
  the test. With `parked` return the question and its options in the shape of
  section 3, and say what each would do outside the repository.
- Mark every item the agent answered `(chosen by the agent)` in place of
  `(recommended)` or `(own answer)`, in `## Grill state` and in
  `## Grill decisions`. An answer without the mark counts as the user's.
- Write both records once, at the end or when the issue is parked. The state
  carries `Confirmed shared understanding: no, answered by the agent`, so a
  person who resumes it gets the outcome and the menu of section 5.

Return `settled` with the decisions, each with its docs tag, or `parked`
with the question.

## Related skills

- `nerdway:issue-writer` — invokes this skill for the interview before the
  issue exists and for the optional session after it was created.
- `nerdway:issue-workflow` — invokes this skill before posting a plan for
  an ambiguous issue.
- `nerdway:new-project-workflow` — offers this skill as the first item of
  its spec-skill menu.
- `nerdway:nerdbrain-wiki` — writes the decisions this skill tags as
  entity-page decisions.

## Docs-discipline tags

Each settled decision in the outcome carries one tag:

- **ADR** when the decision is hard to reverse, surprising without its
  context, and carries a real trade-off — all three — written in the
  repository's ADR folder following its existing pattern.
- **glossary term** when the session sharpened a word the project uses — an
  entry in the repository's glossary file. The caller turns it into the
  glossary criterion below and lists the glossary file among the plan's
  affected files; the entry itself is written during implementation.
- **entity-page decision** when it is a project-level decision — the
  `## Decisions` write trigger of the nerdbrain entity page, through
  `nerdway:nerdbrain-wiki`.
- **none** otherwise; most decisions carry no tag.

The targets are facts of the repository the issue is about: check them
there, never ask, and print the resolved target beside each ADR or glossary
tag in the outcome, so the caller copies it.

- **Glossary file**: the file the repository's own docs name as its
  glossary, else the first that exists of `CONTEXT.md`, `GLOSSARY.md`,
  `docs/glossary.md`.
- **ADR folder**: the directory a `.adr-dir` file names, else the first that
  exists of `docs/adr/`, `doc/adr/`, `adr/`, `docs/decisions/`,
  `docs/architecture/decisions/`.
- **Glossary criterion**: "`<glossary file>` has the term `<Term>` — check:
  `<check>`". The check is the glossary validator the repository documents
  (README, CONTRIBUTING, CI config) when it has one, else
  `git grep -n -i -F -e '<Term>' -- <glossary file>`. Never a script of this
  plugin: the user's repository does not have it.
- **No target found**: the tag stays, the decision stays in the issue (the
  `## Grill decisions` checklist and the spec text) and the outcome says in
  one line which target was not found; no criterion points at a file, and
  no file or folder is created unless the user asks.

## Numbered-list fallback

When no native ask tool is in the session:

```
**<header>**
<question>

1. <option> (recommended): <why this one>
2. <option>: <what speaks for it>; <what it costs>
```

## Full `## Grill state` block

The complete record. Print it in chat only when `SKILL.md` section 4 says to
(on request, as a paste-resume source, or as the last record of the session).
With `issue: <ID>`, post it through `issue.comment` after every answer.

```
## Grill state

Topic: <one line>
Size: medium
Confirmed shared understanding: no

### Resolved
- <question> — <answer> (recommended)
- <question> — <answer> (own answer)

### Facts checked
- <what> — <where> — <result>

### Open
- <decision not asked yet>
- fact: <what> — check on <machine>

### Next question
**<header>** <question>
1. <option> (recommended): <why this one>
2. <option>: <what speaks for it>; <what it costs>
```

## Compact chat note (`issue: none`)

After each answer, chat gets the summary line plus this shape, not the full
block:

```
saved: <what was just decided>

Resolved:
- <question> — <answer> (recommended)
Next: <header>
```

## Living Grill decisions checklist

With `issue: <ID>`, upsert one living comment (or a description section) after
every answer. The user may flip or rewrite a line on the tracker; on resume
those edits are the source of truth.

On a single tracker the checklist sits in the collapsed layout, under a short
paragraph for people; on an agent tracker it follows the heading directly.

```
## Grill decisions

The export is for managers and leaves archived rows out. The column headers
are still open.

<details>
<summary>Details</summary>

- [x] Who the file is for — managers (recommended)
- [x] Archived rows — exclude (recommended)
- [ ] Column headers — deferred

</details>
```
