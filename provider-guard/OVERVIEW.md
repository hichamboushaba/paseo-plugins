# Provider Guard

Provider Guard lets you choose which Git repositories each provider may start agents in. For example, you can keep a small local model to two repositories, or keep one client's repository away from one vendor.

## How it works

Every provider is allowed everywhere until you change it. For each one you can choose:

- **All repositories**: no limit.
- **Only selected repositories**: blocked everywhere else, including folders without a Git remote.
- **All except selected repositories**: blocked in the ones you select.

A repository is recognized by its `origin` remote, so its subfolders and worktrees count as the same repository.

When a launch is not allowed, Provider Guard refuses it before the provider starts. The caller gets an error that names the provider and the repository and says to use a different provider instead of retrying.

## Setup

Requires Paseo 0.22.4 or later and `git` on the daemon host. Open **Settings → Plugins → Provider Guard** and choose a provider. The list offers the repositories of your Paseo projects, and you can paste the address of any other one.

**Applies to** decides which launches are checked:

- **Agents started by other agents** (default): chats you start yourself work everywhere.
- **Every new agent, including mine**: your own chats are checked too, and so are the hidden helper agents Paseo starts, for example to name a chat.

## Limits

- Paseo does not tell plugins who started a detached agent. With the default setting, detached agents are not checked.
- With the default setting, `paseo run --host` from an agent on another host is checked only when the command passes the `paseo.parent-agent-id` label. Paseo's own agent tools pass it.
- Rules apply to a provider, not to a model. If two providers offer the same model, each needs its own rule.
- Agents that already exist can be reopened anywhere. The exception is an agent whose provider never saved a session, because Paseo opens it as a new one.
- If Git fails while reading a repository, a provider with a rule is refused. If the saved rules cannot be read, agents cannot start other agents on that host until you reset the rules in the settings.
- Rules are per host. Disabling the plugin keeps them, and removing it deletes them.
- It guides cooperative agents and is not a security boundary: an agent with shell access can change the rules or a repository's remote.

Provider Guard keeps its rules in Paseo's data folder and runs `git remote get-url origin`. It sends nothing over the network.
