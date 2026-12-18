# ADR-0001: Track Standalone Unhashed `dist/` Bundles on `main`

- **Status**: Accepted
- **Date**: 2026-12-03

## Context

`codebuddy-hud` installs through the CodeBuddy Code plugin marketplace, which is the repository itself:

```bash
codebuddy plugin marketplace add ifelseboyxx/codebuddy-hud
codebuddy plugin install terminal-hud@codebuddy-hud
```

Three constraints follow:

1. The marketplace copies the plugin directory from the Git repository into a versioned plugin cache. It does not run `npm install` or a build script, so whatever runs must already be committed.
2. Running the TypeScript sources directly via Node's type stripping works for a source checkout but is slower on every status line render, and it couples the shipped plugin to the dev-only `tsconfig` and import-extension rules.
3. The status line is spawned on every render, the MCP server once per session. Content-hashed code-split chunks would churn filenames on every commit and let a stale chunk survive next to fresh entry points.

## Decision

1. Build the four entry points (`hud`, `cli`, `mcp`, `index`) with code splitting disabled. The build emits exactly **5 deterministic, unhashed files** in `dist/`: `hud.mjs`, `cli.mjs`, `mcp.mjs`, `index.mjs` and `index.d.mts`. There is no `dist/chunks/`.
2. Track `dist/` on `main` and commit Git index mode `100755` on the three shebang entry points (`dist/hud.mjs`, `dist/cli.mjs`, `dist/mcp.mjs`).
3. In `.gitattributes`, mark `dist/**` as `linguist-generated`, `-diff` and `eol=lf`. This collapses generated diffs and keeps line endings identical across operating systems.
4. Enforce freshness and modes with the read-only `pnpm dist:check`. It runs in CI before `pnpm verify`, in `.husky/pre-push`, and in the tag release workflow.

## Consequences

- Users install and upgrade with the two `codebuddy plugin` commands above. They do not need `pnpm`, a clone or a local build.
- Contributors who change `src/` or build settings run `pnpm build` (or `pnpm verify`) and commit the updated `dist/` together with the source. A stale `dist/` or a wrong file mode is caught before push and again in CI.
- The plugin directory is versioned, so its path changes on every upgrade. The `statusLine` written by `wire` must be refreshed after an upgrade. `status` flags a stale path, and the skill tells the user to run `wire` again.
