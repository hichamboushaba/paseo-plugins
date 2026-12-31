# Changes+

Review Git changes inside Paseo with a collapsible multi-file diff list, a folder sidebar, diff-only text search, commit filtering with full message previews, and inline AI discussion threads anchored to specific lines.

## How it works

Changes+ adds a **Changes+** panel tab to any Git workspace (open it from the workspace `+` menu, the Explorer panel menu, the Command Center, or `Cmd+Shift+D` / `Ctrl+Shift+D`).

- **Collapsible file list and folder sidebar**: Every changed file renders in one scrolling document with sticky, collapsible headers showing status, line counts, and open threads. Deleted, binary, lock, generated, and very large files start collapsed. Click a folder name in the sidebar to filter the diff to that folder (click it again or **Show all** to clear); click the chevron to fold or open the folder in the tree; click a file to expand and jump to it. The sidebar docks on wide windows, opens as an overlay on narrower split panes, and opens as a sheet on phones.
- **Scopes and full commit messages**: Switch between **All changes** (against the base branch), **Uncommitted**, and individual branch commits ahead of the base branch. Opening the panel on a clean working tree switches to **All changes** automatically. The top bar displays the current branch and shortened base branch (for example `origin/main` or `main`). Hovering a commit in the desktop scope menu previews its full subject and body when hidden; selecting a single commit adds a collapsible commit message banner above the diff when the subject is clipped or has a body.
- **Diff viewer and search**: Switch between **Unified** and **Split** layouts (on desktop windows 800px or wider), with soft-wrapped long lines, syntax and intraline word highlights, and buttons to expand surrounding context. Press `Cmd+F` on macOS or `Ctrl+F` elsewhere (or pick **Find in diff** from the **⋯** menu) to search across all visible diff lines, including collapsed files and expanded context, stepping through matches with `Enter` and `Shift+Enter`.
- **Inline AI threads**: Drag or Shift-click line numbers on desktop (or tap line numbers and press **Comment** on touch screens) to start a background Paseo agent thread anchored to those lines. Short workspace chats pass Paseo fork context directly; longer chats pass a compact brief and attach a `search_main_chat` lookup tool. Pick which workspace chat supplies context, or choose **Diff only**, in the composer or the **⋯** menu. Threads track moved lines across edits and stay pinned on their file marked **Outdated** with the original snippet if those lines change.
- **Ask and Edit modes with Undo**: New threads default to read-only **Ask** mode, with an **Ask / Edit** toggle beside **Start thread** and inside each thread. On Claude and Codex, Ask mode permits in-root file reads, local search tools (excluding `web_search`), and a deny-by-default allowlist of single-command read-only `git`, `rg`, `grep`, `fd`, `find`, `ls`, `cat`, `head`, `tail`, and `wc` invocations while blocking edits and other shell commands. In **Edit** mode, edits inside the repository are approved while no other agent is active in that repo, and **Undo** verifies file hashes before restoring the baseline.
- **Send to main chat**: Hand off a thread summary, the last message, or a direct draft comment into the selected workspace chat's composer draft or send it with `activeTurnBehavior: "queue"`.

## Setup

- Paseo `0.23.0` or later on both daemon and app, with plugins enabled.
- `git` available on the daemon host's `PATH`.
- Works on macOS, Linux, and Windows daemon hosts, and on Paseo Desktop, Web, iOS, and Android clients. No extra accounts, API keys, or plugin settings are required beyond your configured Paseo agent providers.

## Data access and permissions

- RPCs and subscriptions use `workspace.read` for reading diffs, commits, expanded context, and threads, and `workspace.write` for creating, replying to, updating, undoing, and deleting threads.
- Runs read-only `git` commands inside the workspace repository root to load diffs, commits, and file context, and polls repository status to refresh diffs live.
- Stores thread metadata and latest undo snapshots locally under Paseo's plugin data directory (`threads.json` and `undo/<threadId>.json`).
- Creates hidden background Paseo agents (labeled `changes-plus: thread`) in the workspace when you start threads, and archives them when you delete a thread.
- Sends selected diff lines, surrounding context, main-chat context (or `search_main_chat` tool results), and your thread prompts to the workspace's configured agent provider.
- Writes working-tree files only when a thread is in **Edit** mode and edits files, or when you confirm **Undo**.

## Limits

- Paseo does not let plugins replace or extend the native Changes tab, so Changes+ runs as its own panel tab.
- Strict read-only enforcement in **Ask** mode applies to Claude and Codex; other providers that edit without prompting Paseo show an info notice in the thread instead.
- A permission request already waiting in the UI is not re-checked after you press Allow.
- Diffs exceeding 25,000 lines mark remaining files as truncated instead of loading them.
- Undo covers working-tree changes to non-ignored UTF-8 text files up to 512 KiB made while no other agent was active and `HEAD` did not move.
- Git staging, discarding individual hunks, and GitHub PR review submission are out of scope for v0.1.0.
