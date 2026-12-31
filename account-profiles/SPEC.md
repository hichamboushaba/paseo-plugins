# Account Profiles — spec

This file is the persistent memory of why Account Profiles exists, what it must
do, and which decisions were already made. Read it before changing routing,
isolation, usage, or the settings and composer UI. `README.md` is the install
and user guide; `OVERVIEW.md` is the registry listing. When this spec and the
README disagree, the code in this directory wins and this file should be fixed.

Source thread: Paseo agent `38dd384a-c436-4485-9e75-9186a9c66191`
("I want you to port my bb plugin … Account Profiles to Paseo"), started
2026-12-19. Original plugins were built in commits `69ce2bb` (add the plugin),
`9087037` (suggest rules, flag limits and account changes), and `adc5c6f`
(remove duplicated and dead code), all on 2026-12-20. The BB original lives at
`../bb-plugins/bb-plugin-account-profiles/` relative to this repository.

## Goal

Port the BB Account Profiles plugin to Paseo with the same workflow and setup:
one Paseo daemon must be able to run Claude Code, Codex, and Antigravity chats
under separate sign-in profiles (for example Personal and Work) side by side,
with each profile keeping its own sign-ins, session history, and CLI settings,
and with every new chat routed to a profile automatically or by an explicit
composer choice.

The pain this solves: without the plugin, a chat silently uses whichever
account the host CLI folders (`~/.claude`, `~/.codex`,
`~/.gemini/antigravity-cli`) happen to be signed in to. Work code can end up on
a personal account, and there is no per-project or per-folder way to say which
account a chat should use.

## Concepts

- **Profile** — a named set of provider sign-ins, one per provider. The first
  run seeds `Personal` (blue, default) and `Work` (amber).
- **Existing CLI logins (host defaults)** — exactly one profile may own the
  host folders `~/.claude`, `~/.codex`, and `~/.gemini/antigravity-cli`
  (`usesHostDefaults`). Settings → Profiles has a top-level picker, **Existing
  CLI logins**, to assign that ownership to any profile or to
  **None — all isolated**. The same choice appears as "use this computer's
  existing folders" in the create/edit profile dialog. Transferring ownership
  is atomic: the previous owner becomes isolated and gets prepared folders.
  This BB-style picker was an explicit user decision, not an implementation
  detail — do not reduce it to a fixed "Personal is host" assumption.
- **Isolated profile** — a profile that does not own the host folders. Its
  provider folders live under
  `$PASEO_HOME/account-profiles/profiles/<profile-id>/` (`~/.paseo/...` by
  default) with restrictive permissions.
- **Default profile** — the fallback profile used when nothing else matches.
  It is a separate setting from host-default ownership.
- **Pin** — once a chat opens, its profile is written to `state.json` and
  stays with that chat even if rules or the default change later. Pins survive
  archiving. Chats that existed before the plugin was installed (or imported
  chats) are pinned to the host-default owner so their history stays readable.

## Providers in scope

Claude Code (`claude`), Codex (`codex`), and Antigravity (`antigravity`).
Nothing else. Antigravity has no config-directory environment variable, so it
runs behind a fail-closed launch wrapper (`agy-wrap`) plus a `PATH` shim that
passes `--gemini-dir` and `--app-data-dir antigravity-cli`.

## Routing order

When a managed agent opens for the first time, the first match wins:

1. **Composer choice** — the profile picked in the composer before the first
   message (`account-profiles.requestedProfileId`).
2. **Parent chat** — subagents inherit their parent chat's profile, following
   the `paseo.parent-agent-id` label chain up to 64 levels.
3. **Project assignment** — an explicit profile set per project in
   Settings → Routing.
4. **Routing rules** — lowest priority number first. Folder path rules match
   the working directory, workspace directory, and project root (so worktrees
   match their project's rule). Git remote rules match the `origin` remote; if
   a Git remote rule exists and `git` fails, the launch fails closed.
5. **Default profile**.

Rule-edge details already settled: a deleted or unknown explicitly requested
profile fails closed (it never falls through to another account); hidden
Paseo helper agents (`workspaceId: null`, no parent) are routed by folder but
their pin is not persisted; macOS path comparison is NFC-normalized.

## Switching an existing chat

Decided in the source thread, in order:

- **Continue in a new chat** (the v1 path, still offered for every provider):
  creates a new chat under the target profile in the same workspace, keeping
  the old chat intact on its original account.
- **Current:** chats of any managed provider can **Switch this chat** in
  place (adopted after inspecting how the `zerosub` plugin switches accounts
  inside the same thread, and deliberately *not* copying its global history
  symlink). Only that single chat's saved session is copied to the target
  profile — Claude transcript including subagent transcripts and saved tool
  output, the Codex rollout file, or the Antigravity conversation database —
  never credentials or settings (the copy on the old profile is never removed
  by switching), then the session reloads under the new
  account with rollback to the old profile if the restart fails. The target
  must be signed in to the chat's provider, and switching is refused while
  non-Paseo background work is running. **While a turn is running, the switch
  is queued instead of refused** (frame 08 design): the pill or chip
  shows "Work → Personal", the queued switch can be canceled, and it applies itself
  at the turn boundary with a toast on success or failure. Queued switches
  are kept in memory only, so a daemon restart drops them.
- **Carry over conversation** (on Continue in a new chat) is an explicit
  per-switch toggle and is **off by default for all providers** (user decision
  during the build). When on, at most 40,000 characters of recent
  user/assistant messages are carried; when off, nothing crosses between
  accounts. The target profile must be signed in to that provider.
- The plugin exists to keep accounts apart, so nothing may move conversation
  data between profiles without the user turning it on for that switch.
- **Phase 0 spike (2026-12-20, real accounts, throwaway chats, since
  archived):** in-place reload switching works for Codex and Antigravity too,
  provided the session is copied first. Without a copy, reload fails cleanly
  ("no rollout found" / "Session not found") and the existing rollback keeps
  the old profile. Codex needs only its rollout file under
  `sessions/YYYY/MM/DD/` copied between homes (both directions verified,
  code word recalled, `CODEX_HOME` followed the pin; heavy encrypted-reasoning
  sessions remain untested). Antigravity needs its conversation SQLite copied
  (`.db` plus `-wal`/`-shm`; the spike checkpointed WAL with sqlite3 first —
  trio-only copying while idle is untested). Also verified: Paseo's own
  provider switcher reopens the session through `agent.open.before` and the
  pin's profile applies to the new provider, while the plugin SDK (0.21.6
  pinned, 0.22.1 latest) exposes no provider-switch method on agent handles —
  only `reload()`. Frame 08 on the Doop canvas designs the queued variant
  (switch requested mid-turn, applied at the turn boundary); Phase 1
  implemented both findings with per-provider session copy in
  `server/session-copy.ts` (Antigravity copies `.db` + `-wal`, not the
  rebuildable `-shm`; its recorded session ids arrive `plugin:`-wrapped and
  are unwrapped to the conversation id before copying). Live-verified through
  the real handler for Codex (both directions, including a queued switch
  applied at the turn boundary) and Antigravity (both directions; the Work
  turn itself was quota-blocked, which also proved routing).

## Usage

Decided during the build, superseding the v1 plan:

- **v1 decision (superseded):** register only an Antigravity global usage
  source and rely on Paseo's built-in Claude/Codex session usage, to avoid
  duplicate Usage cards and Anthropic rate-limit risk.
- **Current:** Account Profiles registers usage sources for all three
  providers for **isolated profiles**, labeled `<Profile> · <email>`, shown
  only while that profile is signed in. Because the app does not render
  account labels on sidebar cards, the profile name is also prefixed to the
  report's plan badge (`<Profile> · <plan>`, or just the profile name when a
  provider has no plan label). Claude and Codex refresh automatically
  (Claude backs off on `Retry-After`); Antigravity refreshes on demand and
  also supplies per-chat session usage for isolated Antigravity chats.
  Paseo's own cards continue to cover the host-default logins.
- A chat whose last turn failed because its account hit a usage limit shows a
  notice with **Use another profile**. The plugin never switches accounts by
  itself when a limit is hit — the user picks the other profile. Sending work
  to a personal account without asking would break the point of the plugin.

## Safety invariants

These are load-bearing; several exist because of bugs found in real testing
and cross-vendor review. Do not "simplify" them away.

- **Fail closed.** If `state.json` is unreadable/corrupt, or an isolated
  profile's folders cannot be prepared, the launch is refused. Never silently
  reseed state or fall back to another account.
- **Scrub, then apply.** Before every launch, managed environment variables
  (`CLAUDE_CONFIG_DIR`, `CLAUDE_SECURESTORAGE_CONFIG_DIR`, `CODEX_HOME`,
  `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`, `PASEO_PROFILE_*`) are removed from the
  launch request, and only what the chosen profile requires is applied. A hook
  cannot unset what the daemon itself inherited, and Paseo finds chat history
  through the same variables, so an inherited `CLAUDE_CONFIG_DIR` or
  `CODEX_HOME` defines where the existing CLI logins live: launches, probes,
  login commands, and session copies all follow it, with a warning. The `agy` shim directory is
  stripped from `PATH` before the real binary is resolved.
- **Sanitize once, never overwrite.** Config copied into a fresh isolated
  profile is sanitized one time (Claude strips credentials, login overrides,
  `CLAUDE_SECURESTORAGE_CONFIG_DIR`, custom API base URLs, plugins, and
  marketplaces; Codex strips login/endpoint overrides) and is never overwritten
  afterward. Shared material (`CLAUDE.md`, `AGENTS.md`, `skills/`) is symlinked
  from the host folders instead of copied.
- **Single routing hook.** Routing, pinning, preparation, and env/wrap
  injection happen in the one `agent.open.before` hook, for both `create` and
  `resume`/`refresh`/`import` opens and for both interactive and history
  purposes. There is no startup bootstrap and no separate create hook.
- **Deletion/reset guards.** A profile cannot be deleted or reset while it is
  the default, owns the existing CLI logins, or still has chats that are not
  archived. Archived and deleted chats do not count (user decision); archived
  chats of a deleted profile must not quietly reopen under a different account
  if the ID is later recreated. **Reset data** wipes an isolated profile's
  sign-ins and history but keeps the profile, its rules, and its routing. On
  macOS that includes its Claude Keychain entry, removed first so a failure
  resets nothing.
- **Switch only to a confirmed sign-in.** Switching or continuing a chat is
  refused unless the target's sign-in is confirmed; a failed check or a
  missing CLI counts as unconfirmed.
- **Conflicts are surfaced, not hidden.** Warnings appear for: the `zerosub`
  plugin also managing provider logins (`enabled` in Paseo config), provider
  API-key/config env vars already set on the daemon, and the same account
  email/ID signed in on two profiles (quotas are shared per account, so two
  profiles can be one account). A warning also appears when a profile's
  sign-in email/ID changes from what it was last seen as, until acknowledged.
- **No automatic anything across accounts.** No auto-switch on usage limits,
  no carry-over by default, no guessing a profile when the picker cannot tell
  (see Known limits).
- **MCP keys are withheld by default.** A server with a key, password, or
  token stored in its settings is not copied to an isolated profile without
  that profile's explicit per-server permission, and turning sharing off
  removes previously copied servers on the next prepare. Detection is
  best-effort heuristics, not a guarantee for unusual setups.

## UI surfaces

- **Settings → Plugins → Account Profiles**, by tab: **Profiles** (existing
  CLI logins and default profile pickers — changing the logins owner asks
  first and shows how many open chats move or may lose their history —
  per-provider sign-in status with sign-in/copy-command actions, with
  code-based sign-in unless Paseo reports the app is on the same computer,
  expandable folders, create/edit/delete/reset), **MCPs** (sharing switches,
  Sync now, per-profile/per-provider server sign-in status, withheld key-carrying
  servers with per-profile share permission), **Routing** (project
  assignments, folder and Git remote rules, a test-routing checker),
  **Display** (show-the-default-profile toggles, usage explanation,
  diagnostics, optional strict-mode command). Suggested folder rules appear at
  the top of Profiles and Routing: a folder named after a profile, or whose
  projects already share one profile, gets a suggestion with **Add rule** /
  **Dismiss**. A suggestion must never override a rule the user wrote.
- **Composer picker** on new draft chats and the New workspace screen. It must
  always say what **Auto** resolves to — e.g. `Auto · Work` plus the reason —
  before the chat starts. A bare "Auto" or "follows project assignments" with
  no profile name is a bug (raised twice in the source thread).
- **Composer profile control**: drafts always get a picker inside the composer.
  For running chats, the Display setting `composerProfilePlacement` picks
  where the profile shows. **above** (default): the pill, hidden for the
  default profile unless the Display toggle is on, opening a popover with the
  active profile, resolution reason, sign-in status, switch and continue
  actions, and a manage link. **inside**: a chip in the composer, opening a
  floating panel with the same content; the pill shows only if setup failed.
  Composer items are not told their chat, so the server writes
  `account-profiles.agentId` into agent metadata after launch through the agent
  handle (the host rejects metadata changes from the open hook). `/profile`
  opens the same information as a status screen.
- **Usage-limit notice** under a chat that hit its account limit.
- **Sidebar workspace badge** showing the profiles of the workspace's open
  chats; the default profile shows there only when the Display toggle is on.
- **Usage sidebar** cards from the plugin's own usage sources (above).
- **Command Center items** and the `/profile` slash command.
- Settings screens must be scannable: the source thread's first UI complaint
  was bad padding in Settings. Keep card insets, row alignment, and button
  hierarchy consistent across tabs, and keep copy short — verbose messages
  were repeatedly sent back for tightening.

The **MCPs** tab (part of 0.1.0) has a **Sharing** section (share host
definitions on launch, on by default; share Codex MCP sign-ins via the OS
store, off by default, with a **Sync now** action) and a **Servers &
sign-ins** section listing, per profile and provider, each MCP server with
its status (actionable servers show copy / sign-in actions; ready ones
collapse behind "N ready / local"; Antigravity adds **Copy from \<profile\>**
when another profile is signed in). Servers with a key or password stored in
their settings are withheld unless shared with that specific profile, and
turning sharing off removes copied servers (profile-added ones stay). Frame
07 on the Doop canvas designs this tab.

## Non-goals and settled scope decisions

- Port the BB workflow and setup; do not invent a different onboarding. In
  particular the host-default picker above is part of the workflow.
- No agent tool and no `bb profiles`-style CLI in v1 — Paseo plugins do not
  support that shape; it was explicitly left out.
- Do **not** mark the plugin required on the user's daemon. Document
  `paseo plugin require account-profiles` as an optional strict mode only.
  (Required mode also means a plugin crash stops the daemon.)
- macOS-first, matching BB and daily use. Linux tests pass, but signing in on
  Linux is unverified — do not claim Linux support beyond that.
- Zero runtime dependencies; `@getpaseo/plugin` and `@getpaseo/client` are
  devDependencies pinned to the Paseo version in `package.json`.
- Leave the sibling `keep-awake` plugin alone when working on this plugin.
- Client and shared code must stay cross-platform React Native: no DOM/HTML
  tags, no `className`/`onClick`, no `class` syntax (both audits in
  `README.md` Development must return zero matches).

## Verification expectations

Any change here should pass, from `account-profiles/`:

- `npm run typecheck` and `npx tsc --noEmit --noUnusedLocals --noUnusedParameters`
- `npm test` (shared, server, and client suites)
- The two cross-platform client audits in `README.md`
- `npm pack --dry-run --ignore-scripts` (no tests or local state in the pack;
  `SPEC.md` is intentionally not in the published `files` list)
- A live check on the daemon (`paseo plugin reload account-profiles`, then
  `paseo plugin ls` / logs) when behavior changes, plus a cross-vendor code
  review for non-trivial changes, per the repository owner's workflow.

Screenshots for the listing must use made-up accounts, never real emails or
tokens.

## Known limits and open questions

- **Phone picker ambiguity:** on a phone, Paseo does not tell the plugin which
  workspace a draft belongs to, and empty "new tab" pages are not drafts. With
  one visible draft the picker names its profile (`Auto · Work`); with drafts
  in several workspaces that resolve differently it lists them
  ("Work in shop-app. Personal in blog.") rather than guessing. Guessing was
  tried and produced wrong accounts, so it was removed.
- Paseo does not tell plugins everything about running background subagents,
  so in-place switching warns/refuses conservatively around running
  background work instead of detecting every case.
- Queued switches, failed-switch notices, and the usage-limit notice are kept
  in memory; a Paseo restart clears them (a restart also ends the running
  turn they wait on).
- Antigravity uses one shared MCP config for every profile, including any
  keys stored in it; only MCP sign-ins stay separate. MCP servers that read a
  key from an environment variable are copied to every profile and therefore
  authenticate as the same account everywhere — sharing discloses this
  instead of blocking the common safe pattern.
- Account-change warnings fire when sign-in status is checked (opening a
  Profiles or status screen, or Refresh status), not in the background.
- The usage-limit notice is kept in memory; a Paseo restart clears it.
- iPhone app behavior was not verified in the source thread (Android emulator
  and phone-width browser checks were); Linux sign-in is unverified.
- Whether the plugin should ever mark itself required, and any BB-CLI parity
  beyond the settings workflow, remain open and were deliberately deferred.

## Design work

Current screens are also posted as editable frames on the Doop canvas
`https://doop.hb-home.cc/c/euMCvq_Ab4` so the UI can be improved later without
reverse-engineering screenshots. When a design change lands in Doop and is
then implemented, update the affected frame here in the same change (see the
repository `README.md` rule for `OVERVIEW.md`, which applies equally to this
file) and keep the canvas frames matching the shipped copy and layout.

## Code map

- `shared/providers.ts`, `shared/types.ts`, `shared/rpc.ts` — provider ids,
  profile/rule shapes, RPC contracts.
- `shared/resolver.ts` — the routing-order resolution.
- `shared/suggestions.ts` — suggested folder rules.
- `server/plugin.ts` — hooks, routing on open, switching, warnings.
- `server/store.ts` — `state.json` load/save and pins.
- `server/isolation.ts`, `server/agy-shim.ts`, `server/sanitize-config.ts` —
  folder preparation, the Antigravity wrapper/shim, one-time config seeding.
- `server/auth-probes.ts`, `server/usage-source.ts`, `server/usage-parsers.ts`
  — sign-in status and usage sources.
- `server/claude-session.ts`, `server/session-copy.ts`,
  `server/transcript.ts` — single-chat session copy for in-place switching
  (per provider) and carry-over text.
- `client/switch-notice.tsx` — toasts when a queued switch lands or fails.
- `client/switch-failure-notice.tsx` — persistent in-chat notice for a failed
  queued switch, until dismissed.
- `server/usage-limit.ts`, `server/git-remote.ts` — limit detection and
  Git-remote rule matching.
- `client/` — settings tabs, composer picker and pill, status screen,
  limit notice, sidebar badge. `index.client.tsx` / `index.server.ts` are the
  entry points.
