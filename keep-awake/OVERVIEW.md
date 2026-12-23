Keep Awake stops the computer running the Paseo daemon from sleeping while agents work, and releases the hold a minute after the last agent, subagent or background task finishes. It prevents sleep but can't wake a machine that is already asleep.

By default each workspace header gets a button that opens a menu with live hold status, three modes (**While an agent is working** by default, **Always**, and **Off**), and a shortcut to Settings. In Settings, you can turn the workspace header, above the composer, sidebar footer, and sidebar header placements on or off independently. The above-composer placement adds a pill to the track above each agent's composer with live hold status and the same mode popover; the sidebar placements show a row with a live hold-status indicator, and you can hide the header button if you prefer. The mode applies to the whole host and is shared by every client. The Command Center has the same choices, and the plugin's settings screen shows whether a hold is active, how many agents, subagents and background tasks need it, and the command in use.

On macOS and Windows you can also keep the display on, which is off by default. On Linux the plugin needs systemd and keeps only the system awake: it takes a systemd idle lock and, in a GNOME session, a GNOME suspend inhibitor, including for a GNOME login that starts after the plugin and after session-manager restarts. On other platforms, or on a Linux host without systemd, set a custom command. It replaces the built-in hold, runs directly without a shell, must keep running for as long as the hold should last, and inherits the daemon's environment.

The plugin watches agent, subagent and background-work activity on the daemon, keeps its options in host-scoped settings, and runs local power-management commands: `caffeinate` on macOS, `systemd-inhibit`, `gnome-session-inhibit` and `gdbus` on Linux, and PowerShell on Windows. Right after a reload it may also run the local Paseo command line to list running agents. It doesn't contact any external service, and no account is needed.

Limits:

- Closing a MacBook lid still puts Apple Silicon Macs to sleep, because `caffeinate` can't override lid-close sleep.
- A pending permission prompt doesn't end a turn, so the host stays awake while the prompt waits.
- Heartbeat-only background work doesn't hold the host awake, so a recurring heartbeat won't pin it forever. Use **Always** if you rely on one to run unattended.
- Pull-request watches and persistent monitors reported as active background work keep the host awake until they finish. Switch to **Off** if you want the host to sleep while a long-running watch waits.
- Scheduled runs that start new agents aren't visible to the plugin, so the host can sleep before one fires unless the mode is **Always**.
- Subagents and background tasks are covered only for providers that report them to Paseo.
- The hold is host-wide; there are no per-workspace or per-provider filters.
- On Linux, GNOME's auto-suspend at the login screen, with nobody signed in, can't be held, and XFCE and Cinnamon auto-suspend isn't held yet.

Requires Paseo 0.22.1 or later.
