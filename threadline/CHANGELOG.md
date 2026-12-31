# Changelog

Versions match the npm package and the `threadline/v<version>` tags.

## Unreleased

### Added

- **Mark as unread** and **Mark as read** in the row menu for threads and workspaces, backed by
  Paseo's native read state.

### Changed

- Requires Paseo 0.23.0 or later.
- Refreshed the design to match Paseo's own controls: pill buttons and segmented controls, a taller
  search box, and updated header buttons, menus, and dialogs.

## 0.2.1 - 2026-12-30

### Changed

- Archiving a workspace that Paseo blocks, for example because of uncommitted changes or a running
  agent, now shows what would be lost and an **Archive anyway** button instead of only an error.
  **Bulk archive** offers the same for the workspaces it could not archive.
- Requires Paseo 0.22.1 or later.

### Fixed

- The **Remove project…** and archive dialogs said worktree folders were kept. They now say what
  Paseo deletes, and when it refuses to remove a project.

## 0.2.0 - 2026-12-30

### Added

- **Group by** in **Display**: list threads by project (the default), status, host, or most recent.
  Each view keeps its own collapsed headings, and project groups and order stay as they were.
- **Filter**, a new header button: show only the hosts and projects you pick, in every **Group by**
  view. A bar under the search box says what the list is limited to and clears it.
- **Manual** sort in the Project and Host views. Drag threads, workspaces, and hosts into your own
  order on desktop, or use the move actions in their menus on touch devices.
- The second line now tells a worktree from the project path: a worktree icon before the branch
  name for a git worktree, a branch icon for the project path.
- **Display** and **Settings → Threadline** show which host your settings are saved on.

### Changed

- **Branch names** always shows the branch, including `main`, `master`, `trunk`, and branches that
  match the title.
- **No project** chats get a heading per host when they are on more than one host.
- Moved standalone **No project** chats directly below **Pinned**.
- Hidden projects can now start new threads from their **+** button, and starting a thread in a
  hidden project (including from Paseo's composer) unhides it automatically.
- Archiving the last thread in any workspace now offers to archive the workspace too, ignoring
  hidden or orphaned threads.

## 0.1.0 - 2026-12-21

### Added

- First release. Threadline is a project-grouped sidebar view for Paseo. It merges the same
  repository across connected hosts, with a heading per host.
- Nested subagent trees under their parent, even across projects and hosts. A right-edge capsule
  shows rolled-up status (`needs input`, `failed`, `running`, `waiting`). Folding is automatic by
  default; the capsule toggles manual folds, which are saved to the shared layout.
- Pinned threads, custom project groups with colors and icons, and sorting by updated, created, or
  title.
- Drag-and-drop reordering on desktop, and move actions in menus on touch devices.
- Search across titles, workspace names, branches, project names, hosts, and groups, plus attention
  filter chips (`Needs you`, `Running`, `Unread`).
- Keyboard shortcuts for the next thread needing attention, next and previous thread, and sidebar
  search. They can be customized in **Settings → Shortcuts**.
- Smart branch names on each row, hiding default and matching branches.
- Pull request number, state, checks, review decision, and merge conflicts on active PRs, plus
  optional live diff stats.
- A hidden projects section, collapsed empty workspaces per project and host, and a
  **Jump to current** pill.
- Bulk archive from the header, group menu, or project menu, with safety holds for running, waiting,
  pinned, open, and unpushed work.
- Renaming projects, workspaces, and threads, and removing a project or a host's copy of a project,
  without deleting files or worktree folders on disk.
- Density and display options, shared between the **Display** popover and **Settings → Threadline**.
- The Threadline plugin icon.
