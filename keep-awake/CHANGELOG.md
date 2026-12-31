# Changelog

Versions match the npm package and the `keep-awake/v<version>` tags.

## Unreleased

### Added

- Keep Awake can now sit above each agent's composer. A new **Show above the composer** switch in
  **Settings → Plugins → Keep Awake → Placement** adds a pill to the composer track with the
  current mode icon and live hold status (**Holding**, **Error**, **Unsupported**, or
  **Keep awake**); pressing it opens the same mode popover. It is off by default.

### Changed

- Requires Paseo 0.22.1 or later, up from 0.22.0, and updates `@getpaseo/plugin` and
  `@getpaseo/client` to 0.22.1.
- Refreshed the popover to match Paseo's own menus: a tinted status badge and lighter rows,
  with the selected mode shown by its check mark alone.

## 0.2.0 - 2026-12-22

### Added

- Background shells and monitors left running after a turn now keep the host awake, while recurring
  heartbeats are excluded so they do not pin the host indefinitely. Reconciliation checks idle
  agents for active background tasks too, and the hold reason includes them.
- The workspace header popover now shows live hold status, the current hold reason or command error,
  and a shortcut to **Settings**.
- Keep Awake still appears in the workspace header by default. Three new switches in
  **Settings → Plugins → Keep Awake** turn the workspace header, sidebar footer, and sidebar header
  placements on or off independently. The sidebar rows show a live hold-status indicator.
- Added a plugin icon and updated the listing screenshots for desktop and mobile.

### Changed

- Requires Paseo 0.22.0 or later, up from 0.11.0, and updates `@getpaseo/plugin` and
  `@getpaseo/client` to 0.22.0.
- Status updates now stream over a live plugin subscription instead of polling every 5 seconds,
  ticking once a second only during the release countdown.
- Migrated deprecated `server.on` hooks to async `server.addHook`, moved `Icon` imports to
  `@getpaseo/plugin/client/ui`, and switched the post-reload CLI fallback to Paseo's `execCommand`.
- Updated the header popover and settings screen for Paseo 0.22: scrolling and padding for desktop
  popovers and mobile bottom sheets, a display toggle styled to match the popover, monospace command
  text, error banners, scaled text sizes, and toast messages when applying or resetting a custom
  command.

## 0.1.6 - 2026-12-21

### Fixed

- On Linux, the GNOME suspend inhibitor is re-acquired promptly when the session manager disappears or restarts, including after an initially failed owner query.

## 0.1.5 - 2026-12-16

### Changed

- Requires Paseo 0.11.0 or later, up from 0.9.0-beta.2. The plugin now lists its screenshots for
  Paseo's plugin registry, and older Paseo versions reject that manifest field.

### Fixed

- On Windows, the post-reload agent listing no longer fails with `spawn EINVAL`. Node's `execFile`
  cannot spawn the `.cmd` shim that npm puts on PATH, so the fallback now runs it through
  `cmd.exe` with quoted, verbatim arguments and rejects shell metacharacters.

## 0.1.4 - 2026-10-29

### Fixed

- The plugin now loads in the Paseo mobile app. Before, it failed with "Invalid expression
  encountered".

## 0.1.3 - 2026-10-14

### Fixed

- On Linux, logging in to GNOME after the plugin started now also blocks GNOME's suspend, without
  reloading the plugin. The same happens when you log in again after a GNOME session ends.

## 0.1.2 - 2026-09-27

### Fixed

- On Linux, GNOME no longer suspends the host while agents work. GNOME ignores the logind idle lock
  the plugin used, so the plugin now also takes a GNOME suspend inhibitor.
- Installing from npm or Git no longer fails with "Could not resolve type dependency
  @getpaseo/client".

## 0.1.1 - 2026-09-27

### Added

- First release on npm. The plugin keeps the Paseo daemon's host awake while agents and their
  subagents work, and releases the hold a minute after the last one finishes.
- Three modes: While an agent is working (the default), Always, and Off. On macOS and Windows it can
  also keep the display awake.
