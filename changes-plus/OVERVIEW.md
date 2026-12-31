# Changes+

The Changes tab in Paseo, upgraded with every changed file in one collapsible list, a folder sidebar to narrow it, multi-line selection, commit-safe anchors, and inline AI discussion threads. Published on npm as `paseo-changes-plus`.

## What it does

- **One list of files**: Every changed file, with a sticky header that shows its status, line counts and open threads even when collapsed. Deleted, binary, lock, generated and very large files start collapsed.
- **Folder sidebar**: Click a folder name to show only its files; click it again, or **Show all**, to clear the filter. The chevron only folds the tree. Clicking a file expands it and scrolls to it. **Find file…** searches the tree without changing the diff.
- **Scopes & commit-safe anchors**: Switch between All changes, Uncommitted and recent commits. Threads follow their lines when code moves. When the lines change, the thread stays on the file marked **Outdated**, with the original lines quoted.
- **Diff viewer**: Unified and Split views, wrapped long lines, syntax and word highlights, and buttons to show more context. If files change while you are selecting lines or writing a reply, the diff waits and offers **Reload**.
- **Inline AI threads with main-chat context**: Select line numbers by dragging, Shift-clicking or tapping, then start a background thread on them. Short chats pass Paseo's fork context directly; long chats pass a structured brief plus a `search_main_chat` lookup tool. Pick the chat, or **Diff only**, in the composer or the **⋯** menu.
- **Threads list**: Opens any thread, switching scope or clearing the filter when needed. A dot on the button shows when a thread needs approval, failed or is running.
- **Per-thread Ask / Edit mode & safe Undo**: New threads default to read-only **Ask** mode. Pick **Edit** next to **Start thread**, or later in the thread, to apply small changes directly when no other agent is running in the same repository, live-refreshing the diff in place. **Undo** verifies file hashes and blocks if another agent edited or committed concurrently.
- **Send to main chat**: Escalate a thread's distilled takeaway (or send a direct note from the new-thread composer) into the main agent's draft or queue it with `activeTurnBehavior: "queue"`.

## Requirements

- Paseo `0.23.0` or later on both daemon and app, with plugins enabled.
- `git` on the daemon host's `PATH`.

## How to open

- Open **Changes+** from the workspace `+` tab menu or Explorer panel menu (the tab title stays **Changes+** while the toolbar shows the active scope).
- Press `Cmd+Shift+D` / `Ctrl+Shift+D` or run **Open Changes+** in the Command Center.

## What it reads and writes

- Runs read-only `git` commands inside the workspace's repository root to read diffs, commits, and file context.
- Stores thread metadata and latest undo snapshots under Paseo's plugin data directory (`threads.json` and `undo/<threadId>.json`).
- Creates hidden background Paseo agents (labeled `changes-plus: thread`) in the workspace when you start threads, and archives them when you delete a thread.
- Sends the selected diff lines, surrounding context, main-chat context (or `search_main_chat` results), and your thread prompts to the workspace's configured agent provider.
- Writes working-tree files only when a thread is switched to **Edit** mode and edits files, or when you confirm **Undo edit**.

## Limits

- Read-only enforcement in **Ask** mode relies on provider permission hooks; providers that edit without prompting Paseo cannot be strictly blocked and show a notice in the thread.
- A permission request already waiting in the UI is not re-checked after you press Allow.
- Undo covers working-tree changes to non-ignored UTF-8 text files up to 512 KiB made while no other agent was active and `HEAD` did not move.
