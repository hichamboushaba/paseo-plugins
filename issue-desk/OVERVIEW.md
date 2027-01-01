# Issue Desk

Browse your Linear and GitHub issues inside Paseo and start agents on them. Read an issue with its comments, sub-issues, relations, and pull requests, then start an agent that implements it or reviews the work.

## How it works

The plugin adds an **Issue Desk** screen to the sidebar. Connect Linear, GitHub, or both. When both are connected, a switcher in the toolbar moves between them while keeping each source's filters separate.

- **Linear**: browse issues as a list or a board, filter by team, cycle, and label, and sort by updated, priority, due, or created.
- **GitHub**: browse issues across the GitHub repositories of your Paseo projects plus any extra repositories you add in settings. Filter by repository, milestone, and label, or search directly by `owner/repo#123`, `#123` (when a repository is selected), or a pasted issue URL.

In a wide window the list shows the selected issue beside it. In a narrow window or on a phone, the issue opens over the list.

From an open issue you can change its status, assign or unassign people (including multiple assignees on GitHub), and post a comment, provided your token has write access.

**Implement** and **Review** open a launch form with four parts:

1. **Repository**: a Paseo project. For Linear, the plugin matches by linked pull request, label/project/team rules, project name, or last project used. For GitHub, it matches by linked pull request, explicit GitHub repository rules, the issue's repository (following renames and forks), or last project used, and asks you to choose when nothing matches.
2. **Workspace and branch**: a new worktree, an open workspace, or the project folder. A new worktree can check out the linked pull request, check out the issue's branch (or linked GitHub branch) when it exists, or create a branch from a base branch you choose. Review starts from the linked pull request when there is one.
3. **Agent**: a Paseo agent profile, or a provider with a model, mode, and thinking level that you pick. Your last choice is selected next time.
4. **Prompt and options**: extra notes, whether to include the comments, whether to move the issue to In Progress in Linear or assign it to you on GitHub, and a preview of the final prompt. GitHub Implement prompts include a `Closes owner/repo#N` reminder and treat public issue text as untrusted data.

If the tracker rejects the post-launch update, the agent still starts and the plugin shows a warning.

## Setup

- Paseo 0.23.0 or later.
- **Linear**: a personal API key entered on the screen or in Connection settings, or `LINEAR_API_KEY` in the Paseo daemon environment.
- **GitHub**: click **Use GitHub CLI login** when `gh` is logged in on the Paseo host, enter a personal access token, or set `GH_TOKEN` / `GITHUB_TOKEN` in the daemon environment.
- At least one project in Paseo, and a signed-in agent provider.

## Settings

- **Connection**: Linear and GitHub credentials, extra GitHub repositories to include alongside Paseo projects, and launch defaults (Mark In Progress in Linear, Assign to me on GitHub, include comments, isolation, and agent profile).
- **Prompts**: the Implement and Review templates, with a list of available placeholders. The issue, repository instructions, and extra notes are added at the end when a template leaves them out.
- **Repositories**: instructions shared across Linear and GitHub prompts for each Paseo project, matching rules (GitHub repositories, Linear team keys, projects, and labels), default base branch, and default agent profile.

## Data access

The plugin reads issues, comments, labels, members, and related items from Linear and GitHub using your credentials. It writes only when you change an issue's status or assignees, post a comment, or enable a post-launch transition. Credentials and settings stay on the Paseo host (stored separately per provider).

It reads Git branches and remotes of your Paseo projects to discover GitHub repositories, match pull requests, and offer branches. It creates workspaces and agents through Paseo, and stores the issue's provider, ID, key, title, and link on them. The prompt, which contains the issue and optionally its comments, goes to the agent provider you choose.

## Limits

- Every user of the Paseo host shares the configured Linear and GitHub credentials and settings, including remembered filters. Changes and comments appear as the owner of the configured token or `gh` login. Changing credentials needs permission to manage the daemon.
- Board view is currently available for Linear only; GitHub uses list view with status tabs.
- Status counts and board columns cover the issues loaded so far. **Load more** adds the next page.
- Status and assignees are the only fields you can edit. You cannot create issues or close GitHub issues as duplicates with a target issue.
- Only GitHub pull requests can be checked out.
