# paseo-repo-guard

Choose which agent providers may start in which Git repositories, for agents started by other agents or for every new agent.

See [OVERVIEW.md](OVERVIEW.md) for how it works, setup, and limits, and [CHANGELOG.md](CHANGELOG.md) for release notes.

Requires Paseo `>=0.22.4`.

![Repo Guard settings, with the repositories each provider may start in](images/settings.png)

## Install

From a checkout of this repository, install the plugin directory by path:

```bash
paseo plugin install /absolute/path/to/paseo-plugins/repo-guard
paseo plugin ls repo-guard
```

`paseo plugin ls` should report `repo-guard` as `running`. Then open **Settings → Plugins → Repo Guard** and choose a provider:

![Choosing the repositories for one provider, on desktop and on a phone](images/edit-provider.png)

A launch that isn't allowed is refused, and the agent that asked is told to use a different provider:

![A refused launch in a chat, followed by one with an allowed provider](images/refused-launch.png)

To lift the limits and keep the rules, run `paseo plugin disable repo-guard`. `paseo plugin remove repo-guard` also deletes the rules.

Paseo plugins are trusted, unsandboxed code: the server part runs on the daemon machine, and the settings screen runs inside the Paseo app.

## Rules file

The settings screen saves to `plugin-settings/repo-guard/rules.json` in the Paseo home folder (usually `~/.paseo`). You can also edit the file by hand. Changes apply to the next launch.

```json
{
  "version": 1,
  "values": {
    "appliesTo": "agent-started",
    "providers": {
      "my-local-provider": { "mode": "only", "repos": ["github.com/acme/mobile-app", "github.com/acme/api"] },
      "codex": { "mode": "except", "repos": ["gitlab.com/northwind/billing"] }
    }
  }
}
```

`appliesTo` is `agent-started` or `every-new-agent`. A provider that is not listed is allowed in all repositories.

## Why it uses `agent.open.before`

`agent.create.before` runs earlier, but in Paseo 0.22.4 it does not say who is starting the agent. `agent.open.before` receives the `paseo.parent-agent-id` label, which Paseo sets on agents started by another agent, including one on another host. It still runs before the provider starts and before the agent is saved, so a refused launch leaves nothing behind.

## Development

```bash
cd repo-guard
npm install
npm run typecheck && npm test
paseo plugin reload repo-guard
```
