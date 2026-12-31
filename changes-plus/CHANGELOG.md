# Changelog

Versions match the npm package and the `changes-plus/v<version>` tags.

## 0.1.0 - 2026-12-31

### Added

- **Changes+** workspace panel (`changes-plus` plugin, `paseo-changes-plus` on npm) for Paseo `>=0.23.0`, with a static **Changes+** tab title and `Mod+Shift+D` shortcut.
- Collapsible multi-file diff list with sticky headers, folder sidebar filtering and file navigation (docked on wide desktop, overlay on split panes, bottom sheet on phones), and Unified/Split layouts with wrapped lines, syntax and word highlights, and context expansion.
- All changes, Uncommitted, and branch-only commit scopes with branch/base display in the top bar, automatic fallback to All changes on a clean working tree, full commit message hover previews in the scope menu, and a collapsible commit banner when viewing a single commit.
- Pane-scoped `Cmd+F` / `Ctrl+F` diff-only text finder (`Find in diff` in the overflow menu) with inline highlights and automatic file expansion on jump.
- Inline AI discussion threads backed by background Paseo agents with adaptive main-chat context (`buildForkContext` and `search_main_chat`), plain-Markdown steering, `Enter` / `Shift+Enter` composers, scope-aware re-anchoring and Outdated pinning, a Threads list, and framed **Send to main chat** handoffs.
- Per-thread **Ask** / **Edit** mode with deny-by-default read-only search and `git`/`rg` allowlists in Ask mode (Claude and Codex), repository edit locking, and hash-verified **Undo**.
- Shared Paseo Plugin Kit control styling across dark, black, and light themes, plus a 512x512 icon and 1600x1000 listing screenshots.
