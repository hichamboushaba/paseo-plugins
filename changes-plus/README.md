# Changes+

The Changes tab in Paseo, upgraded with every changed file in one collapsible list, a folder sidebar to narrow it, multi-line selection, commit-safe anchors, and inline AI discussion threads. Published on npm as `paseo-changes-plus`.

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

- **One list of files**: All changed files with sticky, collapsible headers. Deleted, generated and very large files start collapsed.
- **Folder sidebar**: Click a folder name to show only its files, and its chevron to fold it in the tree. Click a file to jump to it. The sidebar docks when there is room, floats over the code when there is not, and is a sheet on phones.
- **Static tab title**: The panel tab stays labeled **Changes+** while the toolbar shows the active scope.
- **Scopes**: All changes on the branch, Uncommitted, or one commit, from a single menu.
- **Diff viewer**: Unified and Split layouts, wrapped long lines, syntax and word highlights, and more context around each hunk.
- **Inline AI threads**: Drag or Shift-click line numbers (tap them on touch screens), write a comment, and choose **Ask** or **Edit** next to **Start thread**. Threads show as one-line rows until you open one. Edits can be undone after a hash check, and a thread can be sent to the main chat.

## Limits

- Paseo cannot intercept edits made by providers that write files without requesting permission; non-enforced providers show a notice in the thread.
- A permission request already waiting for user input is not re-checked when you press Allow.
- Git staging and GitHub PR review submission are intentionally out of scope for v0.1.0.
