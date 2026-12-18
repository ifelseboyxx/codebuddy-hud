# Coding Standards

Review-stage judgement standards for `codebuddy-hud` (enforced during `/code-review`, complementing `pnpm verify` tooling).

## Security & Filesystem Boundaries

- **Positive controls on blocking tests**: Every test verifying that an attack vector or invalid state is blocked (`null`, refusal, or throw) must first assert that the baseline valid payload succeeds.
- **CodeBuddy Config Dir is read-only**: Only `src/cli/wire.ts` mutates `settings.json` (statically fenced, `AST-03`). Collectors never write; Hud Home writes go through `writeFileAtomic`.
- **Fail closed on owned writes, degrade quietly on the hot path**: `wire` / `unwire` / `configure` refuse corrupt JSON and leave it untouched. The status line, `preview` and the MCP tool treat unreadable input as absent and keep rendering.
- **Model-written text is untrusted**: Transcript strings (tool targets, descriptions, todos) pass through `sanitizeTerminalLabel` before rendering; tests for new transcript fields include an escape-sequence payload.

## Test Granularity & Lifecycle Hygiene

- **One behavior per `it`**: Keep unit tests (`__tests__/`) to one behavior and one failure path per `it` (target `<= 500ms`). Keep integration tests (`tests/`) to one end-to-end invariant per `it` (target `~2s`).
- **Hermetic homes**: Tests that touch config, caches or settings point `XDG_CONFIG_HOME`, `XDG_CACHE_HOME` and `CODEBUDDY_CONFIG_DIR` at a temp dir and remove it in `afterEach`.
- **Released persistence formats (`v0.1.0+`)**: Evolve owned formats (`config.json`, `statusline-<hash>.json`, `frames/*.json`, transcript and git caches) with backward compatibility or an explicit fallback; record the introducing version and removal condition on every compatibility branch.

## Cross-Platform Test Portability

- **Cross-platform paths & commands**: Derive expected `statusLine` command strings from the production formatter in `src/cli/wire.ts` instead of hard-coding quoting.
- **CI timing headroom**: Pass explicit timeouts on live subprocess (`git` / `node`) tests and allow 2-vCPU CI scheduling headroom on wall-clock assertions.

## Architecture & Distribution Hygiene

- **Describe boundaries, not caller lists**: Keep `docs/architecture.md` focused on layer boundaries and shared contracts rather than enumerating consumer filenames that drift during refactors.
- **Tracked `dist/` moves with `src/`**: A change to `src/` or build config ships its rebuilt `dist/` in the same commit (ADR-0001).
