---
name: hud
description: Set up, check, preview, configure, diagnose, or cleanly uninstall the codebuddy-hud status line, its read-only MCP status tool, and its config in CodeBuddy Code.
---

# `/terminal-hud:hud` — Setup, Customization, Diagnostics & Uninstall

Use this skill to manage `codebuddy-hud` in **CodeBuddy Code**: the live terminal status line, offline previews, presets and the read-only `hud_status` MCP tool.

## Resolve `<PLUGIN_ROOT>` First

Resolve `<PLUGIN_ROOT>` strictly relative to this `SKILL.md` (two directories up from `skills/hud/SKILL.md`, i.e. the skill's base directory followed by `../..`). Never guess `~/.codebuddy/plugins/cache/...`: plugin installs are versioned, and a source checkout lives wherever the user cloned it.

- CLI: `node "<PLUGIN_ROOT>/dist/cli.mjs"` (a source checkout without `dist/` uses `node "<PLUGIN_ROOT>/src/cli-entry.ts"`)
- Status line entry: `<PLUGIN_ROOT>/dist/hud.mjs`
- MCP server: `<PLUGIN_ROOT>/dist/mcp.mjs` (registered by `mcpServers` in the plugin manifest; its tool is `hud_status`)

## 1. Default `/terminal-hud:hud` and `/terminal-hud:hud check` (Read-Only First)

Always inspect before changing anything:

```bash
node "<PLUGIN_ROOT>/dist/cli.mjs" status
node "<PLUGIN_ROOT>/dist/cli.mjs" configure --show
```

Summarize the `statusLine` state:

- `codebuddy-hud (this install)`: active and current.
- `codebuddy-hud (other install: ...)`: an older plugin version or another checkout is wired. If it says `missing`, the status line is broken until `wire` runs again (see setup).
- `foreign` or `not set`: codebuddy-hud is not active.
- An `override:` line: this directory's `.codebuddy/settings.local.json` or `.codebuddy/settings.json` sets its own `statusLine`, and CodeBuddy Code uses it instead of the user-scope one above, so the HUD is not shown in this project. Say which file overrides it; do not edit that file unless the user asks.

Also report the preset and the config and cache paths. If the user asks why a metric is missing, explain from the fidelity table in `README.md` (for example, the last valid quota survives empty updates and is hidden on a model mismatch, and effort shows only when `reasoningEffort` is saved in `settings.json`).

## 2. `/terminal-hud:hud setup` (Activate the Status Line)

CodeBuddy Code plugins cannot set `statusLine` themselves, so setup writes it to `settings.json`:

1. Run (only after the user confirms, since it edits `~/.codebuddy/settings.json` or `$CODEBUDDY_CONFIG_DIR/settings.json`):
   ```bash
   node "<PLUGIN_ROOT>/dist/cli.mjs" wire
   ```
   A foreign `statusLine` is backed up first and restored by `unwire`. An upgrade keeps the original backup when the active command matches the recovery record or the user removed `statusLine`. If another wiring operation is active, let it finish and check `status` before retrying. Stop on a legacy backup error and ask the user to identify its settings file before moving the backup. A corrupt `settings.json` is refused and left untouched.
2. The new status line shows on CodeBuddy Code's next render; no restart is needed. CodeBuddy Code's own footer already shows model, effort, git branch and remaining context. If the user wants to hide those duplicates, tell them about `"tui": { "statusLine": [...] }` in `settings.json` (items `model`, `reasoning`, `agents`, `shortcuts`, `permission`, `thinking`, `shells`, `git-branch`, `context-remaining`, `tokens`; `[]` hides all). Do not change it for them unless asked.
3. **After every plugin upgrade** (`codebuddy plugin update terminal-hud@codebuddy-hud`), run `wire` again from the new `<PLUGIN_ROOT>`: the versioned plugin directory changes and the old path stops existing.
4. **Sandbox fallback**: if writing outside the workspace is blocked, print the exact command above for the user to run with `! <command>` instead of retrying.

## 3. `/terminal-hud:hud preview`, Presets and Settings

- **Preview** (no session needed for fixtures):
  ```bash
  node "<PLUGIN_ROOT>/dist/cli.mjs" preview --all --width 120   # every preset on a fixed sample session
  node "<PLUGIN_ROOT>/dist/cli.mjs" preview --live              # re-render the last real frame at its width
  ```
- **Switch preset** (`full | minimal | zen`; switching drops line/segment overrides):
  ```bash
  node "<PLUGIN_ROOT>/dist/cli.mjs" configure minimal
  ```
- **Toggle lines/segments and settings**:
  ```bash
  node "<PLUGIN_ROOT>/dist/cli.mjs" configure --disable activity --enable todos
  node "<PLUGIN_ROOT>/dist/cli.mjs" configure --disable cost
  node "<PLUGIN_ROOT>/dist/cli.mjs" configure --set maxAgentChips=4
  node "<PLUGIN_ROOT>/dist/cli.mjs" configure --reset
  ```
  Lines: `identity`, `usage`, `activity`, `tools`, `skills`, `mcps`, `agents`, `todos`. CodeBuddy Code shows at most three status rows, so a config holds at most three lines; to add one, disable another in the same command. Segments: `model`, `git`, `duration`, `badges`, `cost` (session credits), `perf`, `context`, `quota`.
- Show the effective config afterwards with `configure --show` and offer a `preview --live`.

## 4. Session Status for the Model (`hud_status` MCP Tool)

Use `hud_status` for context, quota, credits and activity. It re-renders the latest project frame using current settings, Git and transcript data. Report the frame age and preserve any unverified-session label. If sessions differ, wait for this session to refresh. If no frame exists, run `status` and check the result before offering setup. A preset or narrow terminal can hide metrics. The only optional argument is `width` (40..240).

## 5. `/terminal-hud:hud uninstall` (Detach First, Then Remove)

1. **Inspect read-only** with `status` (section 1).
2. **Confirm the cleanup tier** (skip asking only if the user already said `--purge`):
   - **Default**: restores the backed-up `statusLine` (or removes ours) and deletes caches; keeps `~/.config/codebuddy-hud/config.json` for a painless reinstall.
   - **`--purge`**: also deletes `config.json`. Both modes preserve unrelated files and other recovery records.
3. **Run in this order**, so CodeBuddy Code never keeps a `statusLine` pointing at a deleted plugin directory:
   ```bash
   # Step 1: detach the status line and sweep caches (add --purge to remove config.json)
   node "<PLUGIN_ROOT>/dist/cli.mjs" unwire
   # Step 2: remove the plugin (skip for a source checkout)
   codebuddy plugin uninstall terminal-hud@codebuddy-hud
   ```
   If `unwire` reports `restore-pending`, the user removed `statusLine` manually. Keep the backup. Explain that running `wire` followed by `unwire` restores the previous command. Confirm the user wants that command back before restoring it or removing the plugin.

   Stop before Step 2 if `unwire` fails. If `unwire` reports `not-owned`, the active `statusLine` belongs to another tool: leave it alone and say so. Hud Home is left untouched in that case.
4. **Sandbox fallback**: print both commands for the user to run with `! <command>`, noting that Step 1 must run before Step 2.
