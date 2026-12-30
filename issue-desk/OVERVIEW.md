# Issue Desk

Issue Desk shows your Linear issues inside Paseo and starts agents on them. Browse issues as a list or a board, read an issue with its comments and pull requests, then start an agent that implements it or reviews the work.

## How it works

Issue Desk adds a screen to the sidebar. You can search issues, choose between yours, all, and unassigned ones, and filter by team, cycle, and label. In a wide window the list shows the selected issue beside it. In a narrow window or on a phone, the issue opens over the list.

**Implement** and **Review** open a launch form with four parts:

1. **Repository**: a Paseo project. Issue Desk selects one from a linked GitHub pull request, then from your label, project, and team rules, then from a Linear project with the same name, then from the last project you used for that team. The form shows the reason when there is one.
2. **Workspace and branch**: a new worktree, an open workspace, or the project folder. A new worktree can check out the linked pull request, check out the issue's branch when it exists, or create a branch from a base branch you choose. Review starts from the linked pull request when there is one.
3. **Agent**: a Paseo agent profile, or a provider with a model, mode, and thinking level that you pick. Your last choice is selected next time.
4. **Prompt and options**: extra notes, whether to include the comments, whether to move the issue to In Progress in Linear, and a preview of the final prompt.

If Linear rejects the move to In Progress, the agent still starts and Issue Desk shows a warning.

## Setup

- Paseo 0.23.0 or later.
- A Linear personal API key. Enter it on the Issue Desk screen or in the plugin's Connection settings, or set the `LINEAR_API_KEY` environment variable for the Paseo daemon.
- At least one project in Paseo, and a signed-in agent provider.

## Settings

- **Connection**: the Linear API key, and the launch defaults for moving issues to In Progress, including comments, where agents work, and the agent profile.
- **Prompts**: the Implement and Review templates, with a list of the placeholders they can use. The issue, repository instructions, and extra notes are added at the end when a template leaves them out.
- **Repositories**: instructions that are added to every prompt for a repository, the Linear team keys, projects, and labels that select it, its default base branch, and its default agent profile.

## Data access

Issue Desk reads issues, comments, teams, cycles, and labels from Linear with your API key. It writes to Linear only when you post a comment or have an issue moved to In Progress. The API key and settings stay on the Paseo host.

It reads Git branches and remotes of your Paseo projects to match pull requests and offer branches. It creates workspaces and agents through Paseo, and stores the issue's ID, key, title, and link on them. The prompt, which contains the issue and optionally its comments, goes to the agent provider you choose.

## Limits

- Every user of the Paseo host shares one Linear API key and one set of settings. Changing the key needs permission to manage the daemon.
- Status counts and board columns cover the issues loaded so far. **Load more** adds the next page.
- You cannot create issues, edit their fields, or drag them between board columns.
- Only GitHub pull requests can be checked out.
