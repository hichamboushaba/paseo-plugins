# paseo-repo-guard

Limits which Git repositories other agents can start a provider's agents in. Chats you start yourself are never limited.

See [OVERVIEW.md](OVERVIEW.md) for how it works, how to write the rules, and its limits, and [CHANGELOG.md](CHANGELOG.md) for release notes.

Requires Paseo `>=0.22.4`.

## Install

From a checkout of this repository, install the plugin directory by path:

```bash
paseo plugin install /absolute/path/to/paseo-plugins/repo-guard
paseo plugin ls repo-guard
```

`paseo plugin ls` should report `repo-guard` as `running`. Then add your rules to `~/.paseo/plugin-settings/repo-guard/rules.json`, as described in the overview. Rule changes need no reload.

To turn the limits off and keep the rules, run `paseo plugin disable repo-guard`. `paseo plugin remove repo-guard` also deletes the rules.

Paseo plugins are trusted, unsandboxed code: this one runs on the daemon machine.

## Why it uses `agent.open.before`

`agent.create.before` runs earlier, but in Paseo 0.22.4 it does not say who is starting the agent. `agent.open.before` receives the `paseo.parent-agent-id` label, which Paseo sets on agents started by another agent, including one on another host. It still runs before the provider starts and before the agent is saved, so a refused launch leaves nothing behind.

## Development

```bash
cd repo-guard
npm install
npm run typecheck && npm test
paseo plugin reload repo-guard
```
