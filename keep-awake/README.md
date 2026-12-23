# paseo-keep-awake

Keeps the Paseo daemon host awake while agents, their subagents and their background tasks work, then releases the hold a minute after the last one finishes. It can also hold continuously, stay completely off, and keep the display awake on supported platforms.

See the [changelog](https://github.com/hichamboushaba/paseo-plugins/blob/main/keep-awake/CHANGELOG.md) for release notes.

Requires Paseo `>=0.22.1`.

## Install

Install the published package from npm:

```bash
paseo plugin install npm:paseo-keep-awake
paseo plugin ls keep-awake
```

Or install straight from this repository:

```bash
paseo plugin install github:hichamboushaba/paseo-plugins:keep-awake
```

For local development, install the directory instead:

```bash
paseo plugin install /absolute/path/to/paseo-plugins/keep-awake
```

`paseo plugin ls` should report `keep-awake` as `running`. After changing the source, reload it without restarting the daemon:

```bash
paseo plugin reload keep-awake
```

Paseo plugins are trusted code. The client contribution runs in the app; the server contribution runs on the daemon host with access to that machine.

## Usage

By default, Keep Awake appears in the workspace header: every workspace gets a mode button in its top bar. The icon reflects the current mode, and pressing it opens a popover showing the live hold status, all three mode choices, the display option, and a shortcut to **Settings**. It opens a menu instead of cycling, because with three states a cycling button makes you guess where the next press will land.

You can also add Keep Awake above each agent's composer or to the sidebar, or turn off the header button. In **Settings → Plugins → Keep Awake**, the **Placement** switches control the workspace header, above the composer, sidebar footer, and sidebar header independently.

The above-composer placement adds a pill to the track above each agent's composer with the current mode icon and a live hold label: **Holding** while the host is held, **Error** or **Unsupported** when something is wrong, and **Keep awake** otherwise. Pressing it opens the same mode popover. It is off by default.

The sidebar placements show the same host-wide control as a row with a live hold-status indicator: **Holding** while the host is held, **Error** or **Unsupported** when something is wrong, and **Off** when the mode is off.

![Keep Awake in the sidebar footer with its popover open, beside the mobile bottom sheet](images/sidebar-and-mobile.png)

![Keep Awake controls in the workspace header](images/workspace-menu.png)

![Keep Awake above the composer with its popover open](images/above-composer.png)

| Mode | Behaviour |
| --- | --- |
| **Off** | Never holds the host awake. Turn tracking continues, so switching modes takes effect at once. |
| **While an agent is working** | Holds while any agent, its subagents or its background tasks are working, plus 60 seconds after the last one finishes. This is the default. |
| **Always** | Holds for as long as Paseo is running. |

The Command Center exposes the same controls as four explicit actions: one opens settings, and one selects each mode. Explicit actions work better in a search palette than a single command that cycles through hidden state.

Open **Settings → Plugins → Keep Awake** (or **Settings** at the bottom of the header menu) for the full configuration and live status:

![Keep Awake settings and live status](images/settings.png)

The screen updates live over a plugin subscription and shows the daemon platform, whether a hold is active, how many agents, subagents and background tasks currently require it (or a countdown to release once none do), and the exact command being used.

## Platform support

| Daemon platform | Built-in mechanism | Display option | Tested |
| --- | --- | --- | --- |
| macOS | `caffeinate -i -m [-d] -w <plugin pid>` | Supported with `-d` | macOS 26, Paseo 0.22 |
| Linux | `systemd-inhibit --what=idle --mode=block`, plus `gnome-session-inhibit --inhibit suspend` in a GNOME session | Not supported | Fedora 44 (GNOME 50), Paseo 0.9.1 |
| Windows | PowerShell `SetThreadExecutionState` | Supported with `ES_DISPLAY_REQUIRED` | Argument-level tests only |

Linux requires systemd. Its idle lock is what logind's own idle suspend and KDE honor, but GNOME's auto-suspend ignores it, so the plugin also takes a GNOME session inhibitor. If `gnome-session-inhibit` is installed, the plugin uses `gdbus wait` to detect `org.gnome.SessionManager`, then checks its unique D-Bus owner every 10 seconds while the inhibitor runs. If the session service disappears or restarts under a new owner, the child command exits and the plugin acquires a new inhibitor. GNOME-less hosts skip the watcher and continue using only the logind lock. The D-Bus wait times out about every five minutes to re-check that the plugin process still exists. While the owner query fails or returns nothing, a fallback watcher holds the inhibitor, polls the owner every 10 seconds, and exits as soon as the query succeeds so the plugin can re-acquire. Failed inhibitor attempts are paced at about 30 seconds while the owner is unchanged or still missing.

The built-in logind lock uses `--what=idle` instead of `--what=idle:sleep`. An ordinary user can reliably take the idle lock in headless and non-local contexts, while a sleep lock can require a local session or a polkit rule. Requesting both scopes together would risk losing idle protection when authorization for `sleep` is denied. An unsupported platform still loads the plugin and tracks turns, but it does not spawn a hold unless you provide a custom command.

## Custom command

The optional command replaces the built-in command instead of wrapping it. The plugin splits the value into arguments and spawns the resulting program directly, without a shell.

A useful command must satisfy three properties:

1. It blocks for as long as the hold should remain active.
2. It exits when the plugin sends `SIGTERM`.
3. It should stop on its own if the plugin process dies.

Use the literal `{pid}` placeholder for the third property. It is replaced with the plugin process ID before spawning. For example:

```text
caffeinate -i -m -w {pid}
```

The placeholder is optional, but omitting it means the command has no way to notice that the plugin disappeared. A command that forks and exits immediately is also unsuitable; the settings screen reports that early exit as a command error.

On Linux, to block every kind of suspend while agents work, including manual suspend, use `systemd-inhibit --what=idle:sleep --mode=block tail --pid={pid} -f /dev/null`. Unlike the built-in hold, it needs a local session (or a polkit rule) to take the lock.

Changing the command or toggling **Keep the display on too** while a hold is active keeps the hold alive while switching: the plugin starts the new instance first and stops the old one 10 seconds later. If the new command fails to start, the hold ends with the old instance and the settings screen shows the error. Expect two instances of the command to overlap briefly when the change succeeds.

While a custom command is set, **Keep the display on too** is disabled because there is no built-in command left for that option to modify. Clear the field and apply, or press **Reset**, to restore the platform default.

## How it stays correct

The server contribution listens for `agent.turn.before` and `agent.turn.after`, tracks active agents by ID, and owns one sleep-suppression child process (briefly two while the command changes). A hold can be a small process tree (on Linux, a shell running two inhibitors), so releasing it signals the child's whole process group. Every built-in child watches the plugin PID, and the plugin watches the child, so if either exits, the OS releases the hold.

Subagents can outlive their parent's turn. A Claude agent can end its turn while a backgrounded subagent or workflow keeps working; Paseo reopens the parent's turn as soon as that subagent streams output, but one that stays quiet (inside a single long tool call, for example) leaves the parent idle meanwhile. Codex subagents run on their own threads and never reopen the parent's turn. The plugin therefore also subscribes to the daemon's `agent.provider_subagents.update` feed and holds while any subagent Paseo reports is running.

Background shells and monitors can also outlive the turn that started them, so the plugin subscribes to `agent.background_work.update` alongside the subagent feed and holds while any non-heartbeat background item is running. Heartbeat items are excluded on purpose: a recurring heartbeat would otherwise pin the host awake indefinitely. The status screen counts these as background tasks.

The hold does not drop the instant the last turn, subagent or background task ends. With the display off and a short system sleep timer, macOS commits to idle sleep within seconds of the first moment no assertion exists, and a hand-off (a child agent's turn ending just before the parent it notifies starts its next one) produces exactly that gap for a few milliseconds. The plugin therefore holds for 60 seconds after the last turn, subagent or background task finishes, and releases only if nothing resumes in that window. **Off** still releases at once, and switching back to **While an agent is working** within the window does not bring the hold back.

Changing the command while a hold is active follows the same rule: [Custom command](#custom-command) explains why the plugin starts the replacement before stopping the old one.

Lifecycle delivery is best effort, so event handling alone is not enough. Every 60 seconds the plugin reconciles its trackers against the daemon's running and idle agents in both directions: it acquires holds for starts it missed and releases holds for ends it missed. This reconcile pass covers agent turns and background work (an idle agent can still hold a live shell), using each agent's non-heartbeat background-work count. The plugin API has no way to list subagents, so subagent holds depend on staying subscribed to the feed above; the same 60-second tick retries that subscription if it ever fails. If a query fails, the plugin treats the state as unknown and leaves the hold alone. Staying awake a little too long is harmless, whereas sleeping during a live turn is not.

Immediately after a reload there may not be a `PaseoApi` handle yet. The first reconciliation therefore falls back to `paseo agent ls -g --json`, using the `PASEO_CLI` and `PASEO_HOME` values supplied to the plugin process. Once an SDK handle is available, later reconciliations use it directly. If neither path can list agents, the plugin keeps its current hold state.

Settings are host-scoped and stored at version 2. Existing version 1 values migrate automatically: enabled becomes **While an agent is working**, and disabled becomes **Off**.

## Limitations

- A permission prompt does not end an agent turn, so the host remains awake while that prompt waits for an answer.
- Closing a MacBook lid still sleeps Apple Silicon machines. `caffeinate` cannot override clamshell sleep.
- The plugin prevents sleep; it cannot wake a machine that is already asleep.
- Holds are host-wide. There are no per-workspace or per-provider filters.
- Linux hosts without systemd need a custom command.
- At the GDM login screen, with nobody signed in, GNOME's auto-suspend runs as a different user and can't be held. If the host must stay up there, set GDM's `sleep-inactive-ac-type` to `'nothing'`.
- XFCE and Cinnamon auto-suspend isn't held yet; both ignore the logind idle lock.
- Reload recovery depends on the plugin process being able to run the Paseo CLI until an SDK handle becomes available.
- Heartbeat-only background work does not hold the host awake, by design, so a recurring heartbeat won't pin the host indefinitely. Use **Always** if you rely on one to run unattended.
- Pull-request watches and persistent monitors reported as active background work will keep the host awake until they finish. Switch to **Off** if you want the host to sleep while a long-running watch waits.
- Scheduled runs that start new agents aren't visible to the plugin, so the host can sleep before one fires unless the mode is **Always**.
- After a plugin reload, the subagent feed starts with the first hook or status request, and an already-running subagent is picked up at its next progress update. Background work is also reconciled from the agent list on reload, so a shell that predates the reload is picked up without waiting for its next update.
- A subagent whose final update never reaches the plugin (for example during a reconnect, or one replayed as still running shortly after a daemon restart) keeps the host awake until the plugin reloads.
- Only providers that report subagents and background tasks to Paseo are covered.

## Development

```bash
npm install
npm run typecheck
npm test
```

Both checks must pass before installing or reloading the plugin.

### Releasing

Bump `version` in `package.json` and move the `Unreleased` entries in `CHANGELOG.md` under a
heading for the new version and date in the same commit. Push `main`, then push a tag that matches
the new version:

```bash
git tag keep-awake/v0.1.2
git push origin keep-awake/v0.1.2
```

The tag starts the repository's publish workflow, which checks the tag against `package.json`, runs the checks above, and publishes the package to npm.

Whenever a change affects what the plugin does, how it is set up, or its limits, update
`OVERVIEW.md` in the same change; Paseo's plugin registry displays that file as the plugin's page
and picks it up with the next npm release.

## License

MIT
