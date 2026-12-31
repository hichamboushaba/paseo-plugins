# Diff Threads

Review workspace Git diffs in Paseo with an IntelliJ-style folder tree, multi-line selection, commit-safe anchors, and inline AI discussion threads that inherit context from your main chat.

## What it does

- **Folder tree**: Collapsible directory tree with compact single-child paths (`src/worker/retry`), per-folder and per-file `+/-` counts, path filter, Folder/Flat toggle, and open-thread counts.
- **Scopes & commit-safe anchors**: Inspect Uncommitted changes, Branch vs. base (including uncommitted work), or any individual Commit. Threads re-anchor when lines move (`Moved from L74–L76`), stay accessible across scopes via the Thread Jumper, and preserve their original hunk when marked Outdated.
- **Diff viewer**: Unified and Split views (auto-unified on narrow panes), syntax highlighting, intraline word highlights, expandable context (`↑ 30` / `↓ 30`), and multi-line selection (click, Shift-click, gutter pointer-drag on web, two-tap on touch).
- **Inline AI threads with main-chat context**: Start a focused background thread beneath any line range without leaving the diff view. Short chats pass Paseo's fork context directly; long chats pass a structured brief plus a `search_main_chat` lookup tool, with a `Refresh` action to pull newer turns.
- **Per-thread Ask / Edit mode & safe Undo**: Threads start in read-only **Ask** mode. Switch to **Edit** mode to apply small changes directly when no other agent is running in the same repository, live-refreshing the diff in place. **Undo edit** verifies file hashes and blocks if another agent edited or committed concurrently.
- **Send to main chat**: Escalate a thread's distilled takeaway (or send a direct note from the new-thread composer) into the main agent's draft or queue it with `activeTurnBehavior: "queue"`.

## Requirements

- Paseo `0.23.0` or later on both daemon and app, with plugins enabled.
- `git` on the daemon host's `PATH`.

## How to open

- Open **Diff Threads** from the workspace `+` tab menu or Explorer panel menu.
- Press `Cmd+Shift+D` / `Ctrl+Shift+D` or run **Open Diff Threads** in the Command Center.

## What it reads and writes

- Runs read-only `git` commands inside the workspace's repository root to read diffs, commits, and file context.
- Stores thread metadata and latest undo snapshots under Paseo's plugin data directory (`threads.json` and `undo/<threadId>.json`).
- Creates hidden background Paseo agents (labeled `diff-threads: thread`) in the workspace when you start threads, and archives them when you delete a thread.
- Writes working-tree files only when a thread is switched to **Edit** mode and edits files, or when you explicitly confirm **Undo edit**.

## Limits

- Read-only enforcement in **Ask** mode relies on provider permission hooks; providers that edit without prompting Paseo cannot be strictly blocked and show a notice on the thread card.
- A permission request already waiting in the UI is not re-checked after you press Allow.
- Undo covers working-tree changes to non-ignored UTF-8 text files up to 512 KiB made while no other agent was active and `HEAD` did not move.
