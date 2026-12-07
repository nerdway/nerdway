# Maintainer-only repository checks do not ship in this tree

*2026-12-07.*

#66. This repository shipped a maintainer-only repository check and a
contributor guide that only maintainers used. Neither is part of the
plugin that users install, and neither helps a contributor change the
plugin itself.

**The check, its tests, the CI step that ran it, and the guide are
removed from this tree.** The glossary entry for `nerdway` in
`CONTEXT.md` names only this plugin.

## Considered Options

- **Keep the check and the guide in this repository** - rejected: they
  are not part of the plugin, and they describe a process that is out
  of scope here.
- **Delete the check and the guide** - chosen.

## Consequences

- CI in `.github/workflows/validate-plugin.yml` runs the remaining
  validators only.
- `docs/CONTRIBUTING.md` no longer mentions the check or the guide.
