# Architecture Overview

This document maps the runtime entry points, module layering, data flow and persistence invariants of `codebuddy-hud`.

## Runtime Entry Points

`codebuddy-hud` compiles to four standalone, unhashed Node ESM bundles plus one declaration file. That is 5 files in `dist/`, with no `dist/chunks/`, tracked on `main` per [ADR-0001](adr/0001-track-standalone-dist-on-main.md). A source checkout can run the same entry points directly from `src/` through Node type stripping.

| Entry point | Bundle | Role |
| :--- | :--- | :--- |
| `src/hud-entry.ts` | `dist/hud.mjs` | CodeBuddy Code `statusLine` command. Reads the stdin JSON, stores the project's Frame, collects transcript and Git data, and prints ANSI lines on every render. |
| `src/cli-entry.ts` | `dist/cli.mjs` | `wire`, `unwire [--purge]`, `status`, `preview [--all] [--live] [--width N]`, `configure`. |
| `src/mcp-entry.ts` | `dist/mcp.mjs` | stdio MCP server registered by `mcpServers` in `.codebuddy-plugin/plugin.json`. It exposes the read-only `hud_status` tool. |
| `src/index.ts` | `dist/index.mjs` + `dist/index.d.mts` | Programmatic API: config schema, `parseStdin`, `formatHud`. |

## Layering

Dependencies flow strictly downward with no cycles. `scripts/validate-architecture.ts` (backed by `scripts/lib/architecture-graph.ts`) derives the layer of each file from its directory:

```text
entry points (hud-entry, cli-entry, mcp-entry, index)
        │
   ┌────┴─────┐
  cli/      mcp/          (no edges between cli/ and mcp/)
   └────┬─────┘
     render/              pure: line modules, width-aware packing, ANSI
        │
   collectors/            read-only: stdin, transcript scan, git, frames, config store
        │
    platform/             paths, terminal width/color, atomic 0o600 writes
        │
     domain/              pure: config schema and presets, model quota, formatting, sanitizing
```

- **`domain/` and `render/`** are pure. They do not import Node I/O modules and do not touch `process.*`, `Date.now()` or zero-arg `new Date()`; the clock is injected as `nowMs`. `render/` stays transitively pure, so the live HUD, `preview`, the MCP tool and `scripts/render-preview-svg.mts` share one renderer.
- **`collectors/`** never mutates the CodeBuddy Config Dir. Its only writes are Hud Home caches through `writeFileAtomic`.
- **`cli/wire.ts`** is the only writer of `settings.json`; it also deletes its own `statusline-<hash>.json` once a restore is on disk. **`cli/sweep.ts`** is the only code that sweeps Hud Home directories. It only touches the real `codebuddy-hud` directory directly under the resolved XDG base (or `~/.cache`, `~/.config`) and refuses a symlink or file in its place.

## Render Pipeline

```text
statusLine stdin JSON ──> parseStdin ──┐
transcript JSONL ──> collectTranscript ┼──> collectRenderInput ──> formatHud ──> lines
git status/diff ──> collectGit ────────┘         (HudRenderInput)     (pure)
```

1. `hud-entry` reads stdin (1 MiB cap, 2 s timeout) and stores the raw JSON as the project's Frame. The width comes from `CODEBUDDY_HUD_WIDTH`, else the controlling terminal (`/dev/tty`, since the host passes pipes and no `COLUMNS`), else `COLUMNS`, else 120.
2. `collectRenderInput` resolves the config and gathers the collector data:
   - **Transcript**: the scan is incremental. Parser state and byte offset are cached per transcript (`transcript-<hash>.json`), and only complete new lines are read. Cache version 3 in v0.1.0 stores request IDs for credit deduplication, pending task call IDs, and full quota model IDs. The first read rebuilds older caches from the transcript. Cached display labels must pass the same terminal and length checks as new labels. A changed device or inode, a smaller file, a changed modification time at the same size, a changed SHA-256 digest of the first and last 4096 bytes of the consumed prefix, or an old or invalid cache triggers a rescan. If a rewrite also grows the file and leaves both windows intact, edits between them can go undetected. Transcripts that do not resolve inside the CodeBuddy Config Dir are ignored. `transcript-parser.ts` dispatches each entry through a registry keyed by its `type`; `cli` (`function_call` / `function_call_result`) and `ptc` (`ptc-execution`) tool calls are normalized into one start/end event pair before they reach the tool, skill, MCP, agent and todo state. `request-perf.ts` folds per-request `providerData.rawUsage` (context, cache, credits, model quota, TTFT, decode speed).
   - **Effort**: `host-effort.ts` reads `reasoningEffort` from the CodeBuddy `settings.json`, the only place the host records it.
   - **Git**: status is cached for 3 s per repository (`git-<hash>.json`). The tracked diff is taken against `HEAD`, or against the empty tree on an unborn branch. Collection respects host global/system gitconfig and XDG ignore files while neutralizing configured `filter.*`/`diff.*` command drivers via bounded two-phase `GIT_CONFIG_COUNT` probing (capped at 256 overrides, fail-closed on overflow); concurrent external gitconfig mutations between the probe and status/diff subprocesses are a documented architectural boundary.
3. `formatHud` renders the enabled Line Modules (at most three, the host's row limit) with one column reserved to avoid wrapping. Lower-priority Inline Segments drop first, and Activity Lines end in an Overflow Indicator. No row starts with indentation, because the host trims every row. Every color comes from one palette table in `render/ansi.ts` and is emitted as truecolor SGR; `formatHud` lowers it to the nearest xterm-256 color or strips it according to the `ColorDepth` the entry point read from `COLORTERM`, `NO_COLOR` and `TERM`.

## Frames and the MCP Tool

Each project render stores `{ stdin, termWidth, atMs, host }` under `~/.cache/codebuddy-hud/frames/`. The filename hashes the CodeBuddy configuration key and project path, case-folded on macOS and Windows. Readers ignore older unscoped frames until the next render.

- `preview --live` re-renders the newest Frame across projects in the active configuration. All presets share one selection.
- `hud_status` re-renders the Frame of the MCP server's project (`CODEBUDDY_PROJECT_DIR`, else the cwd) as plain text, with an optional `width` from 40 to 240. Conflicting session IDs suppress metrics. A missing or unknown ID gives an unverified session label.

Because both re-run the collectors, transcript activity and Git status are current, not frozen at the Frame time.

## Persistence

| File | Owner | Notes |
| :--- | :--- | :--- |
| `~/.config/codebuddy-hud/config.json` | `cli/configure.ts` | Preset plus overrides. The hot path reads it quietly and never writes it. |
| `~/.config/codebuddy-hud/statusline-<hash>.json` | `cli/wire.ts` | Keyed by resolved settings path. Holds the previous value and the installed and preceding commands so an interrupted upgrade can be undone. Only `unwire` removes it after restoring settings. |
| `~/.cache/codebuddy-hud/frames/*.json` | `collectors/last-frame.ts` | One Frame per configuration and project. |
| `~/.cache/codebuddy-hud/transcript-*.json`, `git-*.json` | collectors | Disposable caches, rebuilt on demand. |

On POSIX, writes enforce `0o700` on the Hud Home directories they use. Files are written with mode `0o600` via a temporary file and rename. The HUD preserves existing CodeBuddy directory permissions.

For each recovery record, `wire` and `unwire` create a unique temporary directory next to the record before checking for other writers. They reject a concurrent writer with a live PID and remove their own marker on exit. Markers left by a crashed process are ignored once its PID is inactive. If the OS reuses a PID, the check can reject an operation until that process exits.

When the user removes `statusLine` manually, `unwire` reports `restore-pending` if a prior command exists. A subsequent `wire` preserves the original backup. A different active command stays protected.

## Verification Map

| Concern | Guard |
| :--- | :--- |
| Layer DAG, purity, cycles, unused exports, duplicate helpers | `scripts/validate-architecture.ts` |
| Network, credential, keychain, settings-writer and SQLite fences | `scripts/lib/codebuddy-security-fence.ts` |
| Plugin manifest and its `mcpServers`, marketplace, no root `mcp.json` / `.mcp.json`, supply-chain policy | `scripts/validate-package-hygiene.mts` |
| Official plugin schema | `pnpm validate:plugin` (`codebuddy plugin validate` per manifest, warnings fail except the accepted marketplace `version` warning) |
| Tracked `dist/` freshness, declarations, modes | `scripts/dist-check.mts` |
| MCP protocol | `src/mcp/__tests__/`, `tests/mcp-stdio-contract.test.ts` |
