# Security policy

## Supported versions

Security fixes go into the next release. Only the newest [release](https://github.com/nerdway/nerdway/releases) is supported; update to it before you report, if you can.

## Reporting a vulnerability

Report a vulnerability privately, not in a public GitHub Issue. Open the repository's **Security** tab and choose **Report a vulnerability**. If that button is not there, use the contact options at [nerdway.si](https://nerdway.si) and ask for a private channel; do not include the details in that first message.

A useful report says:

- the version of the plugin and the runtime (Claude Code, Cursor or another agent);
- what an attacker can do, and what they need first;
- the steps or the input that show it.

## What counts

The plugin runs commands and hooks on the machine of the person who installed it, and it writes to their tracker, their git host and their wiki. A vulnerability is, for example, a hook or script that runs commands or code taken from a fetched or repository-controlled source, a skill that sends private data to a place the user did not ask for, or a way for text in an issue, a pull request or a fetched file to make the agent act against the user.

A third-party CLI or MCP server that the plugin calls is out of scope; report its problems to its own project.

## What happens next

You get an answer to a private report as soon as the maintainer has read it. A confirmed vulnerability is fixed in a new release, and its entry in [`CHANGELOG.md`](../CHANGELOG.md) names the fix once the release is out. You are credited there unless you ask not to be.
