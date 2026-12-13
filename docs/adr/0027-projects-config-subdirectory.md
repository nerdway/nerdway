# ADR-0027: Project configs move into a `projects/` subdirectory

## Status

Accepted (2026-12-13)

## Context

The user-strategy project config path was `<config dir>/<slug>/config.yml`
(ADR-0018), while the default wiki directory is `<config dir>/wiki`
(ADR-0021). A project whose slug resolves to `wiki` — reachable through the
`origin` remote, the directory name or a slug file — wrote its config into
the wiki directory. The wiki on such an install is a live Obsidian vault
(synced externally), so a config file landing there is not a cosmetic bug:
it publishes project state into a personal vault and can be clobbered by
the vault sync.

## Decision

- User-strategy project configs live at
  `<config dir>/projects/<slug>/config.yml`.
- `wiki` and `projects` are reserved config-dir names. A project resolving
  to a reserved slug reports an error that names the `repo` strategy and the
  `.nerdbrain-slug` override; it is never written into a reserved directory.
- A config-dir entry that is not reserved and holds a `config.yml` is a
  legacy project directory. The first contact (read, write) and a
  SessionStart sweep move it to `projects/<slug>/`. The sweep is idempotent
  and never touches reserved directories.
- Legacy paths stay readable until the migration moves them, so a
  legacy-only install keeps working before any hook runs.

## Consequences

- No project slug can collide with the wiki directory or with any future
  nerdway-owned config-dir entry; new owned entries join
  `RESERVED_CONFIG_DIR_NAMES`.
- Installers that mirror or back up `~/.config/nerdway/` must expect the
  `projects/` subdirectory (see `docs/UPGRADING.md`).
- The Slack channel lookup (`findProjectByChannel`) scans `projects/` first
  and keeps a legacy top-level fallback until installs migrate.

