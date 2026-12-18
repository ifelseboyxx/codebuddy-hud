# Security Policy

`codebuddy-hud` is built around four security red lines enforced at runtime and statically in `pnpm verify`.

## Security Guarantees

1. **Zero credential contact and zero network**:
   - `src/` is statically fenced (`AST-01`, `AST-02`) against importing network modules (`node:http`, `node:http2`, `node:https`, `node:net`, `node:tls`, `node:dgram`, `node:dns`, `undici`), calling `fetch` or `WebSocket`, and spawning OS keychain binaries (`security`, `secret-tool`, `cmdkey`).
   - It never references CodeBuddy Code credentials or account state: `user-state.json`, `local_storage`, `history.jsonl`, `CODEBUDDY_API_KEY`, `CODEBUDDY_AUTH_TOKEN`, `CODEBUDDY_AUTH_SNAPSHOT_PATH`, `apiKeyHelper`, `copilot.tencent.com`, `www.codebuddy.ai` or `codebuddy.cn`.
   - The fence (`scripts/lib/codebuddy-security-fence.ts`) is a static guard against accidental use, not a sandbox. It matches direct imports, calls and literals, so deliberate evasion such as an alias (`const f = fetch; f()`), a computed member or a concatenated string passes it; code review is the control for that.
   - Context, quota and credits come only from the JSON CodeBuddy Code pipes to the status line and from the session transcript; effort comes from `reasoningEffort` in `settings.json`, read without touching any other key. Runtime `dependencies` and `optionalDependencies` are empty (`PKG-01`), and SQLite is never loaded (`AST-04`).
2. **Read-only CodeBuddy Config Dir**:
   - Config and caches live in Hud Home (`~/.config/codebuddy-hud`, `~/.cache/codebuddy-hud`), with atomic file writes. On POSIX, writes enforce `0o700` on HUD directories and use `0o600` for files.
   - Recovery records are scoped to the resolved settings path. `unwire` checks the exact recorded command and deletes the record only after restoring settings. Without a record it only removes the exact command of this installation. Unscoped development backups require manual review.
   - Transcripts are only read when they resolve inside the CodeBuddy Config Dir. Git respects host global/system gitconfig and XDG ignore files while running with `--no-optional-locks`, `safe.bareRepository=explicit`, `core.fsmonitor=false`, an empty hooks path, no external diff/textconv drivers, and bounded two-phase neutralization of configured `filter.*`/`diff.*` commands (concurrent external gitconfig mutations between probe and comparison are an accepted boundary).
3. **Single, ownership-checked settings writer**:
   - Only `src/cli/wire.ts` mutates `settings.json` (`AST-03`), and only its `statusLine` key. A foreign `statusLine` is backed up before replacement; corrupt JSON is refused and left untouched.
   - `unwire` removes a `statusLine` only when it runs a codebuddy-hud entry point, and deletes the backup only after the restore is on disk.
   - The read-only MCP tool (`readOnlyHint: true`) re-renders the project's latest Frame in the current CodeBuddy configuration. It refreshes local Git and transcript caches and withholds metrics when known session IDs differ.
4. **Terminal hardening**:
   - Model-written transcript text is stripped of ANSI/OSC/DCS escapes, C0/C1 controls, and invisible format characters (Unicode `Cf`: bidi overrides, zero-width spaces and joiners, soft hyphens) before rendering (`src/domain/text.ts`).
   - The transcript parser keeps request IDs, metrics, counters, tool names, short targets and labels; prompts, tool output and file contents are never cached.

## Reporting a Vulnerability

Please open a private GitHub Security Advisory on `ifelseboyxx/codebuddy-hud` (or contact the maintainer privately) with:

- Affected version and OS / Node.js / CodeBuddy Code versions.
- Minimal reproduction steps or fixture payload.
- Impact assessment against the four security boundaries above.

Do not include credentials, `settings.json` secrets, or private session transcripts in issue reports.
