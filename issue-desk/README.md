# paseo-issue-desk

Browse Linear issues in Paseo as a list or a board, read them with their comments and pull requests, and start agents that implement or review them with per-repository instructions.

See the [changelog](https://github.com/hichamboushaba/paseo-plugins/blob/main/issue-desk/CHANGELOG.md) for release notes and [OVERVIEW.md](OVERVIEW.md) for the plugin registry page.

Requires Paseo `>=0.23.0` and a Linear personal API key.

![The Linear screen in Paseo, with a filtered issue list beside the selected issue](images/browse-issues.png)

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

## Connect Linear

Open **Linear** in the sidebar and paste a personal API key, which you can create in Linear under **Settings → Security & access**. You can also set `LINEAR_API_KEY` in the daemon's environment. **Settings → Plugins → Issue Desk for Linear → Connection** shows which key is in use and can delete a saved one.

## Browse issues

- **List** has a tab for each status, with counts. In a wide window the selected issue opens beside the list.
- **Board** has a column for each status, in workflow order. In a narrow window the columns stack and can be collapsed.
- Filter by assignee, team, cycle, and label, sort by updated, priority, due, or created, and turn on **Show closed** for finished issues. The view and every filter except the search text are saved on the host, so they are still applied when you come back. Press the × on a team, cycle, or label filter to clear only that one. **Clear** resets the search, team, cycle, label, and closed filters.
- The issue page shows the description, pull requests, parent, sub-issues, relations, and comments. You can post a comment from it.
- Select the status or the assignee on the issue page to change it in Linear. **Assign to me** takes the issue in one step. This needs an API key with write access.

![The board on desktop, and the label filter on a phone](images/board-and-filters.png)

The Command Center also has **Open Linear**.

## Start an agent

**Implement** and **Review** open the same launch form.

![The launch form, with the repository matched from the linked pull request](images/launch-agent.png)

**Repository.** The first match wins:

1. A linked pull request whose GitHub repository is the project's `origin`.
2. A label rule from the Repositories settings.
3. A Linear project rule.
4. A team key rule.
5. A Linear project with the same name as the Paseo project.
6. The last project used for the issue's team.
7. The first project.

Matching rules, instructions, the base branch, and the agent profile are set per repository in **Settings → Plugins → Issue Desk for Linear → Repositories**:

![The settings of one repository, with its instructions and matching rules](images/settings-repos.png)

**Workspace and branch.** For a new worktree, **Implement** checks out the issue's branch when it already exists and otherwise creates it. **Review** checks out the linked pull request when there is one. You can also use an open workspace or the project folder.

**Agent.** Pick a Paseo agent profile, or set the provider, model, mode, and thinking level yourself. The profile comes from the repository's default, then the last one used, then the default in the Connection settings, then the first profile. A profile without a model uses its provider's default model.

**Prompt.** Templates are edited under **Prompts**. These placeholders are available:

| Placeholder | Value |
| --- | --- |
| `{{identifier}}` | Issue key, such as `ENG-123` |
| `{{title}}` | Issue title |
| `{{url}}` | Linear issue URL |
| `{{branch}}` | Branch name |
| `{{description}}` | Issue description |
| `{{issue}}` | Full issue: details, description, relations, pull requests, comments |
| `{{project_instructions}}` | Instructions for the selected repository |
| `{{instructions}}` | Extra notes from the launch form |

If the agent fails to start after its workspace was created, the form switches to that workspace, so a second try does not create another one. The issue moves to In Progress only after the agent has started.

Agents and the workspaces created for them carry the metadata key `issue-desk.issue` with the issue's `id`, `identifier`, `title`, and `url`.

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
