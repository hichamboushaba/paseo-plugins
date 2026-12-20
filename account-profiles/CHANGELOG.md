# Changelog

Versions match the npm package and the `account-profiles/v<version>` tags.

## 0.1.0 - 2026-12-19

### Added

- Per-profile isolation and routing for Claude Code, Codex, and Antigravity agents, seeded with `Personal` (existing CLI logins, default) and `Work` (isolated).
- Fail-closed `agent.open.before` hook with managed env scrubbing, sanitized one-time config seeding, symlinked shared instructions/skills, and a fail-closed `agy-wrap` launch wrapper + `PATH` shim for Antigravity.
- Three-tab Settings UI (**Profiles**, **Routing**, **Display**) with a choice of which profile uses your existing CLI logins, per-provider sign-in status, login terminal / command actions, collapsible folder details, project assignments, routing rules, routing checker, and conflict/duplicate warnings.
- Draft and New workspace composer picker showing live `Auto · <Profile>` resolution previews before starting a chat, plus a per-chat composer pill, **Continue in a new chat**, `/profile` slash command, and Command Center items.
- Consistent isolated-profile Usage sidebar sources for signed-in Claude Code, Codex, and Antigravity profiles (plus per-chat session usage for isolated Antigravity chats).
- In-place profile switching for idle Claude Code chats (`agent.switch-profile`): copies only that chat's saved history (never credentials or settings) and reloads the session, restoring the previous pin if reload fails. Refuses when the target profile is signed out, the chat has a turn or background work running, or its history cannot be found.
- Optional **Carry over conversation** handoff on **Continue in a new chat** (off by default), passing up to 40,000 characters of recent user and assistant messages as the new chat's opening prompt.
- Suggested folder rules, for folders named after a profile or whose projects already use one profile.
- A notice under a chat whose account hit its usage limit, with a button to use another profile. It never switches by itself.
- A warning when a profile is signed in to a different account than before.
- A sidebar badge on each workspace with the profiles of its open chats.
- Tested on macOS and in the Android app. On Linux the tests pass, but signing in is not verified.
