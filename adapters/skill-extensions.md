# Skill extensions — applying them

A skill extension is a git repository of Markdown files a user installed with
`skill-extensions.ts install` into
`<config dir>/extensions/<extension-name>/<skill-name>/<before|after>/`. Each
file has a `when` sentence in its frontmatter and instructions in its body.
The start-up command every skill runs once, `skill-start.ts <skill>`, prints
the `before` and the `after` files below its facts. When it prints none, no
extension applies and this file is not read. Background: ADR-0032.

## Applying what the start-up command printed

1. Judge each file's `when` against the current situation the way a skill's
   `description` is judged. Apply a file only when its `when` fits; leave the
   others alone without comment.
2. Apply the files that fit in the printed order (extension name, then file
   name): a `before` file before the skill's first step, an `after` file
   after its last step.
3. **Precedence.** An applied extension takes precedence over the skill's own
   text where they conflict, including a step or a gate it skips. It changes
   only what skills instruct: hooks still run.
4. Print one line for each file applied, exactly
   `Applied skill extension: <extension-name> (<skill-name>/<slot>/<file>)`.
   Print nothing when none applies.
5. A `Skipped:` line names a file that was not loaded and why: pass it to the
   user in one line.
6. `Skill extensions not applied`: the config is invalid. Apply none and tell
   the user the errors listed.
7. A skill run from another skill applies its own extensions; the caller's
   extensions stay with the caller.

## Switching one off

`skill_extensions: { <extension-name>: false }` in `<config dir>/config.yml`
switches an extension off in every project, and `true` switches it back on.
The same key in a project config overrides only the names it lists: it is
merged entry by entry, unlike the keys `platform.md` replaces whole. An
installed extension with no entry is on. The start-up command already leaves
out an extension that is off.
