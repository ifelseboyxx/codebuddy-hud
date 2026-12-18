# Contributing to `codebuddy-hud`

Thank you for your interest in contributing to `codebuddy-hud`.

## Prerequisites

- Node.js `^22.20.0 || >=24.0.0`
- `pnpm@11.1.1` (Corepack recommended)

## Development Workflow

```bash
pnpm install --frozen-lockfile
pnpm verify        # lint, format:check, typecheck, validate, build, dist:check, test
pnpm check:fast    # fast static loop during iteration
pnpm verify:fix    # auto-format with oxfmt and run full verify
pnpm dev           # live-reloading preview of README.md, README.zh-CN.md and docs/
```

Run a source checkout as the live status line with `node src/cli-entry.ts wire`.

## Architecture & Engineering Guardrails

1. **Zero external runtime dependencies**: Keep `package.json` `dependencies` and `optionalDependencies` empty (`PKG-01`).
2. **Directory-driven layer DAG (`GRAPH-01..03`)**:
   - `src/domain/**`: pure (no Node I/O, no `process.*`, no `Date.now()` or zero-arg `new Date()`).
   - `src/platform/**`: paths, terminal detection, atomic `0o600` writes.
   - `src/collectors/**`: read-only on the CodeBuddy Config Dir; raw filesystem mutators are forbidden (`AST-03`).
   - `src/render/**`: transitively pure.
   - `src/mcp/**` and `src/cli/**`: independent of each other (no cross-edges).
3. **Security fences (`AST-01..04`)**: no network modules, `fetch` or `WebSocket`; no CodeBuddy Code credential literals or keychain binaries; only `src/cli/wire.ts` writes `settings.json`; no SQLite. See [SECURITY.md](SECURITY.md).
4. **Maintainability limits (`MAINT-01..02`)**: Keep files `<= 500` lines, no pictographic emoji, unit tests in sibling `__tests__/`, integration tests in top-level `tests/`.
5. **`main` tracks `dist/`** ([ADR-0001](docs/adr/0001-track-standalone-dist-on-main.md)): commit the rebuilt `dist/` with every source change.
6. **Commits**: Follow `.commitlintrc.cjs` (`<type>(<scope>): <subject>`); `pnpm cz` guides you.
7. **Review standards**: Read [CODING_STANDARDS.md](CODING_STANDARDS.md), [GLOSSARY.md](GLOSSARY.md), and [docs/architecture.md](docs/architecture.md) before opening a PR.
