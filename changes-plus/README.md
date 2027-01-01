# Changes+

A workspace diff review panel for Paseo with a collapsible multi-file diff list, a folder sidebar, diff search, full commit message previews, and inline AI threads attached to specific lines. Published on npm as `paseo-changes-plus`.

## Install from this checkout

```bash
cd changes-plus
npm install
paseo plugin install "$(pwd)"
```

## Development

```bash
cd changes-plus
npm run typecheck && npm test
```

## What it does

- Lists all changed files in one scrollable view with sticky, collapsible headers. Deleted, binary, lock, generated, and very large files start collapsed.
- Adds a folder sidebar that docks on wide windows, floats on split panes, and opens as a sheet on phones. Click a folder name to filter the diff, click the chevron to fold it in the tree, click a file to expand and jump to it, and right-click (or long-press on touch) any file row or diff file header to open it, open it to the side, reveal it in Files, or copy its path.
- Switches between All changes, Uncommitted, and individual commits ahead of the base branch, defaulting to All changes on a clean working tree. Shows the branch and shortened base branch in the top bar, previews full commit messages on hover in the desktop picker, and shows a collapsible banner above the diff when a selected commit has hidden text.
- Supports Unified and Split layouts, wrapped long lines, syntax and word highlights, expandable context lines, and a pane-scoped `Cmd+F` / `Ctrl+F` diff-only finder.
- Runs inline AI threads anchored to selected line ranges (drag or Shift-click on desktop, tap on touch screens) with Ask/Edit modes, deny-by-default read-only allowlists in Ask mode on Claude and Codex, hash-verified Undo, and Send to main chat handoffs.

## Limits

- Paseo does not let plugins replace the native Changes tab, so Changes+ runs as its own panel tab.
- Strict Ask-mode enforcement applies to Claude and Codex; other providers show an info notice in the thread.
- A permission request already waiting for user input is not re-checked when you press Allow.
- Git staging, discarding hunks, and GitHub PR review submission are out of scope for v0.1.0.
