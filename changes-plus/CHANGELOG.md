# Changelog

Versions match the npm package and the `changes-plus/v<version>` tags.

## 0.2.0 - 2027-01-01

### Added

- Resizable file sidebar on desktop and web (both docked and overlay modes, 180–640px, double-click or keyboard reset, persisted in tab state and `localStorage`), plus full-path hover tooltips on file and folder rows.
- Right-click (desktop) and long-press (touch) file context menu on diff file headers and sidebar file rows with **Open file**, **Open to the side**, **Reveal in Files**, **Copy path**, and **Copy relative path** (matching Paseo's native Changes file menu).
- Model and thinking-level chips (with provider icons) in the thread composer and headers, with new threads inheriting the selected main chat's thinking level.
- Collapsible thinking traces for reasoning entries, grouped and expandable tool-call cards with detailed command/output/diff/error drawers, inline timeline error and notice cards, animated loading indicators, a **Copy** button on completed assistant replies, and a one-click **Full chat** header button.

### Changed

- Folder rows in the file tree now show open thread counts only while collapsed, avoiding repeated badges across open ancestor folders.
- Thread **Edit** mode now defaults to Auto mode when the provider supports it (falling back to Accept Edits) and clears Ask-mode permission restrictions when creating or switching into Edit mode.
- Threads linked to a main chat now set Paseo's native `parent` alongside `background: true` so plugins such as Account Profiles inherit overridden or switched chat profiles automatically, while archived thread agents remain idle and resumable.

## 0.1.1 - 2027-01-01

### Fixed

- Installing from the Paseo marketplace no longer fails with `Could not resolve type dependency "@getpaseo/client"`.

## 0.1.0 - 2026-12-31

### Added

- A **Changes+** workspace panel (`changes-plus` plugin, `paseo-changes-plus` on npm) for Paseo 0.23.0 and later, with a static tab title and `Mod+Shift+D` shortcut.
- One collapsible list of all changed files with sticky headers, plus a folder sidebar that docks on wide desktop windows, floats on split panes, and opens as a sheet on phones.
- Unified and Split diff views with wrapped long lines, syntax and word highlights, expandable context lines, and a pane-scoped `Cmd+F` / `Ctrl+F` diff finder (`Find in diff` in the overflow menu).
- All changes, Uncommitted, and branch-only commit scopes, with branch and base branch shown in the top bar, automatic fallback to All changes on a clean working tree, hover previews for full commit messages in the desktop picker, and a collapsible banner for clipped or multi-line commits.
- Inline AI discussion threads backed by background Paseo agents with main-chat context (`buildForkContext` and `search_main_chat`), plain-Markdown replies, `Enter` / `Shift+Enter` composers, scope-aware re-anchoring and Outdated pinning, a Threads drawer, and **Send to main chat** handoffs.
- Per-thread Ask and Edit modes with deny-by-default read-only search and `git`/`rg` allowlists in Ask mode on Claude and Codex, repository edit locking, and hash-verified Undo.
- Shared Paseo Plugin Kit control styling across dark, black, and light themes, a 512x512 icon, and three 1600x1000 listing screenshots.
