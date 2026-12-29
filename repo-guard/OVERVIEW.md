# Repo Guard

Repo Guard limits which Git repositories other agents can start a provider's agents in. For example, you can let orchestrator agents use a local-model provider in two repositories and have every other launch refused.

It only limits agents started by another agent. Chats you start yourself work in any repository, and a provider without a rule is never affected.

## How it works

When an agent starts another agent with a limited provider, Repo Guard reads the `origin` remote of the new agent's folder and compares it with the provider's list. Subfolders and worktrees have the same remote, so they count as the same repository.

The launch is refused before the provider starts if the repository is not listed, the folder has no `origin` remote, or Git cannot read it. The calling agent gets an error that names the provider and the repository and tells it to use a different provider instead of retrying.

## Setup

Requires Paseo 0.22.4 or later and `git` on the daemon host. There are no rules by default. Add them to `plugin-settings/repo-guard/rules.json` in the Paseo home folder (usually `~/.paseo`):

```json
{
  "version": 1,
  "values": {
    "allowedRepos": {
      "my-local-provider": ["github.com/acme/api", "github.com/acme/web"]
    }
  }
}
```

Each key is a provider ID. Each repository can be written as `host/owner/repo` or as its full SSH or HTTPS URL. Changes apply to the next launch. An empty list refuses every repository.

If the file is not valid, every launch by an agent on that host is refused until it is fixed, so a typo cannot silently remove the limits.

## Limits

- It guides cooperative agents and is not a security boundary. An agent with shell access can change the rules or a repository's remote.
- Paseo does not tell plugins who started a detached agent, so detached agents are not limited.
- `paseo run --host` from an agent on another host is limited only when the command passes the `paseo.parent-agent-id` label. Paseo's own agent tools pass it.
- Rules apply to a provider, not to a model or an agent profile. If another provider offers the same models, it needs its own rule.
- Existing agents can be reopened anywhere. The exception is an agent whose provider never saved a session, because Paseo opens it as a new one.
- Rules are per host. Removing the plugin deletes them, and disabling it keeps them.

Repo Guard reads its rules file and runs `git remote get-url origin`. It sends nothing over the network.
