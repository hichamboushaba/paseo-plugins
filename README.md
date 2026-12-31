# paseo-plugins

Plugins for [Paseo](https://paseo.sh). Each top-level directory is a self-contained
plugin with its own `paseo-plugin.json`, dependencies, and tests.

| Plugin | What it does |
| --- | --- |
| [account-profiles](account-profiles) | Routes Claude Code, Codex, and Antigravity agents to separate sign-in profiles, with per-project and per-folder rules. |
| [changes-plus](changes-plus) | The Changes tab, upgraded with a folder sidebar, multi-line selection, commit-safe anchors, and inline AI threads. |
| [issue-desk](issue-desk) | Browse Linear issues in a list or board, inspect details and comments, and launch Paseo agents with per-repo instructions. |
| [keep-awake](keep-awake) | Keeps the daemon host awake while agents and their subagents are working. |
| [provider-guard](provider-guard) | Lets you choose which Git repositories each provider may start agents in. |
| [threadline](threadline) | Project-grouped thread sidebar with nested subagents, pins, custom groups, sorting, drag and drop, pull request status, and bulk workspace archiving. |

## Installing a plugin from this checkout

Point Paseo at the plugin's directory, not at the repository root:

```bash
paseo plugin install ./keep-awake
```

## Working on a plugin

Dependencies and test scripts are per-plugin, so run them from inside the
plugin directory:

```bash
cd keep-awake
npm install
npm run typecheck && npm test
```

## Releasing a plugin

Each plugin is published to npm on its own. Bump the plugin's `package.json` version and move the
`Unreleased` entries in its `CHANGELOG.md` under a heading for the new version and date in the same
commit. Then push `main` and a `<plugin>/v<version>` tag, for example `keep-awake/v0.1.2`. The tag
triggers [`.github/workflows/publish.yml`](.github/workflows/publish.yml), which verifies the tag
against `package.json`, runs the plugin's checks, and publishes it with npm provenance.
Whenever a change affects what a plugin does, how it is set up, or its limits, update its
`OVERVIEW.md` in the same change; Paseo's plugin registry displays that file as the plugin's page
and picks it up with the next npm release.
