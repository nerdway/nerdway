# Maintainer-only repository tooling does not ship in this tree

*2026-12-07.*

#66. This repository shipped a check (`scripts/scrub-check.ts`) and a
contributor guide (`docs/DUAL-TRACK.md`) that only maintainers used.
Neither file is part of the plugin that users install, and neither helps
a contributor change the plugin itself.

**The check, its tests, the CI step that ran it, and the guide are
removed from this tree.** The glossary entry for `nerdway` in
`CONTEXT.md` names only this plugin. Historical ADRs that record how
the public repository was created (ADR-0014, ADR-0015, ADR-0016) stay;
they no longer point at the deleted files.

## Considered Options

- **Keep the check and the guide in this repository** - rejected: they
  are not part of the plugin, and they describe a maintainer process
  that is out of scope here.
- **Delete the check and the guide, leave historical ADRs in place**
  - chosen.

## Consequences

- CI in `.github/workflows/validate-plugin.yml` runs the remaining
  validators only.
- `docs/CONTRIBUTING.md` no longer mentions the check or the guide.
- Test fixtures that quote older issue and pull request text are
  unchanged.
