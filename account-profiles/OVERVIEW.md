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

The chosen profile is pinned on first open and stays with that chat even if routing rules or defaults change later. Chats can switch to another profile in place for any provider: Account Profiles copies that single chat's saved session (never credentials or settings) to the target profile and reloads the session. The target profile must already be signed in to the chat's provider. While a turn is running, the switch is queued and applies by itself when the turn ends, unless canceled. **Continue in a new chat**, with optional carry-over of recent conversation messages, remains available for every provider.

Before each launch, Account Profiles clears its managed environment variables and applies only the variables and launch wrapper required by the chosen profile. If a profile's folders cannot be prepared, or if the state file is unreadable, the launch fails closed instead of falling back to another account.

Config files seeded into an isolated profile are sanitized once on first copy and never overwritten afterward: Claude Code settings strip login, plugin, marketplace, and credential keys; Codex config strips login and endpoint overrides.

## Setup and requirements

- Paseo 0.21.6 or later.
- macOS is used daily. On Linux the tests pass, but signing in is not verified.
- Install the Claude Code (`claude`), Codex (`codex`), and Antigravity (`agy`) CLIs on the daemon host for sign-in.
- Sign in to each provider on a profile using **Sign in** or **Copy command** on the Profiles settings tab.
- Disable the `zerosub` plugin if installed, as both plugins manage provider login environment variables.
- Optional: run `paseo plugin require account-profiles` on the daemon host to refuse starting agents if this plugin stops. Note that a plugin crash then stops the daemon.

No account, token, or API key is required for the plugin itself.

## Capabilities and data access

- **Settings**: four tabs—Profiles, MCPs, Routing, and Display—for creating and editing profiles, assigning existing CLI logins and defaults, sharing host MCP servers with isolated profiles and reviewing per-profile MCP sign-in status, setting per-project assignments and routing rules, accepting suggested folder rules, testing routing, viewing diagnostics, and toggling whether the default profile shows in the composer pill and sidebar badge.
- **Composer**: an Account profile picker on new chats and the New workspace screen that previews what **Auto** will resolve to (for example, `Auto · Work`), plus a per-chat pill above running chats showing the active profile, reason, sign-in status, in-place profile switching for all providers (queued while a turn runs), and **Continue in a new chat** with optional conversation carry-over for all providers. A chat whose account hit a usage limit shows a notice that offers another profile.
- **Sidebar**: each workspace row shows the profiles of its open chats.
- **Usage sidebar**: registers isolated-profile usage sources for Claude Code, Codex, and Antigravity alongside Paseo's own cards for your existing CLI logins. Only signed-in isolated profiles appear, labeled with the profile name and account email. Claude and Codex refresh automatically; Antigravity refreshes on demand.
- **Commands**: `/profile` slash command (and `/profile settings`) plus Command Center items.
- **Stored locally**: `state.json` in Paseo's data folder keeps profile settings, routing rules, each chat's profile, and the account email or ID each profile was last signed in with.
- **Reads**: each profile's provider folders and non-secret account metadata, macOS Keychain entries for isolated Claude profiles (`Claude Code-credentials-*`) or `.credentials.json`, Codex `auth.json` in memory only (tokens are never logged or returned to clients), and Paseo's `config.json` plugin-enable flag for conflict detection.
- **Runs locally**: `claude auth status --json`, `agy login --status`, `agy usage --json`, `git remote get-url origin` (when Git remote rules exist), `security find-generic-password` (for isolated Claude usage on macOS), and provider login commands when you open a sign-in terminal.
- **Network requests**: queries Anthropic's OAuth usage endpoint (`api.anthropic.com/api/oauth/usage`) for signed-in isolated Claude profiles and OpenAI's Codex usage endpoint (`chatgpt.com/backend-api/wham/usage`) for signed-in isolated Codex profiles, plus requests made by the provider CLIs themselves.
- **Permissions**: server code runs unsandboxed on the daemon host, like all Paseo plugins.

## Limits

- In-place switching copies the chat's saved session to the target profile and reloads it; if that history cannot be found, the switch is refused. While a turn is running, a requested switch is queued and applies when the turn ends; queued switches are kept in memory, so a daemon restart drops them. **Continue in a new chat** remains available for every provider, with optional conversation carry-over (up to 40,000 characters of recent user and assistant messages).
- Profile choices apply to new chats; existing chats stay pinned unless switched (Claude Code) or continued in a new chat.
- A profile cannot be deleted or reset while it is the default, owns your existing CLI logins, or has chats that are not archived. Archived chats of a deleted profile do not reopen until you create a profile with the same ID.
- **Reset data** clears an isolated profile's sign-ins and session history while keeping its name, color, and routing rules.
- Only one profile can own the existing CLI logins at a time.
- If the same account is signed in on two profiles, a warning is shown because usage quotas are shared per account.
- Covers Claude Code, Codex, and Antigravity only.
- Account changes are noticed when sign-in status is checked (when a Profiles screen or a chat's status opens, or on Refresh status), not in the background.
- The usage-limit notice is kept in memory, so a Paseo restart clears it.
