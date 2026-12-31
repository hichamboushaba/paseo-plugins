# Changelog

Versions match the npm package and the `issue-desk/v<version>` tags.

## [Unreleased]

### Changed

- Refreshed the design to match Paseo's own controls: pill buttons, chips, and segmented controls,
  tinted badges, and radio rows for checkout options.
- Pickers show the selected value at the top. Press it there to clear a filter or unassign an issue.
- Team, cycle, and label filters, and search fields, have a × that clears them.

## [0.1.0]

### Added

- A **Linear** screen (`issue-desk` plugin) with Linear issues as a list or a board, search, assignee, team, cycle, and
  label filters, sorting, and paging. Applied filters are remembered.
- An issue page with the description, pull requests, parent, sub-issues, relations, and comments, and a
  box to post a comment.
- Status and assignee changes from the issue page, with **Assign to me**.
- **Implement** and **Review**: start an agent from an issue in a new worktree, an open workspace, or
  the project folder, with a Paseo agent profile or a provider and model of your choice.
- Automatic repository selection from linked pull requests, label, project, and team rules, and the
  last project used for a team.
- Settings for the Linear connection, launch defaults, prompt templates, and per-repository
  instructions and defaults.
