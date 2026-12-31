# Diff Threads

A Paseo plugin for reviewing workspace Git diffs with an IntelliJ-style folder tree, multi-line selection, commit-filter-safe anchors, and inline AI discussion threads that inherit context from your main chat.

## Install from this checkout

```bash
cd diff-threads
npm install
paseo plugin install "$(pwd)"
```

## Development

```bash
cd diff-threads
npm run typecheck && npm test
```

## Key features

- **Folder tree & filtering**: Compact single-child folders (`src/worker/retry`), Folder/Flat toggle, path search, and open-thread counts.
- **Scopes**: Uncommitted changes, Branch vs. base (including uncommitted work), and individual Commits with a horizontal commit strip.
- **Diff viewer**: Unified and Split layouts, syntax highlighting, intraline word highlights, `↑ 30` / `↓ 30` context expansion, and multi-line selection.
- **Inline AI threads**: Background Paseo agents seeded with adaptive main-chat context (`buildForkContext` on short chats, brief + `search_main_chat` tool on long chats), per-thread **Ask / Edit** toggle with repository edit lock, hash-verified **Undo edit**, **Thread Jumper** drawer (`Here`, `Other scopes`, `Outdated` with `View original hunk`), and **Send to main chat** distilled handoff.

## Limits

- Paseo cannot intercept edits made by providers that write files without requesting permission; non-enforced providers display a notice on the thread card.
- A permission request already waiting for user input is not re-checked when you press Allow.
- Git staging and GitHub PR review submission are intentionally out of scope for v0.1.0.
