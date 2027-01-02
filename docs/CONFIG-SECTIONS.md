# Config section API

This page is the reference for the public config **section** API in
`scripts/lib/config-sections.ts`. Built-in settings and any future
third-party settings go through the same register / read / write path.
Nothing here discovers, loads or installs third-party config sections or
code. A caller that already has a section definition registers it on a
registry and then reads or writes it. Skill extensions, Markdown
instructions for skills, are a different thing: the plugin installs and
loads them ([ADR-0032](adr/0032-skill-extensions.md), "Skill extensions" in
the [user guide](USER-GUIDE.md#skill-extensions)), and the `skill_extensions`
section below only switches them on or off.

The files themselves stay YAML 1.2 in the user-owned store
(`<config dir>/config.yml` defaults merged with
`<config dir>/projects/<project-slug>/config.yml`). See
[ADR-0023](adr/0023-config-section-contract.md).

## Scope

A **core** section owns one or more top-level keys. The built-in
sections are:

- `platform` - `tracker`, `agent_tracker`, `vcs`, `statuses`, `linear`, `github`,
  `gitlab`, `ado`, `jira`
- `wiki` - `wiki`
- `pr` - `pr`
- `issue_gate` - `issue_gate`
- `skill_extensions` - `skill_extensions`

An **extension section** owns exactly `extensions.<id>`. The id must
match `^[a-z][a-z0-9-]*$`. Core sections keep their own top-level keys;
they cannot claim `extensions`.

```yaml
tracker: github
vcs: github
wiki:
  path: ~/notes
  connector: my-notes
  enabled: true
pr:
  collapse_details: true
  merge_method: merge
  base_branch: develop
issue_gate:
  enabled: true
  exempt_prefixes: [feature/, hotfix/]
skill_extensions:
  house-rules: false
extensions:
  demo:
    enabled: true
```

The `wiki` section holds three optional keys. `path` is the wiki directory.
`connector` names the MCP server that reaches the wiki on a machine without
that directory; a server the skills find by its tools alone is never written
to, so they ask once and save a yes here. `enabled` records whether you want
a wiki: `false` keeps it off even when the directory, `path` or `connector`
exists, `true` turns it on. Without `enabled`, the wiki is on when `path`,
`connector`, the default `<config dir>/wiki` or one of the environment
variables `NERDWAY_WIKI`, `NERDBRAIN_VAULT` and `NERDWAY_WIKI_CONNECTOR`
says so, and off otherwise. The environment variables win over `enabled`.

The `pr` section holds three optional keys for the pull request (or
merge request) of an issue:

- `pr.collapse_details` (boolean, default `true`): the readiness
  description opens with a short Summary and collapses the details
  ([ADR-0020](adr/0020-collapsed-readiness-pr-details.md)).
- `pr.merge_method` (`merge`, `squash` or `rebase`, default `merge`): how
  `issue-close` merges. Each VCS adapter's `## Merge methods` table gives
  the command for each value, or marks it unsupported where the host
  offers none; the close-out then stops before the merge and names the
  key. The merge check blocks a merge command with another method (see
  "No merge with another method" in the
  [user guide](USER-GUIDE.md#no-merge-with-another-method)).
- `pr.base_branch` (a branch name, no default): the branch `issue-start`
  branches from. Absent, it is the repository's default branch on the
  host, then `origin/HEAD`. A quote, `$`, backtick, backslash, space or
  leading `-` is rejected, because the value goes into `git checkout`.

A project `pr:` replaces the defaults file's `pr:` whole, so a project
that sets only `base_branch` loses a `merge_method` set in the defaults
file. The reader fills the schema defaults afterwards, so the result is
`merge` again, never an error.

The `issue_gate` section holds two optional keys for the issue gate, the
hook that reminds the agent about the issue and blocks `git commit` and
`git push` on a branch without an issue ID (see "No commit without an
issue" in the [user guide](USER-GUIDE.md#no-commit-without-an-issue)):

- `enabled` (boolean): `false` turns the gate and the reminder off. In the
  project file it applies to that project, in `<config dir>/config.yml`
  to every project. It takes effect at the next prompt or commit, without
  a restart. `NERDWAY_NO_ISSUE=1` in the agent's environment still turns
  both off, whatever the file says.
- `exempt_prefixes` (list of non-empty strings): branch name prefixes on
  which commit and push need no issue ID and the reminder stays silent.
  Absent, the list is `feature/` and `hotfix/`. An entry is a prefix, so
  one without a trailing `/` also matches the whole name: `main` exempts
  `main` (and `main-old`). An empty list exempts nothing.

The schema declares no defaults for these keys. The section merges entry
by entry (see "How the two files merge" below), and `readIssueGate` in
`scripts/lib/issue-gate.ts` reads the two files key by key: the project
file over the defaults file over the built-in values. A project file that
sets only `exempt_prefixes` keeps an `enabled: false` from the defaults
file, and a project list replaces the defaults list rather than adding to
it. Branches made by tools are not exempt by default; a project that wants
them lists them:

```yaml
issue_gate:
  exempt_prefixes: [feature/, hotfix/, dependabot/, renovate/, claude/, cursor/]
```

The agent can edit these files like any other, so the gate stays a guard
against forgetting the rule, not a security boundary: its deny message
tells the agent to ask the user instead of changing the setting itself.

The `skill_extensions` section maps the name of an installed skill
extension to `true` (on) or `false` (off). A name must match
`^[a-z][a-z0-9-]*$`; a name with no installed extension is kept and has no
effect. An installed extension with no entry in either file is on. When a
file does not parse or the section is invalid, skills apply no extension at
all and report the error, so a typo never switches back on an extension you
turned off.

## How the two files merge

A key the project file sets replaces the defaults file's key whole, and a
key it does not set comes from the defaults file. A core section registered
with `merge: "entries"` is the exception: the project file overrides only
the entries it lists, and the defaults file's other entries stay.
`issue_gate` and `skill_extensions` merge this way, so with

```yaml
# <config dir>/config.yml
skill_extensions:
  house-rules: false
  review-extra: false
# project config
skill_extensions:
  house-rules: true
```

`house-rules` is on in that project and `review-extra` stays off. Only a
section of one key may ask for `merge: "entries"`. `readSection`,
`writeSection` and `mergePlatformConfigs` (behind
`validate-platform-config.ts --print`) all merge through one helper,
`mergeConfigLayers`.

## Schema subset

A section describes valid config with a JSON Schema subset, validated
in-house (no extra dependency). Allowed keywords:

- `type`: `object`, `array`, `string`, `number`, `integer`, `boolean`
- `properties`, `required`, `additionalProperties`, `items`
- `enum`, `const`
- `minimum`, `maximum`, `minLength`, `maxLength`, `pattern`
- `default`, `description`

Registration rejects any other keyword (`$ref`, `oneOf`, `format`,
tuple `items`, and the rest), so a schema never silently means less
than it says. Errors from `validateAgainstSchema(value, schema, path)`
use a dotted path, for example `extensions.foo.bar: expected boolean`.
Missing properties that declare `default` are filled by
`applyDefaults(value, schema)`.

A core section may add a `validate` function for rules a schema cannot
express (the platform's tracker-adapter checks). An extension section
may not.

## Registry

```ts
import {
  createSectionRegistry,
  defineSection,
  getSection,
  listSections,
  readSection,
  registerSection,
  writeSection,
} from "./lib/config-sections.ts";

const demo = defineSection({
  id: "demo",
  scope: "extension",
  description: "Example extension section",
  schema: {
    type: "object",
    properties: { enabled: { type: "boolean" } },
    required: ["enabled"],
  },
});

const registry = createSectionRegistry();
registry.registerSection(demo);
```

Calling `createSectionRegistry()` returns a mutable copy of the built-in
registry (platform, wiki, pr, issue_gate and skill_extensions already registered). The module default is
that same set, frozen, so tests and a future section loader do not share
mutable global state. Calling `registerSection(def)` without a registry
uses the frozen default and throws.

Registration rejects duplicate ids, core key collisions, a core section
claiming `extensions`, an invalid extension id, a `validate` function
or a `merge` on an extension section, `merge: "entries"` on a core section
of several keys, and an unsupported schema keyword.

The functions `listSections()` and `getSection(id)` read the registry.

## Read and write

The call `readSection(id, { repoRoot, env })` loads the defaults file
and the project overlay, merges them as "How the two files merge" says,
takes that section only, applies schema defaults, and returns
`{ status: "absent" | "found" | "invalid", value, errors }`.
Pass `layer: "defaults"` or `layer: "project"` to read one file.
Errors are scoped to the section (`pr.collapse_details: expected boolean`,
`extensions.demo.enabled: expected boolean`).

The call `writeSection(id, value, { target: "defaults" | "project", repoRoot, env })`
validates first, then patches through `patchSection` (a top-level key,
or the `extensions.<id>` path). Comments and every other section stay.

Platform, wiki, pull-request and issue-gate readers use this API:
`readPlatformConfig`, `writePlatformConfig`, `resolveVault`,
`validate-platform-config.ts --print pr.<key>` and
`readIssueGate`. They do not keep a private list of keys.

## Unknown content

- An unknown top-level key is preserved and reported as a notice that
  suggests `extensions:`.
- An unregistered `extensions.<id>` entry is preserved and reported as
  `extensions.<id>: no section registered`.
- An `extensions` value that is not a map is an error.

## Worked example

A tool that wants a boolean flag registers an extension section, writes
it into the project overlay, and reads it back without touching `wiki`
or the platform keys:

```ts
const registry = createSectionRegistry();
registry.registerSection(
  defineSection({
    id: "demo",
    scope: "extension",
    description: "Demo flag",
    schema: {
      type: "object",
      properties: { enabled: { type: "boolean" } },
      required: ["enabled"],
    },
  }),
);

writeSection("demo", { enabled: true }, {
  repoRoot,
  env: process.env,
  target: "project",
  registry,
});

const read = readSection("demo", { repoRoot, env: process.env, registry });
// read.status === "found", read.value === { enabled: true }
```

The YAML wrapper still owns parse and patch. This module owns which
keys are a section, how they validate, and how they are merged.
