# Threadline

A project-grouped sidebar view for Paseo with nested subagents, pinned threads,
custom project groups, sorting, drag and drop, pull request status, and bulk
workspace management.

See the [changelog](https://github.com/hichamboushaba/paseo-plugins/blob/main/threadline/CHANGELOG.md) for release notes.

Requires Paseo `>=0.22.1`.

![Threadline sidebar in Paseo](assets/sidebar-overview.png)

## Install

Install the published package from npm:

```bash
paseo plugin install npm:paseo-threadline
paseo plugin ls threadline
```

Or install straight from this repository:

```bash
paseo plugin install github:hichamboushaba/paseo-plugins:threadline
```

For local development, install the directory instead:

```bash
paseo plugin install /absolute/path/to/paseo-plugins/threadline
```

`paseo plugin ls` should report `threadline` as `running`. After changing the source, reload it without restarting the daemon:

```bash
paseo plugin reload threadline
```

Paseo plugins are trusted code. The client contribution runs in the app; the server contribution runs on the daemon host with access to that machine.

## Setup

Install this plugin on **a single host that stays online**. Layout settings
(project groups, order, pins, sorting, display options, hidden projects, and
collapsed headings) live on the host where the plugin is installed, and Paseo
apps load the sidebar view from that host:

- If that host is offline when an app starts, Paseo cannot load this plugin and
  falls back to its built-in sidebar.
- If the plugin is installed on several hosts, each host keeps a separate layout.
  Paseo lists Threadline once and picks one of those hosts itself, so connecting
  another host that has Threadline can make your groups and pins look reset.
  They are still saved on the original host. To get them back, turn Threadline
  off on the other hosts in **Settings → Plugins**.
- **Display** and **Settings → Threadline** show which host the current layout is
  saved on.

After installing, enable it in **Settings → Sidebar → Sidebar view**.

All visual details (grouping, sorting, density, filters, icons, activity time,
heading counts, indent guides, branches, pull request details, and diff stats)
can be configured from either the sidebar's **Display** button or **Settings →
Threadline**.

![Threadline display options, light theme, and mobile view](assets/display-and-themes.png)

## Features

- Groups threads by project and merges the same repository across hosts with a
  heading per host (falling back to shared `remote:` project IDs while host
  project keys are still loading or a host is offline).
- Switches the whole list with **Group by** in **Display**. **Pinned** stays on
  top and **Hidden** at the bottom in every view, and each view keeps its own
  collapsed headings:
  - **Project** (default) — projects and custom project groups, as described
    below.
  - **Status** — `Needs you`, `Running`, `Waiting`, `Unread`, and `Idle`. A
    thread is listed under the most urgent state among itself and its subagents.
    `Idle` shows the first ten threads until you expand it.
  - **Host** — a heading per host with its online state, then that host's
    projects.
  - **Recent** — one flat list.

  **Status** and **Recent** list threads only, with the project name on each
  row. Custom project groups appear in **Project** only.
- Shows a workspace group when a workspace holds two or more top-level threads,
  and shows the workspace name when a workspace is empty.
- When a workspace holds a single top-level thread, displays the workspace title
  (and **Rename** edits the workspace title), except in three cases where it
  falls back to the thread title (and **Rename** edits the thread title):
  1. The workspace title is empty or whitespace.
  2. The workspace title matches the branch name (case-insensitively).
  3. The workspace title matches the project name (case-insensitively).
  Subagents always display and rename their own thread title.
- Supports **Rename workspace** from workspace row menus, **Rename project**
  from project menus, and **Rename** from thread, single-thread workspace, and
  group menus (inline on desktop, sheet on compact/mobile).
- Supports **Remove project…** from project menus and **Remove from this
  host…** from host headings, showing workspace, thread, running, and worktree
  counts alongside a **Hide instead** option. Removal runs `paseo project
  delete` on each online host. Paseo deletes the worktree folders it created
  and keeps their branches and all other files. It refuses while a thread is
  running or a worktree has uncommitted changes.
  Offline hosts are skipped, and the last remaining project on a host must be
  removed from **Settings → Projects**.
- Nests subagents under their parent (even across projects and hosts) with a
  right-edge **subagent capsule** showing total or rolled-up active counts
  (`needs input`, `failed`, `running`, `waiting`) and toggling manual fold
  state. Manual folds are saved to the shared layout (`foldedThreads`); opening
  a subagent temporarily unfolds its parents without changing the saved fold.
  Automatic mode shows up to five active subagents or worktree subagents and
  keeps idle parents on a single row. Provider-internal subagents (such as
  Claude's internal Task helpers) are not exposed by Paseo's public API and are
  not counted.
- Displays **Branch names** on line 2 (controlled by the **Branch names** toggle in
  **Display**), with a **worktree** icon when the workspace is a git worktree and
  a branch icon when it is the project path. Folders without git and a detached
  `HEAD` show no branch. Long branch names truncate in the middle to preserve the
  end.
- Displays pull request number, state, check status, review decision
  (`Approved`, `Changes requested`), and merge conflicts (`Conflicts`) on active
  PRs once per workspace, alongside optional live **Diff stats**
  (`+additions −deletions`).
- Supports **Hide from sidebar** from the project menu, with a collapsible **Hidden**
  section at the bottom of the sidebar to restore individual projects (**Show**)
  or restore all at once (**Show all**). Pinned threads in a hidden project stay
  in **Pinned**. Hidden projects can still start new threads from their **+**
  button, and starting a thread in a hidden project (including from Paseo's
  composer) unhides the project automatically.
- Lists **No project** standalone chats at the top, directly below **Pinned**,
  with a heading per host when they are on more than one host.
- Folds empty workspaces under a collapsible **empty workspaces** row within each
  project/host (expanded automatically while searching or filtering).
- Supports **attention filter chips** below the search bar to filter threads
  needing attention (`Needs you`, `Running`, `Unread`). They are hidden when
  grouping by status.
- **Filter** in the header limits the list to the hosts and projects you pick, in
  every **Group by** view. Several hosts, or several projects, means any of them;
  a host and a project together means both. **Pinned**, **Hidden**, search, the
  attention chips, **Bulk archive**, and the next-attention shortcut follow it. A
  subagent that matches keeps its parent visible, dimmed when the parent does not
  match. Reordering is off while a filter is on. The filter is not saved: it
  clears when the app restarts. Hosts are listed once you have two or more.
- Registers **keyboard shortcuts** (customizable in **Settings → Shortcuts**):
  - `Mod+Shift+U` — Next thread needing attention (`needs_input`, then `failed`,
    then top-level `unread`)
  - `Mod+Alt+ArrowDown` — Next thread in sidebar
  - `Mod+Alt+ArrowUp` — Previous thread in sidebar
  - `Mod+Alt+F` — Focus sidebar search (enables the search bar if hidden)
- Supports pinning, custom project groups with **colors and icons**,
  drag-and-drop ordering on desktop, move actions in menus on touch devices, and
  sorting by updated, created, title, or your own order.
- **Manual** sort, in the **Project** and **Host** views, keeps the order you set
  for the threads and workspaces in a project, the threads in a workspace, **No
  project** chats, and hosts. New threads and workspaces come first until you
  move them.
- Includes polish and utility features:
  - **Search** bar matching titles (both displayed workspace titles and
    underlying thread titles), workspace names, branches, project names, hosts,
    and groups (keeping all descendants of matching groups, hosts, and
    projects).
  - **Jump to current** pill to scroll to the active thread/workspace or reveal
    it from collapsed headings and folds.
  - **Density** selector (Compact, Default, Roomy) in **Display**.
  - **Activity time** relative timestamps on idle threads.
  - **Project icons** rendered with Paseo's native `ProjectIcon` (uploaded or
    detected images, otherwise colored letter avatars matching Paseo across
    all hosts).
  - **Bulk archive** from the header, group menu, or project menu with safety
    holds (`running`, `needs input`, `waiting`, `pinned`, `open`, `open PR`,
    `uncommitted`, `unpushed`), preselection chips, cancellation, and
    skipped/failure summaries, with **Archive anyway** for workspaces that
    Paseo blocks.
  - **Copy branch** and **Copy path** actions in thread and workspace menus.
  - Prompts to archive the workspace when archiving its last thread, ignoring
    hidden or orphaned threads.
  - **Collapse all / Expand all** toggle in the header (disabled while
    searching or filtering).

## Development

```bash
npm install
npm run typecheck
npm test
```

Both checks must pass before installing or reloading the plugin.

Whenever a change affects what the plugin does, how it is set up, or its limits, update
`OVERVIEW.md` in the same change; Paseo's plugin registry displays that file as the plugin's page
and picks it up with the next npm release.

## License

MIT
