# paseo-provider-guard

Choose which agent providers may start in which Git repositories, for agents started by other agents or for every new agent.

See [OVERVIEW.md](OVERVIEW.md) for how it works, setup, and limits, and [CHANGELOG.md](CHANGELOG.md) for release notes.

Requires Paseo `>=0.22.4`.

![Provider Guard settings, with the repositories each provider may start in](images/settings.png)

## Install

From a checkout of this repository, install the plugin directory by path:

```bash
paseo plugin install /absolute/path/to/paseo-plugins/provider-guard
paseo plugin ls provider-guard
```

`paseo plugin ls` should report `provider-guard` as `running`. Then open **Settings → Plugins → Provider Guard** and choose a provider:

![Choosing the repositories for one provider, on desktop and on a phone](images/edit-provider.png)

A launch that isn't allowed is refused, and the agent that asked is told to use a different provider:

![A refused launch in a chat, followed by one with an allowed provider](images/refused-launch.png)

To lift the limits and keep the rules, run `paseo plugin disable provider-guard`. `paseo plugin remove provider-guard` also deletes the rules.

Paseo plugins are trusted, unsandboxed code: the server part runs on the daemon machine, and the settings screen runs inside the Paseo app.

## Rules file

The settings screen saves to `plugin-settings/provider-guard/rules.json` in the Paseo home folder (usually `~/.paseo`). You can also edit the file by hand. Changes apply to the next launch.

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

`agent.create.before` runs earlier, but in Paseo 0.22.4 it does not say who is starting the agent. In `agent.open.before`, an agent started by another agent has the `paseo.parent-agent-id` label, even when that other agent is on another host. A detached agent has no such label, but Paseo 0.23 and later pass the calling agent's ID as `origin.agentId`. The hook still runs before the provider starts and before the agent is saved, so a refused launch leaves nothing behind.

## Development

```bash
cd provider-guard
npm install
npm run typecheck && npm test
paseo plugin reload provider-guard
```
