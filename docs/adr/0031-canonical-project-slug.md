# ADR-0031: The project slug comes from the remote's host and path only

## Status

Accepted (2026-12-18)

## Context

The slug names a project: it is printed into the session context by the
SessionStart hook, names the user-strategy config directory
`<config dir>/projects/<slug>/` (ADR-0018, ADR-0027), the drain stamp
`<cache dir>/drain/<slug>.stamp` and the entity page
`entities/projects/<slug>.md`. Without a `.nerdbrain-slug` file it came from
the `origin` remote URL almost as it was: `git@`, `https://` and `http://`
were stripped, the first `:` became `/`, `.git` was dropped, and `/` and `.`
became `-`. Everything else stayed.

#85 found two defects. A login or a token in the URL
(`https://<user>:<token>@host/...`, common on CI runners and in cloud
sessions) became part of the slug, and so of the model's context and of
three file names. And one repository got a different slug per URL form:
`ssh://git@github.com/acme/app.git` gave `ssh---git@github-com-acme-app`, an
explicit port stayed, and the HTTPS and SSH forms of an Azure DevOps
repository never matched, so the config written under one form was not found
under the other.

## Decision

**The slug is built from the host and the repository path of the remote,
nothing else, and holds only `[a-z0-9-]`.**

1. The remote is split into host and path. A `scheme://` URL loses the
   scheme, everything up to the last `@` of the authority and the port. The
   scp-like `[user@]host:path` loses the user. A local path, a Windows drive
   path included, has no host.
2. The host is lowercased. The path is percent-decoded and loses leading and
   trailing `/` and a final `.git`. The four Azure DevOps forms that
   `determine-platform` lists (`dev.azure.com`, `<org>.visualstudio.com`,
   `ssh.dev.azure.com` and `vs-ssh.visualstudio.com`) fold to
   `dev.azure.com/<org>/<project>/<repo>`.
3. The alias file renames the folded host as before. Then every character
   outside `[a-z0-9-]` becomes `-`, one for one, and leading and trailing `-`
   are trimmed. An empty result falls back to the directory name.

Replacement one for one, with no collapsing of repeated `-`, keeps every
slug that already held only `[a-z0-9-]`: `github-com-acme-app`, and
`github-com-acme--github` for a `.github` repository.

The rule before this one stays in the code, frozen, and is used only to find
what to move. When a clone's remote gives a different slug under the old
rule, `projectConfigLocation` moves `projects/<old>/` (or the pre-0.90
`<config dir>/<old>/`) to `projects/<new>/` on first contact, and the
SessionStart hook renames the old drain stamp. The move never overwrites,
skips an old name that is reserved or not one path segment, and reports
nothing, so the old slug and any token in it appear in no message, error or
return value.

## Considered Options

- **Filter the characters of the old output** - rejected: it removes `@` and
  `:` but leaves the token text in the slug.
- **`new URL` for parsing** - rejected: it rejects the scp-like form git
  uses most and lowercases only some schemes.
- **Ask git for a cleaned URL** - rejected: one more process on every
  session start, and the parser is still needed.
- **Write a `.nerdbrain-slug` automatically** - rejected: it writes into the
  user's repository.
- **Delete characters outside `[a-z0-9-]`, as `.nerdbrain-slug` does** -
  rejected: `my_app` would become `myapp`; replacing keeps words apart and
  matches how `/` and `.` were always handled.
- **A sweep of every old directory at session start, as in ADR-0027** -
  rejected: a directory name does not say which remote it came from, so each
  repository moves its own config when it is first opened.

## Consequences

- A remote with user info, an `ssh://` form, a port, `git://`, a trailing
  `/`, `_`, `%20` or an Azure DevOps remote gets a new slug. Its config moves
  on its own; an entity page and the `slug:` line in it are renamed by hand,
  as [Upgrading](../UPGRADING.md) describes. The plugin moves no wiki page.
- Two hosts that differ only by port now share a slug; a `.nerdbrain-slug`
  file in one of them separates them.
- An alias line written for an SSH-only Azure DevOps host
  (`ssh.dev.azure.com=`) no longer matches; the alias names the folded host
  `dev.azure.com`.
- Two clones of one repository with different URL forms that each had a
  config: the first one opened moves its config, the other stays under its
  old name until merged by hand.
- `.nerdbrain-slug` and the alias file keep their names and formats.
