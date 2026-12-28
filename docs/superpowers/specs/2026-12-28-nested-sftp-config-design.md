# Nested SFTP config discovery design

## Goal

Fork SFTP Neo into a new extension (`sftp-neo-multi`) so `.vscode/sftp.json` is discovered and applied in any folder inside a workspace, not only at the workspace root.

A config file at `<dir>/.vscode/sftp.json` becomes the sync root for `<dir>` and its subtree. The nearest (deepest) config wins for files under it; files outside any nested config fall back to the workspace-root config if one exists.

## Decisions

- Each folder containing `.vscode/sftp.json` is a local sync boundary.
- `context` in a config at `<dir>/.vscode/sftp.json` is resolved relative to `<dir>`. The effective local base is `<dir>/<context>`; with no `context`, it is `<dir>`.
- For a nested config, `privateKeyPath`, `ignoreFile`, hook working directory, and `known_hosts` scope are also anchored to `<dir>`, matching how the root config is anchored to the workspace folder.
- No hardcoded directory exclusions. Discovery scans every directory; directories to skip are controlled by the nearest config's `ignore` key.
- Config creation/change/deletion in an open workspace is picked up without reloading VS Code.

## Discovery

New module/helpers (for example `src/modules/configDiscovery.ts`) locate config files for each workspace folder.

Traversal rules:

1. Start at the workspace folder root. Read `<root>/.vscode/sftp.json` if present and parse its config(s) to obtain the active `ignore` list (union across array entries).
2. Walk directories recursively. Do not hardcode skipping `.git`, `node_modules`, `.vscode`, etc.
3. For each directory below the current config boundary, if the directory matches the active `ignore` patterns, do not descend into it. Configs inside ignored directories are not loaded.
4. When `<dir>/.vscode/sftp.json` exists, its config(s) become the active config for `<dir>` and its descendants: the active `ignore` is replaced by the new config's `ignore` for that subtree.
5. When there is no config anywhere on the path, the active `ignore` is empty and every directory is scanned.
6. Match `ignore` with the existing `ignore` matcher, using paths relative to each active config entry's effective local base (`<dir>/<context>`). A directory is pruned when any active config entry ignores it; directory patterns such as `vendor` or `.git` prune that directory itself.
7. Follow symlinks safely by tracking visited real paths so cycles cannot cause infinite recursion.
8. Deduplicate discovered config files by normalized absolute path across overlapping workspace folders and sort deterministic results.

Config files that fail to read or parse are reported through the existing error reporting path and skipped without preventing other configs from loading.

## Config loading and anchoring

- Extend `FileService` with the source `configPath`.
- Load each `<dir>/.vscode/sftp.json` and create one `FileService` per config entry (array entries are supported as today).
- Create services using `<dir>` as the config's local workspace root, so existing `getBasePath(config.context, configDir)` yields `<dir>/<context>`. Root configs behave as before.
- Extend service manager helpers to dispose/find services by `configPath`.
- Existing longest-prefix trie routing remains the mechanism that makes the nearest config win.
- `package.json` `jsonValidation.fileMatch` changes to `**/.vscode/sftp.json` so nested configs receive schema validation and autocomplete.

## Live reload

- Watch `**/.vscode/sftp.json` for create/change/delete, scoped to workspace folders; coalesce duplicate events (save plus watcher, etc.) with per-workspace debounce.
- On a config event, rescan that workspace folder using the discovery rules and reconcile services:
  - New active config path: load configs and create services.
  - Config path no longer active (deleted or hidden by an ancestor config's `ignore`): dispose services whose `configPath` matches.
  - Changed config path: read and parse first; if valid, dispose and recreate services for that `configPath`; if invalid JSON, keep the old services and report an error.
  - Removing or changing an ancestor config's `ignore` can reveal or hide descendant configs; the rescan handles those additions/removals.
- Refresh Remote Explorer and update the `sftp.hasConfig` context after reconciliation.
- Remove the old `sftp.json` handling branch in `fileActivityMonitor` that disposes every service in the workspace; normal file save/cache/upload behavior stays unchanged.
- Update `isConfigFile` to recognize only files named `sftp.json` directly inside a `.vscode` folder.

## Tests

Add Jest tests covering:

- Discovery of root and nested `.vscode/sftp.json` files.
- No hardcoded directory pruning: configs in `.git`/`node_modules`-named folders are found unless excluded by `ignore`.
- Nearest config `ignore` prunes descendant directories and replaces the parent config's `ignore` for its subtree; missing config means scan everything.
- Symlink loops do not recurse infinitely.
- Nested `context` resolves relative to the config folder.
- Deepest-prefix service selection (nested config wins over root config).
- Reconcile/reload behavior: add/change/delete affects only the matching `configPath`, invalid JSON preserves the previous service.

## Packaging and release

- Create the fork in `D:\code\project\sftp-neo-multi`, keeping the upstream MIT `LICENSE` and crediting SFTP Neo by Philip Daoud in the README.
- `package.json`: `name: sftp-neo-multi`, `displayName: SFTP Neo Multi`, temporary `publisher: local`, `version: 1.0.0`, description mentioning nested config support. Remove upstream repository/bugs/homepage links that would claim the upstream project.
- Keep existing command, setting, and view IDs (`sftp.*`) for drop-in compatibility. Note that the original extension must be disabled/uninstalled when using the fork because IDs collide.
- Verify with `npm ci`, `npm test`, `npm run lint`, `npm run compile`, then package a VSIX with `npx @vscode/vsce package`.
- User updates `publisher` to their Marketplace publisher ID and publishes with their PAT; no credentials are committed or embedded.
