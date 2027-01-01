# Changes+

Review Git changes inside Paseo in one scrolling list of files, with a folder sidebar, diff search, full commit message previews, and inline AI discussion threads attached to specific lines.

## How it works

The plugin adds a **Changes+** tab to any Git workspace. Open it from the workspace `+` menu, the Explorer panel menu, the Command Center, or `Cmd+Shift+D` (`Ctrl+Shift+D` on Windows and Linux).

All changed files appear in one list with sticky headers that collapse or expand each file and show its status, line counts, and open thread count. Deleted, binary, lock, generated, and very large files start collapsed. The sidebar docks on wide windows, floats over the diff on narrower split panes, and opens as a sheet on phones. Click a folder name to filter the diff to that folder (click it again or press **Show all** to clear); click the chevron to fold or open the folder in the tree; click a file to expand it and jump straight to it; right-click (or long-press on touch) any file row or diff file header to open the file, open it to the side, reveal it in Files, or copy its path.

Use the scope menu in the top bar to switch between **All changes** (against the base branch), **Uncommitted**, and individual commits ahead of the base branch. Opening the panel on a clean working tree switches to **All changes** on its own. The top bar shows the current branch and shortened base branch, such as `origin/main` or `main`. On desktop, hovering a commit in the scope menu previews its full subject and body when anything is cut off or hidden. When you select a single commit whose subject is clipped or has a body, a collapsible banner above the diff shows the rest of the message.

The diff supports **Unified** and **Split** layouts (on desktop windows 800px or wider), soft-wrapped long lines, syntax and word highlights, and controls to expand surrounding context. Press `Cmd+F` on macOS or `Ctrl+F` elsewhere (or choose **Find in diff** from the **⋯** menu) to search across all visible diff lines, including collapsed files and expanded context. Step through matches with `Enter` and `Shift+Enter`.

To start a thread on desktop, drag or Shift-click line numbers. On touch screens, tap line numbers and press **Comment**. Each thread runs a background Paseo agent with context from a workspace chat of your choice (or **Diff only**). Short chats pass Paseo's fork context directly; longer chats send a compact brief and attach a `search_main_chat` tool. Threads follow moved lines across edits. If those lines change or disappear, the thread stays pinned under its file header marked **Outdated** with the original lines quoted.

New threads start in read-only **Ask** mode, with an **Ask / Edit** switch beside **Start thread** and inside each thread. On Claude and Codex, Ask mode allows file reads inside the repository, local search tools (except `web_search`), and a deny-by-default allowlist of single-command read-only `git`, `rg`, `grep`, `fd`, `find`, `ls`, `cat`, `head`, `tail`, and `wc` commands, while blocking edits and other shell commands. In **Edit** mode, edits inside the repository are approved when no other agent is active in that repo, and **Undo** checks file hashes before restoring the previous state. From any thread or draft comment, **Send to main chat** inserts a summary, the last message, or your draft into the main chat's composer or queues it with `activeTurnBehavior: "queue"`.

## Setup

- Paseo 0.23.0 or later on both daemon and app, with plugins enabled.
- `git` on the daemon host's `PATH`.
- Runs on macOS, Linux, and Windows daemon hosts, and on Paseo Desktop, Web, iOS, and Android clients. No extra accounts, API keys, or plugin settings are needed beyond your configured Paseo agent providers.

## Data access and permissions

Plugin RPCs and subscriptions require `workspace.read` for reading diffs, commits, expanded context, and threads, and `workspace.write` for creating, replying to, updating, undoing, and deleting threads.

The server runs read-only `git` commands inside the workspace repository root to load diffs, commits, and file context, and polls repository status to keep the diff fresh. Thread metadata and latest undo snapshots stay on the Paseo host under the plugin's data directory (`threads.json` and `undo/<threadId>.json`).

Starting a thread creates a hidden background Paseo agent labeled `changes-plus: thread` in the workspace; deleting the thread archives that agent. Selected diff lines, surrounding context, main-chat context (or `search_main_chat` results), and your thread prompts go to the workspace's configured agent provider. Working-tree files are modified only when a thread edits files in **Edit** mode or when you confirm **Undo**.

## Limits

- Paseo does not let plugins replace or extend the native Changes tab, so Changes+ runs as its own panel tab.
- Strict read-only enforcement in **Ask** mode applies to Claude and Codex. Other providers that edit without prompting Paseo show an info notice in the thread instead.
- A permission request already waiting in the UI is not re-checked after you press Allow.
- If a diff exceeds 25,000 lines, remaining files are marked truncated instead of loaded.
- Undo covers working-tree changes to non-ignored UTF-8 text files up to 512 KiB made while no other agent was active and `HEAD` did not move.
- Git staging, discarding individual hunks, and GitHub PR review submission are out of scope for v0.1.0.
