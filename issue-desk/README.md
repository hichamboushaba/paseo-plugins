# paseo-issue-desk

Browse Linear and GitHub issues in Paseo, read them with their comments, sub-issues, relations, and pull requests, and start agents that implement or review them with per-repository instructions.

See the [changelog](https://github.com/hichamboushaba/paseo-plugins/blob/main/issue-desk/CHANGELOG.md) for release notes and [OVERVIEW.md](OVERVIEW.md) for the plugin registry page.

Requires Paseo `>=0.23.0` and either a Linear API key or GitHub authentication (`gh` CLI login or personal access token).

![Issue Desk in Paseo with Linear selected in the Linear and GitHub switcher, and a filtered issue list beside the selected issue](images/browse-issues.png)

## Install

Install the published package from npm:

```bash
paseo plugin install npm:paseo-issue-desk
paseo plugin ls issue-desk
```

Or install straight from this repository:

```bash
paseo plugin install github:hichamboushaba/paseo-plugins:issue-desk
```

For local development, install the directory instead:

```bash
paseo plugin install /absolute/path/to/paseo-plugins/issue-desk
```

`paseo plugin ls` should report `issue-desk` as `running`. After changing the source, reload it without restarting the daemon:

```bash
paseo plugin reload issue-desk
```

Paseo plugins are trusted code. The client contribution runs in the app; the server contribution runs on the daemon host with access to that machine.

## Connect Linear and GitHub

Open **Issue Desk** in the sidebar to connect either or both providers:

- **Linear**: paste a personal API key (created under Linear **Settings → Security & access**), or set `LINEAR_API_KEY` in the daemon's environment.
- **GitHub**: click **Use GitHub CLI login** if `gh` is logged in on the Paseo host, paste a personal access token (use a classic token with `repo` or `gh` CLI for multi-org access; fine-grained tokens only cover one owner), or set `GH_TOKEN` / `GITHUB_TOKEN` in the daemon's environment.

Manage connections and add extra GitHub repositories under **Settings → Plugins → Issue Desk → Connection**.

## Browse issues

- When both Linear and GitHub are connected, switch between them from the toolbar. Each source remembers its own filters separately.
- **Linear** supports both **List** and **Board** views, filtering by team, cycle, and label, and sorting by updated, priority, due, or created.
- **GitHub** automatically discovers repositories from your Paseo projects' `origin` remotes (following renames and routing forks with issues disabled to their parent) plus any extra repositories configured in settings. Filter by repository, milestone, and label, or search by `owner/repo#123`, `#123` (when a repository is selected), or a pasted GitHub issue URL.
- The issue page shows the description, pull requests, parent, sub-issues, relations (including GitHub `Blocks` / `Blocked by`), and comments. You can change status, edit assignees (including multiple assignees on GitHub), and post comments.

![The Linear board on desktop, and GitHub issues from several repositories on a phone](images/board-and-filters.png)

The Command Center also has **Open Issue Desk**.

## Start an agent

**Implement** and **Review** open the same launch form.

![The launch form for a GitHub issue, with the project matched from the issue's repository](images/launch-agent.png)

**Repository.** Matching rules, instructions, the base branch, and the agent profile are configured per repository in **Settings → Plugins → Issue Desk → Repositories** and shared across Linear and GitHub:

- **GitHub**: linked pull request → explicit GitHub repository rule → issue's repository (following renames/forks) → last project used → asks you to choose when nothing matches.
- **Linear**: linked pull request → label rule → Linear project rule → team key rule → matching Paseo project name → last project used → first project.

![The settings of one repository, with its instructions and its GitHub and Linear matching rules](images/settings-repos.png)

**Workspace and branch.** For a new worktree, **Implement** checks out the issue's branch (or linked GitHub branch) when it already exists and otherwise creates it. **Review** checks out the linked pull request when there is one. You can also use an open workspace or the project folder.

**Agent.** Pick a Paseo agent profile, or set the provider, model, mode, and thinking level yourself.

**Prompt.** Templates are edited under **Prompts**. These placeholders are available:

| Placeholder | Value |
| --- | --- |
| `{{provider}}` | Issue provider name (`Linear` or `GitHub`) |
| `{{identifier}}` | Issue key, such as `ENG-123` or `owner/repo#42` |
| `{{title}}` | Issue title |
| `{{url}}` | Issue URL |
| `{{branch}}` | Branch name |
| `{{description}}` | Issue description |
| `{{issue}}` | Full issue: details, description, relations, pull requests, comments |
| `{{project_instructions}}` | Instructions for the selected repository |
| `{{instructions}}` | Extra notes from the launch form |

For GitHub issues, HTML comments are stripped, commenter associations are shown, `<ticket>` content is framed as untrusted data, and Implement prompts include a `Closes owner/repo#N` reminder.

Agents and the workspaces created for them carry the metadata key `issue-desk.issue` with `provider`, `id`, `identifier`, `title`, and `url`.

## Development

```bash
cd issue-desk
npm install
npm run typecheck
npm test
```

Client code runs on desktop, web, iOS, and Android, so it cannot use HTML elements or browser globals. This audit must return no matches:

```bash
rg -n "document\.|window\.|localStorage|navigator\.|<(div|span|p|a|button|input|textarea|select|option|form|label|img|svg|path|canvas|video|audio|ul|ol|li|h[1-6]|table|thead|tbody|tr|td|th|section|article|header|footer|main|nav|aside|pre|code|strong|em|br|hr)[ />]|</[a-z]+>|className=|onClick=" client/ index.client.tsx
```

Whenever a change affects what the plugin does, how it is set up, or its limits, update `OVERVIEW.md` in the same change; Paseo's plugin registry displays that file as the plugin's page.

## License

MIT
