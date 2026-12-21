Threadline is a project-grouped sidebar view for Paseo. It groups threads by project, nests subagents under the thread that started them, and adds pins, custom project groups, sorting, drag-and-drop and touch reordering, search, attention filter chips, pull request status, optional diff stats, and bulk workspace archiving.

Projects that share a repository are merged into one heading, even when they are on different hosts, and each host gets its own heading inside that group. Each subagent appears under its parent, even across projects and hosts, with a capsule on the row that shows how many of its subagents need input, failed, are running, or are waiting. Folding is automatic by default: a parent with many active subagents shows up to five of them and folds the rest. Clicking the capsule toggles folding of the parent thread's subagents, and manual folds are saved in the layout. A workspace with two or more top-level threads shows as a group. A workspace with a single top-level thread shows the workspace title, unless the workspace title is empty, matches the branch name, or matches the project name; then the thread title is shown instead. Empty workspaces fold under a collapsible row in each project and host.

Install the plugin on one host that stays online. The layout (project groups, order, pins, sorting, display options, hidden projects, and collapsed headings) is stored on that host, and Paseo apps load the sidebar view from it. If that host is offline when an app starts, Paseo falls back to its built-in sidebar. Installing the plugin on several hosts gives each host a separate layout, and each app uses the first host it loads.

Enable Threadline in **Settings → Sidebar → Sidebar view**. Display options, including density, sorting, filters, icons, activity time, heading counts, indent guides, branch names, pull request details, and diff stats, are available from the sidebar's **Display** button and from **Settings → Threadline**. Keyboard shortcuts are listed in **Settings → Shortcuts**, where they can be changed. Threadline needs no external accounts or tokens.

Threadline reads projects, workspaces, agents, git status, pull request metadata, and diff stats through Paseo's host API. Git status powers the **uncommitted** and **unpushed** holds in Bulk archive. It stores layout and display preferences in host-scoped plugin settings. When a client render fails, the plugin logs the error to the daemon logs, with rate limiting. The plugin also runs Paseo's command line in a terminal on the host, only after you confirm an action: `paseo agent update` when you rename a thread, `paseo project rename` when you rename a project on each online host that has it, and `paseo project delete` when you confirm **Remove project…** on each online host that has it, or **Remove from this host…** on that host alone. Removing a project does not delete files or worktree folders on disk. The plugin does not contact any external third-party service.

Limits:

- Threadline needs one host that stays online. If that host is offline, Paseo shows its built-in sidebar instead.
- Subagents that a provider runs internally, such as Claude's internal Task helpers, are not exposed by Paseo's public API and are not shown.
- Project rename and removal skip hosts that are offline.
- The last remaining project on a host can't be removed from the sidebar. Remove it from **Settings → Projects** instead.
- Removing a project from the sidebar does not delete its files or worktree folders. Use **Bulk archive** first if you want worktree folders removed.

Requires Paseo 0.21.2 or later.
