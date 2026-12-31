# Issue Desk for Linear

Browse your Linear issues inside Paseo and start agents on them. View issues as a list or a board, read an issue with its comments and pull requests, then start an agent that implements it or reviews the work.

## How it works

The plugin adds a **Linear** screen to the sidebar. You can search issues, choose between yours, all, and unassigned ones, and filter by team, cycle, and label. The filters you apply are remembered, except the search text. In a wide window the list shows the selected issue beside it. In a narrow window or on a phone, the issue opens over the list.

From an open issue you can change its status, assign it to yourself or anyone in its team, unassign it, and post a comment.

**Implement** and **Review** open a launch form with four parts:

1. **Repository**: a Paseo project. The plugin selects one from a linked GitHub pull request, then from your label, project, and team rules, then from a Linear project with the same name, then from the last project you used for that team. The form shows the reason when there is one.
2. **Workspace and branch**: a new worktree, an open workspace, or the project folder. A new worktree can check out the linked pull request, check out the issue's branch when it exists, or create a branch from a base branch you choose. Review starts from the linked pull request when there is one.
3. **Agent**: a Paseo agent profile, or a provider with a model, mode, and thinking level that you pick. Your last choice is selected next time.
4. **Prompt and options**: extra notes, whether to include the comments, whether to move the issue to In Progress in Linear, and a preview of the final prompt.

If Linear rejects the move to In Progress, the agent still starts and the plugin shows a warning.

## Setup

- Paseo 0.23.0 or later.
- A Linear personal API key. Enter it on the Linear screen or in the plugin's Connection settings, or set the `LINEAR_API_KEY` environment variable for the Paseo daemon.
- At least one project in Paseo, and a signed-in agent provider.

## Settings

- **Connection**: the Linear API key, and the launch defaults for moving issues to In Progress, including comments, where agents work, and the agent profile.
- **Prompts**: the Implement and Review templates, with a list of the placeholders they can use. The issue, repository instructions, and extra notes are added at the end when a template leaves them out.
- **Repositories**: instructions that are added to every prompt for a repository, the Linear team keys, projects, and labels that select it, its default base branch, and its default agent profile.

## Data access

The plugin reads issues, comments, teams, team members, workflow statuses, cycles, and labels from Linear with your API key. It writes to Linear only when you change an issue's status or assignee, post a comment, or have an issue moved to In Progress. A read-only API key can browse issues but not change them. The API key and settings stay on the Paseo host.

It reads Git branches and remotes of your Paseo projects to match pull requests and offer branches. It creates workspaces and agents through Paseo, and stores the issue's ID, key, title, and link on them. The prompt, which contains the issue and optionally its comments, goes to the agent provider you choose.

## Limits

- Every user of the Paseo host shares one Linear API key and one set of settings, including the remembered filters. Changes and comments appear in Linear as the owner of the key. Changing the key needs permission to manage the daemon.
- Status counts and board columns cover the issues loaded so far. **Load more** adds the next page.
- Status and assignee are the only fields you can edit. You cannot create issues or drag them between board columns.
- Only GitHub pull requests can be checked out.
