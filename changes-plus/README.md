# Changes+

The Changes tab in Paseo, upgraded with a collapsible multi-file diff list, a folder sidebar, diff-only text search, full commit message previews, commit-safe anchors, and inline AI discussion threads. Published on npm as `paseo-changes-plus`.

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

## Key features

- **One list of files**: All changed files with sticky, collapsible headers. Deleted, binary, lock, generated, and very large files start collapsed.
- **Folder sidebar**: Click a folder name to filter the diff to that folder, and its chevron to fold it in the tree. Click a file to expand and jump to it. Docks on wide windows, floats on split panes, and opens as a sheet on phones.
- **Scopes and commit messages**: All changes on the branch, Uncommitted, or individual branch commits ahead of the base branch, with branch/base display, automatic fallback to All changes when clean, hover previews for full commit messages in the desktop picker, and a collapsible commit banner when viewing a single commit.
- **Diff viewer and search**: Unified and Split layouts, wrapped long lines, syntax and word highlights, expandable context lines, and a pane-scoped `Cmd+F` / `Ctrl+F` diff-only text finder.
- **Inline AI threads**: Drag or Shift-click line numbers on desktop (or tap on touch screens), choose **Ask** or **Edit** beside **Start thread**, and discuss or apply changes with hash-verified **Undo** and framed **Send to main chat** handoffs. Ask mode enforces a deny-by-default read-only allowlist on Claude and Codex.

## Limits

- Paseo does not let plugins replace the native Changes tab, so Changes+ runs as its own panel tab.
- Strict Ask-mode enforcement applies to Claude and Codex; other providers show an info notice in the thread.
- A permission request already waiting for user input is not re-checked when you press Allow.
- Git staging, discarding hunks, and GitHub PR review submission are out of scope for v0.1.0.
