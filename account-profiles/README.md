# paseo-account-profiles

Account Profiles keeps Personal, Work, and custom accounts separated across Claude Code, Codex, and Antigravity in Paseo. Each profile maintains its own sign-ins, session history, and CLI settings, and every new chat is automatically routed by composer choice, parent chat, project assignment, folder or Git remote rules, or default profile.

![A chat whose Work account hit its usage limit, with a button to use another profile](images/usage-limit.png)

See [CHANGELOG.md](CHANGELOG.md) for release notes, [OVERVIEW.md](OVERVIEW.md) for the plugin registry summary, and [SPEC.md](SPEC.md) for why the plugin is built the way it is (goal, routing, safety invariants, and settled decisions).

Requires Paseo `>=0.21.6`. macOS is used daily. On Linux the tests pass, but signing in is not verified. Windows is not supported.

## Install

From a checkout of this repository, install the plugin directory by path:

```bash
paseo plugin install /absolute/path/to/paseo-plugins/account-profiles
paseo plugin ls account-profiles
```

`paseo plugin ls` should report `account-profiles` as `running`. After editing source files, reload without restarting the daemon:

```bash
paseo plugin reload account-profiles
```

Paseo plugins are trusted, unsandboxed code: server code runs on the daemon machine with access to its files, processes, and network, and client code runs inside the Paseo app.

## First run

On first run, Account Profiles seeds two profiles:

- **Personal** — uses your existing CLI logins in `~/.claude`, `~/.codex`, and `~/.gemini/antigravity-cli`. Default profile, blue.
- **Work** — isolated plugin-managed folders, amber.

Use **Settings → Plugins → Account Profiles → Profiles** to reassign which profile owns **Existing CLI logins** (or pick **None — all isolated**), change the **Default profile**, rename/recolor profiles, or add more.

Account Profiles keeps its state in `~/.paseo/account-profiles/state.json` (or `$PASEO_HOME/account-profiles/state.json`). That file holds profile settings, routing rules, which profile each chat uses, and the account email or ID each profile was last signed in with.

## Routing order

When a new Claude Code, Codex, or Antigravity agent opens for the first time, the first match wins:

1. **Composer choice** — the profile picked in the composer before starting the chat.
2. **Parent chat** — subagents inherit their parent chat's profile (up to 64 levels).
3. **Project assignment** — explicit profile set under **Routing → Project assignments**.
4. **Routing rules** — lowest priority number first (default `0`). Folder path rules match the agent's working directory, workspace directory, and project root (so Paseo worktrees match their project's path rule). Git remote rules match `origin`; if a Git remote rule exists and `git` fails, the launch fails closed.
5. **Default profile** — the fallback profile marked **Default**.

Chats started before installing Account Profiles (or imported chats) stay on the profile that uses your existing CLI logins, so their history remains readable. A chat keeps its profile when you archive and reopen it. Chats can switch profiles in place from the profile pill or chip, or the `/profile` screen (queued until the current turn ends when busy); hidden Paseo helper agents are routed by their folder without persisting pins.

## Isolation and config sanitization

Isolated profiles live under `~/.paseo/account-profiles/profiles/<profile-id>/` (or `$PASEO_HOME/account-profiles/profiles/<profile-id>/`):

- **Claude Code** — `CLAUDE_CONFIG_DIR` points to the profile's `claude` folder. Symlinks `CLAUDE.md` and `skills/` from `~/.claude` and seeds a one-time sanitized copy of `settings.json` (stripping credentials, login overrides, `CLAUDE_SECURESTORAGE_CONFIG_DIR`, custom API base URLs, plugins, and marketplaces).
- **Codex** — `CODEX_HOME` points to the profile's `codex` folder. Symlinks `AGENTS.md` and `skills/` from `~/.codex` and seeds a one-time sanitized `config.toml` configured for file-based credentials.
- **Antigravity** — runs behind a fail-closed launch wrapper (`agy-wrap`) plus a `PATH` shim (`bin/agy`) passing `--gemini-dir`, `--app-data-dir antigravity-cli`, and `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`. Symlinks `.gemini/config` and seeds a sanitized `settings.json`.

### MCP servers

**Share MCP servers with isolated profiles** is on by default. On launch, Claude Code definitions are copied from `~/.claude.json` and Codex definitions from `~/.codex/config.toml`; profile-only servers remain, host changes replace matching entries, and host removals remove previously mirrored entries. Turning sharing off removes copied servers; ones you added to a profile stay. Servers with a key or password stored in their settings are left out (detection is best-effort) unless you share them with a specific profile on the **MCPs** tab (**Share with \<profile\>**, after a confirmation that names what is shared); servers that read a key from an environment variable are copied and use that same key in every profile. The one-time Codex config seed contains no MCP servers — only the sharing step adds them. Antigravity intentionally symlinks `~/.gemini/config`, so its config and MCP definitions (including any keys in it) are shared by every profile; `antigravity-cli/` credentials and `mcp_oauth_tokens.json` remain isolated, while writes inside `config/` affect the host.

**Share MCP sign-ins (Codex only)** is off by default. Enabling it lets Codex use its default OS keyring or Keychain store across profiles. Concurrent token refreshes can require another login, and tokens previously stored per profile require signing in once more. To use MCP OAuth accounts separately, leave this off and sign in to the MCP server from each profile. Claude Code MCP OAuth sign-ins are per profile; sign in from each isolated profile.

The **MCPs** tab reads Antigravity server definitions and per-profile MCP OAuth tokens to show sign-in status. Its **Sign in** terminal runs `agy --no-server`; type `/mcp` and choose the server. You can opt in per server to **Copy from** another signed-in profile. Antigravity uses rotating refresh tokens, so concurrent use can require signing in again.

Before every launch, managed environment variables (`CLAUDE_CONFIG_DIR`, `CLAUDE_SECURESTORAGE_CONFIG_DIR`, `CODEX_HOME`, `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`, and `PASEO_PROFILE_*`) are removed from the chat's launch settings before applying only what the chosen profile requires. Variables set for the Paseo daemon itself are inherited and cannot be removed: see [Conflicts and warnings](#conflicts-and-warnings). If folder preparation fails or `state.json` is unreadable, launches fail closed.

## Settings, composer, and Usage sidebar

- **Profiles tab**: assign **Existing CLI logins** (changing the owner asks first and shows how many open chats move or may lose their history) and **Default profile**, check sign-in status across all three providers, copy login commands or open a sign-in terminal (Codex and Antigravity open a browser when you use Paseo on its own computer, which needs Paseo 0.23.0, and otherwise show a link and use a code), expand **Folders** per profile, edit/delete profiles, or **Reset data** to wipe an isolated profile's sign-ins (including its Claude Code entry in the macOS Keychain) and history while keeping the profile and its rules. If a profile's sign-in now shows a different account, a warning appears under that provider until you press **OK**.
- **MCPs tab**: review MCP connection and sign-in status by profile, copy a server's login command or open a sign-in terminal, and refresh status after signing in. **Sync now** immediately re-prepares isolated profiles to pick up host MCP changes.
- **Routing tab**: per-project assignments, folder and Git remote routing rules, and a **Test routing** checker.
- **Suggested rules**: shown at the top of the **Profiles** and **Routing** tabs. A folder named after a profile, or whose projects already use one profile, gets a suggested folder rule. **Add rule** creates it, and **Dismiss** hides that suggestion.
- **Display tab**: choose where running chats show their profile (**Above the composer**, the default, or **Inside the composer**), toggle **Show the default profile** for the pill and sidebar badge, see how the Usage sidebar works, check CLI diagnostics, and copy the optional strict mode command.
- **Composer picker**: appears on new draft chats and the New workspace screen for managed providers. Shows what **Auto** will resolve to (for example `Auto · Work`) and why before you start the chat.
- **Composer profile control & `/profile`**: New chats get a picker inside the composer. Running chats show their profile as a pill above the composer (the default, hidden for the default profile unless **Show the default profile** is on) or, with **Inside the composer**, as a chip where the picker was. Either opens the active profile, resolution reason, and sign-in status. With the chip, the pill still appears if setup failed. Chats can **Switch this chat** in place for any provider (copies that single chat's saved session — Claude history including subagent transcripts and saved tool output, the Codex rollout, or the Antigravity conversation database — to the target profile without touching credentials or settings, then restarts the session; the copy on the old profile stays). The target profile must be signed in to the chat's provider (the switch is refused if that cannot be confirmed), and the chat must have no background work running. While a turn is running, the switch is queued instead: the profile shows both names (`Work → Personal`), the queued switch can be canceled, and it applies by itself when the turn ends (a toast confirms success; a failure leaves a dismissible notice in the chat). Every provider also offers **Continue in a new chat** with an optional **Carry over conversation** toggle (off by default).
- **Usage limit notice**: when a chat's last turn fails because its account hit a usage limit, a notice appears under the chat with **Use another profile**. It opens the chat's profile screen, where you pick the profile yourself. The notice clears when the chat's next turn starts, when you switch profiles, or when you archive the chat.
- **Sidebar badge**: each workspace row shows the profiles of its open chats. The default profile appears there only when **Show the default profile** is on.
- **Usage sidebar**: Paseo's own Usage cards cover your existing CLI logins. Account Profiles adds Usage cards for every **signed-in isolated profile** across **Claude**, **Codex**, and **Antigravity**, labeled `<Profile> · <email>`, with the profile name prefixed to the plan badge because the app does not show the account label on sidebar cards. Signed-out profiles stay hidden. Claude and Codex refresh automatically (with `Retry-After` backoff on Claude rate limits); Antigravity refreshes on demand and also populates per-chat session usage for isolated Antigravity chats.

![Switching a chat from Work to Personal](images/switch-chat.png)

![The Profiles tab with a suggested folder rule](images/profiles.png)

## Optional strict mode

To prevent isolated chats from opening if Account Profiles is disabled or crashes, mark the plugin required on the daemon:

```bash
paseo plugin require account-profiles
```

While required, a plugin crash stops the daemon until Account Profiles is running again.

## Conflicts and warnings

- **zerosub**: if `zerosub` is enabled in `~/.paseo/config.json`, a warning banner appears because both plugins modify provider login environments.
- **Environment variables**: warns if `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, or `CLAUDE_SECURESTORAGE_CONFIG_DIR` is set on the daemon, because it may override profile sign-ins. If `CLAUDE_CONFIG_DIR` or `CODEX_HOME` is set, the profile that owns your existing CLI logins uses that folder instead of `~/.claude` or `~/.codex` for launches, sign-in checks, and chat history, and the warning names the folder. Isolated profiles are not affected.
- **Duplicate accounts**: warns when the same account email or ID is signed in across multiple profiles.

## Development

```bash
cd account-profiles
npm install
npm run typecheck
npx tsc --noEmit --noUnusedLocals --noUnusedParameters
npm test
npm pack --dry-run --ignore-scripts
```

Cross-platform client audits (both must return zero matches):

```bash
rg -n "document\.|window\.|localStorage|navigator\.|<(div|span|p|a|button|input|textarea|select|option|form|label|img|svg|path|canvas|video|audio|ul|ol|li|h[1-6]|table|thead|tbody|tr|td|th|section|article|header|footer|main|nav|aside|pre|code|strong|em|br|hr)[ />]|</[a-z]+>|className=|onClick=" client/ index.client.tsx
rg -n "\bclass\s+[A-Za-z]" client/ shared/ index.client.tsx
```

After edits, typecheck, run `paseo plugin reload account-profiles`, and verify `paseo plugin logs account-profiles`.
