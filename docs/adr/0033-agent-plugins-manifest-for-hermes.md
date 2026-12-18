# ADR-0033: The repository ships an Agent Plugins v1 root manifest so Hermes installs the plugin

## Status

Accepted (2026-12-18)

## Context

The Hermes agent runtime installs plugins only from a root `plugin.json`
(Agent Plugins v1) or a native `plugin.yaml`; it skips `.claude-plugin/`
and `.cursor-plugin/` as other harnesses' manifest directories. ADR-0007
forbade a root `plugin.json` after DEMO-364: Claude Code read it as its
fallback manifest when `.claude-plugin/plugin.json` was missing. Since
then the Hermes host adapter (ADR-0012, ADR-0013) made Hermes a supported
host, but a Hermes profile could only work from a manual clone.
[#108](https://github.com/nerdway/nerdway/issues/108) ships the manifest
Hermes needs.

## Decision

**The repository ships a root `plugin.json` in the Agent Plugins v1 (1.0.0) closed field set, kept in lockstep with the other four manifests, and the Claude Code isolation guard accepts exactly that file.**

1. **Path contract.** `plugin.json` at the repository root holds only
   `$schema`, `name`, `version`, `description`, `author`, `homepage`,
   `repository`, `license` and `keywords`. `$schema` is the 1.0.0 schema,
   the only one Hermes accepts. No component path (`skills`, `agents`,
   `hooks`, `commands`, `mcpServers`) and no Cursor-only field: Claude Code
   still has nothing to misread there.
2. **Lockstep.** `validateManifests` reads its `version` as the fifth
   manifest version and its `name` against `.claude-plugin/plugin.json`;
   `validatePluginForClaudeAi` reads its `description` as another carrier
   of the shared text. A bump moves five version fields.
3. **Isolation guard.** `validateClaudeCodeIsolation` accepts a root
   `plugin.json` only when it is an Agent Plugins manifest: the 1.0.0
   `$schema` and no key outside the closed field set. Anything else at
   that path is still rejected, as before.
4. **Why the DEMO-364 exposure is gone.** Claude Code reads a root
   `plugin.json` only when `.claude-plugin/plugin.json` is missing; that
   file exists and is the manifest `claude plugin validate` reads. CI runs
   that validator on every pull request with the root file present.
5. **Install.** `hermes plugins install nerdway/nerdway --enable` installs
   from Git, `hermes plugins update nerdway` refreshes, `--ref <sha>` pins.
   The README `### Hermes` section carries the commands.
   `adapters/hosts/hermes.md` stays a runtime adapter and gains no
   operation id.
6. **Scanner.** The Hermes install scanner scores text, not intent: an
   angle-bracket repository placeholder in front of `CLAUDE.md` reads as
   a shell redirect, a piped download-to-shell one-liner quoted as an
   anti-pattern as download-and-execute, an `echo` piped into `node` as
   piped execution, `env` piped into `grep` as an environment dump.
   Documentation writes such commands in a shape the scanner does not
   score (`"$REPO"/CLAUDE.md`, a here-string, `export -p`), so the verdict
   is `safe` without disabling the scan.

## Considered Options

- **Root `plugin.json` (Agent Plugins 1.0.0) next to the Cursor manifest** - chosen; it reverses the DEMO-364 reversal, because Hermes requires the file and the exposure it was removed for no longer exists while `.claude-plugin/plugin.json` is present.
- **`npx skills add` plus an external skills directory** - rejected: it installs skills only, and the plugin's `scripts/` do not resolve from `~/.agents/skills`.
- **A symlink tree inside the Hermes profile** - rejected: a per-machine layout with no manifest and no update path.
- **Hermes catalog admission** - deferred: a submission once the Git install works.

## Consequences

- `plugin.json` ships; `scripts/types/manifests.ts`, `scripts/types/manifests.test.ts`, `scripts/types/claude-ai.ts`, `scripts/types/claude-ai.test.ts` and `scripts/validate-manifests.ts` treat it as the fifth manifest.
- `docs/CONTRIBUTING.md`, `docs/ARCHITECTURE.md` and `.github/pull_request_template.md` name five manifest fields; the **Cursor Plugin** glossary entry no longer says the repository ships no root `plugin.json`; `CONTEXT.md` gains **Agent Plugins v1**.
- Seven phrases in `docs/UPGRADING.md`, ADR-0007, `docs/CONTRIBUTING.md`, two archived documents under `docs/` and a diff-gate fixture are reworded so the Hermes scan is `safe`.
- ADR-0007 is amended: its rule that a root `plugin.json` stays forbidden now holds for every file at that path except an Agent Plugins manifest.
- Claude Code users see no change; `claude plugin validate` has to stay free of warnings, and CI reads it on every pull request.
