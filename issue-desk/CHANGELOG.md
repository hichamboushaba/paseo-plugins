# Changelog

Versions match the npm package and the `issue-desk/v<version>` tags.

## 0.1.0 - 2026-12-31

### Added

- A **Linear** screen (`issue-desk` plugin) showing Linear issues as a list or a board, with search,
  assignee, team, cycle, and label filters, sorting, and paging.
- Remembered view mode and filters (except search text), one-tap × clears on active filters and
  search fields, and cross-team label deduplication by name with group details.
- Anchored, auto-sizing desktop popovers for pickers (and native bottom sheets on compact screens),
  with the selected option pinned at the top for one-tap clearing or unassigning.
- An issue view with the description, pull requests, parent, sub-issues, relations, and comments,
  plus posting comments and changing status or assignee (with **Assign to me**).
- **Implement** and **Review**: start an agent from an issue in a new worktree, an open workspace,
  or the project folder, with a Paseo agent profile or a provider and model of your choice.
- Automatic repository selection from linked pull requests, label, project, and team rules, and
  the last project used for a team.
- Settings for the Linear connection, launch defaults, prompt templates, and per-repository
  instructions and defaults.
