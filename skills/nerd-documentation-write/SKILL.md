---
name: nerd-documentation-write
description: >-
  Optional style rules for tutorials, READMEs and guides read by outsiders.
  Use only when the user asks for this skill by name or for the nerdway
  documentation style, or when a nerdway skill or the repository's own
  standards name it. Not for every README edit; the repository's own style
  wins.
---

# nerd-documentation-write

**Start-up.** Before the first step run
`node <base>/../../scripts/skill-start.ts nerd-documentation-write --ask-tool <tool>`
once: `<base>` is this skill's base directory, `<tool>` the first of
`SendToUser`, `clarify`, `AskUserQuestion`, `AskQuestion` you have (none: leave
it out). It prints the platform, tracker roles, host, vault and skill
extensions; apply the `before` ones now, the `after` ones after the last step.
If it fails, go on without extensions.

## Overview

Style rules for tutorial/README-style documentation aimed at readers outside
your own tooling stack. General-purpose - not scoped to any one project,
codebase, or language.

## Repository style first

These rules are a default, never an override. Before applying one, look for
the documentation style the repository already has, in this order:

1. a written style guide, or the documentation section of its contributing
   guide;
2. a linter or formatter configuration for prose (markdownlint, Vale,
   Prettier);
3. the convention its existing documents visibly follow.

Where the repository has a convention, keep it, even against a rule below.
The rules fill only what it leaves open, and text the task does not touch is
not restyled to match them.

## Rules

### The doc is for a human reader, not a record of the writer's process

A doc exists so a reader can do a task correctly - it is not a place to think
out loud, narrate how a fix was found, log what surprised you along the way,
or preserve something an agent might find useful later. State the
destination-state fact the reader needs (the requirement, the current
behavior, the constraint) and stop - never the investigation trail that led
to it.

- Wrong: a step that's supposed to say "the image needs this package"
  instead walks through how to verify the package is missing, rebuild the
  image, fix a permissions gotcha hit along the way, and handle a caching
  edge case - a multi-paragraph repair log embedded in a setup instruction.
- Right: "The `demo-api` image must include the `ca-certificates` package.
  Without it every outgoing HTTPS call fails at startup, and the error goes
  to `logs/boot.<date>.log`, not to the application log." One requirement,
  one visible symptom, nothing else.
- Wrong: a "gotchas" section headed "all confirmed by measurement on
  production, <date>" that quotes raw error messages, exception stack
  traces, and command exit codes from a specific debugging session.
- Right: the same gotchas as short factual statements, no date stamp, no
  quoted output, no "we found X, then discovered Y, so we changed Z"
  narration.

**Why:** the tell isn't length by itself - it's whose problem the content is
solving. A repair log solves the writer's problem (recording what they
discovered); a reader doesn't need that, they need the fact. Anything that
reads like a diary entry, defends against a future "why don't we just
simplify this" objection, or exists because it might help an agent
reconstruct context later does not belong in a document a human reads to get
something done.

**How to apply:** applies to every reader-facing doc (README, setup guide,
step-by-step tutorial, etc.) - keep this rule in mind for all of them even
though only a couple of names are called out here. When a section narrates
investigation instead of stating a conclusion, compress it to the fact plus
its consequence. If the investigation itself has lasting value, it belongs
in a memory, a wiki page, or a commit message - not in a document meant for
a human to read.

### No internal issue-tracker references in reader-facing prose

Never mention issue-tracker IDs (Linear, Jira, GitHub issue numbers, MR/PR
numbers, etc.) in the body text of a doc aimed at external readers - section
headers, footnotes, inline "(see XXX-123)" pointers, all of it.

**Why:** the reader has no account in your tracker and the ID reads as noise
or a typo.

**How to apply:** keep issue tracking exactly as usual in your own commit
messages and tracker comments (plan/summary comments, PR descriptions,
`Fixes XXX-123` trailers) - this rule is scoped to the document's prose, not
your process around it. When a step's rationale comes from a ticket decision,
inline the reasoning in the doc's own words instead of pointing at the ticket
number.

### Clickable Markdown links for every linkable resource (docs and surrounding channels)

Whenever any output references a linkable resource - a repository, branch,
file in a repo, host or service URL, documentation or vault page, and (in
internal process channels) an issue, PR/MR, commit, or comment - format it as
a clickable Markdown link (`[label](url)`), never as a bare identifier alone
and never as a bare identifier beside a separate URL.

**How to apply:**

- **External reader-facing docs** (READMEs, client guides, tutorials) still
  omit internal issue-tracker IDs and internal tracker links per the rule
  above, while formatting every public or target resource that is named
  (repositories, branches, files, hosts/service URLs, public docs) as
  `[label](url)`.
- **Surrounding output channels** (chat replies, tracker comments,
  internal PR/MR descriptions, and personal guides) apply
  `[label](url)` to every linkable identifier including issues, PRs/MRs,
  repos, commits, branches, tracked files, comments, hosts/service URLs, and
  vault pages.

### Every sentence opens with a real word, not a code token

Never start a sentence with an inline-code identifier (a variable name, a
filename, a config key) as its first word - open with an ordinary word first.

- Wrong: `` `workers: 1` - one worker is enough for one application.``
- Right: "Worker count: `workers: 1` - one worker is enough for one
  application."

**Why:** a sentence has to read as a sentence, not a code dump with a comment
tacked on.

### Regular hyphen, not an em dash

Use a plain hyphen (`-`) wherever you'd reach for an em dash (`—`).

**Why:** the em dash is a recognizable "agent tell" - a punctuation habit that
marks text as machine-written on sight.

### No emoji, ever

Plain text only. No emoji in headings, bullets, or body text.

### Don't overdo bold and italic

Never bold or italicize a single ordinary word just to add emphasis. Reserve
bold/italic for phrases that carry structural weight: naming the scenario
being walked through, marking something explicitly out of scope, or naming a
specific tool/file the reader needs to recognize later.

- Wrong: `` `deploy.yml`, **not** `build.yml` ``
- Right: `` `deploy.yml`, not `build.yml` ``
- Keep: `**out of scope for this guide:**` (marks a scope boundary),
  `` **`greenlight.sh`** `` (names a tool referenced again later)

**How to apply:** before bolding/italicizing anything, ask whether it names a
thing (a scenario, a scope boundary, a tool/file) or just wants attention.
Only the former earns the markup.

### Headings are noun phrases, not narrated sentences

A heading or subtitle-like label is not a sentence - phrase it as a noun
phrase (a gerund or deverbal noun), even when the body prose around it is
written as first-person narration ("We add the host...", "We run the
deployment...").

- Wrong: `## 1. We add the host to hosts.example.yml`
- Right: `## 1. Adding the host to hosts.example.yml`
- Wrong: `## 4. We run the deployment`
- Right: `## 4. Running the deployment`

**How to apply:** applies to every heading and to any bold label that
functions as a lead-in title for what follows. Only the heading/title itself
changes - the prose underneath keeps its own voice. An infinitive-style title
("How to run it from scratch") is not a narrated sentence, so it's out of
scope - only convert headings that are actually conjugated "we do X"
sentences.

### No loanword jargon the reader wouldn't use themselves

Don't reach for an internal-tooling loanword in prose just because that's
what the underlying file/tool is called - phrase it in the document's own
words instead.

- Wrong: "Greenlight (assertions: services, ports...)" / "the greenlight
  must not drift from what is actually running"
- Right: "Deployment check (assertions: services, ports...)" / "the check
  must not drift from what is actually running"

**How to apply:** the word is banned only in prose (headings, bold lead-in
labels, running sentences) - the underlying file/module/variable name stays
exactly as it is (e.g. `greenlight.sh`), since renaming those is a code
change, not a doc-style one. Any time a project's internal jargon term has a
plain-language equivalent, prefer the plain one in reader-facing prose and
reserve the jargon for identifiers.

### One runnable command per fenced code block, described in prose above it

Never label steps or alternatives with `#`-comments inside a fenced code
block, and never leave a command meant to actually be run as an inline code
span in running prose. Give each standalone command its own fenced block,
with its description as an ordinary sentence immediately above it.

- Wrong:
  ```bash
  # 1. create a local Python environment in .venv
  python3 -m venv .venv

  # 2. activate it (see below for what that means)
  source .venv/bin/activate
  ```
- Right:
  Create a local Python environment in `.venv`:
  ```bash
  python3 -m venv .venv
  ```
  Activate it (see below for what that means):
  ```bash
  source .venv/bin/activate
  ```
- Wrong: `` Check that it works: `pip --version`. ``
- Right:
  Check that it works:
  ```bash
  pip --version
  ```

**Why:** many editors (e.g. IntelliJ's Markdown preview) can run a fenced
code block directly - but only a proper fenced block is runnable that way,
and a block bundling multiple `#`-commented steps defeats running just one of
them on its own.

**How to apply:** applies to every command a reader would actually type or
run - not to commands merely mentioned for illustration inside a sentence
(those stay inline). Two alternative commands (e.g. "create" vs "edit" a
file) still get a block each, with the prose above naming which case it's
for. A warning that was living as a `#`-comment inside the block moves to
prose or a blockquote above the block, never into the code itself.

**Default is one command per block, full stop - joining two commands (with a
newline in the same fence, or with `&&`) needs a positive reason, not just
brevity.** Even a plain sequence with no comments (`mkdir ...` then `cp ...`)
is two blocks: run separately, a failure is attributed to the exact command
that caused it; run joined, a failed first command can be masked.

The one legitimate reason to join two commands is when splitting them would
let the reader silently get a *wrong* result rather than a loud failure.
Activating a virtual environment before another command qualifies, but only
for a self-sufficient one-liner meant to be pasted into any fresh terminal:
run alone without the environment active, that command may fall through to a
system-wide tool instead of erroring. In a walkthrough the reader runs in
order in one session, the activation step keeps its own block.

## Status

Living document - add a rule here whenever a real review surfaces a new,
generalizable convention. Keep entries as rules to follow, not a changelog of
how they were discovered.
