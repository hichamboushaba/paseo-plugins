# Account Profiles

Account Profiles runs Claude Code, Codex, and Antigravity agents under separate sign-in profiles. Each profile keeps its own sign-ins, session history, and CLI settings for every provider, so one Paseo daemon can run a work account and a personal account side by side.

## How it works

Each profile maps to a set of provider folders. Isolated profiles get their own Claude Code, Codex, and Antigravity folders under Paseo's data directory. One profile can instead own your existing CLI folders (`~/.claude`, `~/.codex`, and `~/.gemini/antigravity-cli`); you can assign or remove that ownership at any time in Settings, and all other profiles remain isolated.

When Paseo opens a new agent, Account Profiles chooses its profile in this order:

1. The profile picked in the composer before starting the chat.
2. The parent chat's profile, for subagents.
3. The profile assigned to the project.
4. The first routing rule matching the workspace folder, project root, or Git remote (lowest priority number first).
5. The default profile.

The chosen profile is pinned on first open and stays with that chat even if routing rules or defaults change later. Chats can switch to another profile in place for any provider: Account Profiles copies that single chat's saved session (never credentials or settings) to the target profile and reloads the session. The target profile must already be signed in to the chat's provider, and the switch is refused if that cannot be confirmed. While a turn is running, the switch is queued and applies by itself when the turn ends, unless canceled. **Continue in a new chat**, with optional carry-over of recent conversation messages, remains available for every provider.

Before each launch, Account Profiles removes its managed variables from the chat's launch settings and applies only the variables and launch wrapper required by the chosen profile. If `CLAUDE_CONFIG_DIR` or `CODEX_HOME` is already set for the Paseo daemon, the profile that owns your existing CLI logins uses that folder instead of `~/.claude` or `~/.codex`, and a warning in Settings says so. If a profile's folders cannot be prepared, or if the state file is unreadable, the launch fails closed instead of falling back to another account.

Config files seeded into an isolated profile are sanitized once on first copy and never overwritten afterward: Claude Code settings strip login, plugin, marketplace, and credential keys; Codex config strips login and endpoint overrides.

## Setup and requirements

- Paseo 0.21.6 or later.
- macOS is used daily. On Linux the tests pass, but signing in is not verified. Windows is not supported.
- Install the Claude Code (`claude`), Codex (`codex`), and Antigravity (`agy`) CLIs on the daemon host for sign-in.
- Sign in to each provider on a profile using **Sign in** or **Copy command** on the Profiles settings tab.
- Disable the `zerosub` plugin if installed, as both plugins manage provider login environment variables.
- Optional: run `paseo plugin require account-profiles` on the daemon host to refuse starting agents if this plugin stops. Note that a plugin crash then stops the daemon.

No account, token, or API key is required for the plugin itself.

## Capabilities and data access

- **Settings**: four tabs—Profiles, MCPs, Routing, and Display—for creating and editing profiles, assigning existing CLI logins and defaults, sharing host MCP servers with isolated profiles (servers with a stored key only when you share them with a specific profile) and reviewing per-profile MCP sign-in status, setting per-project assignments and routing rules, accepting suggested folder rules, testing routing, viewing diagnostics, and choosing where running chats show their profile (above or inside the composer), and whether the default profile shows.
- **Composer**: an Account profile picker inside the composer on new chats and the New workspace screen that previews what **Auto** will resolve to (for example, `Auto · Work`). Running chats show their profile as a pill above the composer (the default) or a chip inside it. Either opens the reason, sign-in status, in-place switching for all providers (queued while a turn runs), and **Continue in a new chat** with optional carry-over. With the chip, the pill still appears if setup failed. A chat whose account hit a usage limit shows a notice that offers another profile. A queued switch that fails leaves a notice in the chat until dismissed.
- **Sidebar**: each workspace row shows the profiles of its open chats.
- **Usage sidebar**: registers isolated-profile usage sources for Claude Code, Codex, and Antigravity alongside Paseo's own cards for your existing CLI logins. Only signed-in isolated profiles appear, labeled with the profile name and account email, and the profile name is also prefixed to the plan badge because the app does not show account labels on sidebar cards. Claude and Codex refresh automatically; Antigravity refreshes on demand.
- **Commands**: `/profile` slash command (and `/profile settings`) plus Command Center items.
- **Stored locally**: `state.json` in Paseo's data folder keeps profile settings, routing rules, each chat's profile, the account email or ID each profile was last signed in with, which shared MCP servers each profile mirrors, and which servers with keys you shared. Isolated profiles keep their provider folders under the same data folder.
- **Writes to isolated profiles' folders**: a one-time sanitized copy of Claude Code, Codex, and Antigravity settings, links to your shared instructions and skills, mirrored MCP entries in the profile's `.claude.json` and Codex `config.toml`, a copy of a chat's saved session when you switch it, and an Antigravity MCP sign-in when you choose **Copy from**. It also writes the `agy` launch scripts into its own `bin` folder.
- **Writes to your existing CLI folders**: switching a chat to the profile that owns your existing CLI logins copies that chat's saved session into `~/.claude`, `~/.codex`, or `~/.gemini/antigravity-cli`. Choosing **Copy from** for that profile adds the MCP sign-in to `~/.gemini/antigravity-cli/mcp_oauth_tokens.json`. Switching an Antigravity chat also merges pending changes into its original conversation database (a SQLite checkpoint) before copying it. Custom folders you set on a profile are written like that profile's own folders.
- **Deletes**: **Reset data** removes an isolated profile's folder and, on macOS, its Claude Code sign-in in the Keychain. Deleting a profile leaves its folders and sign-ins on disk.
- **Reads**: each profile's provider folders and non-secret account metadata, the account fields of `.claude.json`, `~/.claude/settings.json`, `~/.codex/config.toml` and Antigravity's `settings.json` (to set up new profiles), MCP definitions in `~/.claude.json` and `~/.codex/config.toml`, Antigravity's shared `mcp_config.json` and each profile's `mcp_oauth_tokens.json` (to show MCP sign-in status; token values are not returned to clients), a chat's saved session files and timeline when you switch it or carry a conversation over, macOS Keychain entries for isolated Claude profiles (`Claude Code-credentials-*`) or `.credentials.json`, Codex `auth.json` in memory only (tokens are never logged or returned to clients), and Paseo's `config.json` plugin-enable flag for conflict detection.
- **Runs locally**: `claude auth status --json`, `agy login --status`, `agy usage --json`, `git remote get-url origin` (when Git remote rules exist), `security find-generic-password` (for isolated Claude usage on macOS), `security delete-generic-password` (for **Reset data** on macOS), `claude mcp list`, `codex mcp list --json` and `agy mcp list` on the MCPs tab (these may start local MCP servers or contact remote ones to check them), `sqlite3` when switching an Antigravity chat if it is installed, and the full set of sign-in commands when you open a sign-in terminal (`claude auth login`, `codex login`, `agy acp --login`, `claude mcp login`, `codex mcp login`, and `agy --no-server`).
- **Network requests**: queries Anthropic's OAuth usage endpoint (`api.anthropic.com/api/oauth/usage`) for signed-in isolated Claude profiles and OpenAI's Codex usage endpoint (`chatgpt.com/backend-api/wham/usage`) for signed-in isolated Codex profiles, plus requests made by the provider CLIs themselves, including MCP status checks.
- **Permissions**: server code runs unsandboxed on the daemon host, like all Paseo plugins.

## Limits

- In-place switching copies the chat's full saved session to the target profile and reloads it, leaving the original copy on the old profile; if that history cannot be found, the switch is refused. While a turn is running, a requested switch is queued and applies when the turn ends; queued switches and failed-switch notices are kept in memory, so a daemon restart clears them. **Continue in a new chat** remains available for every provider, with optional conversation carry-over (up to 40,000 characters of recent user and assistant messages).
- Profile choices apply to new chats; existing chats stay on their profile unless switched in place or continued in a new chat.
- Changing the owner asks first and shows how many open chats move or may lose their history.
- MCP servers with a key, password, or token stored in their settings are withheld from isolated profiles (detection is best-effort) unless you share each one with a specific profile. Servers that read a key from an environment variable are copied and use that same key in every profile.
- Antigravity uses one shared MCP config for every profile, including any keys in it; only MCP sign-ins stay separate.
- A profile cannot be deleted or reset while it is the default, owns your existing CLI logins, or has chats that are not archived. Archived chats of a deleted profile do not reopen until you create a profile with the same ID.
- **Reset data** clears an isolated profile's sign-ins and session history while keeping its name, color, and routing rules.
- Only one profile can own the existing CLI logins at a time.
- If the same account is signed in on two profiles, a warning is shown because usage quotas are shared per account.
- Covers Claude Code, Codex, and Antigravity only.
- Account changes are noticed when sign-in status is checked (when a Profiles screen or a chat's status opens, or on Refresh status), not in the background.
- The usage-limit notice is kept in memory, so a Paseo restart clears it.
