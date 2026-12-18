# Changelog

All notable changes to `codebuddy-hud` are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [v0.1.2] - 2026-12-18

### Added

- The `activity` summary row of the default `full` preset names what ran, not only how many: `✓ Skills (1): poteto-mode`, `✓ Tools (29): Bash ×14, Read ×9, Skill +1`, plus MCP servers and agent types, up to three names per chip. On a narrow row chips fall back to counts, the tool list first and the skill names last, so narrow panes render as before. Run `/terminal-hud:hud setup` again after upgrading. ([#5](https://github.com/ifelseboyxx/codebuddy-hud/pull/5))

### Fixed

- `pnpm build` stages its output outside the repository tree. ([77032f2](https://github.com/ifelseboyxx/codebuddy-hud/commit/77032f2b9c31decc4667806f38225e9b0f76146a))

## [v0.1.1] - 2026-12-18

### Fixed

- Opening this repository in CodeBuddy Code no longer registers a project-scope `codebuddy-hud` MCP server that fails to connect. The plugin now declares its MCP server under `mcpServers` in `.codebuddy-plugin/plugin.json`, and the root `mcp.json` is removed. Installed plugins keep the same `hud_status` tool; run `/terminal-hud:hud setup` again after upgrading.
- `.codebuddy/settings.local.json`, written when CodeBuddy Code trusts the folder, is ignored by Git.

## [v0.1.0] - 2026-12-18

### Highlights

- Initial release of `codebuddy-hud`, a port of [claude-hud](https://github.com/ifelseboyxx/claude-hud) to CodeBuddy Code: a zero-credential live terminal HUD for the `statusLine`, a `/terminal-hud:hud` skill for setup, preview, configuration and clean uninstall, and a read-only `hud_status` MCP tool.
- Fits CodeBuddy Code's three-row status line: presets `full` (identity, usage, activity summary), `minimal` and `zen`, no row indentation, and rows packed to the live terminal width read from `/dev/tty`.
- Shows model and effort (from `settings.json`), Git status, duration, agent, team and compaction badges, session Credits (including subagent stages), decode speed, TTFT and cache hit rate from the host-measured request usage, the context bar, the session model's quota, and tools, skills, MCP servers, subagents and todos parsed from both the `cli` and `ptc` tool modes.
- Styled in CodeBuddy Code's green brand palette, with amber and red kept for warnings and failures: 24-bit color when `COLORTERM` is `truecolor` or `24bit`, the nearest xterm-256 colors otherwise, none with `NO_COLOR`.
- `wire` quotes the `statusLine` command for `cmd.exe` on Windows, and `status` reports a project or local `.codebuddy/settings*.json` `statusLine` that overrides the user setting.
- Keeps the original command across upgrades and manual removal of `statusLine`. Concurrent setup and uninstall commands check for active writers to the same recovery record. Uninstall restores the original command and removes only recognized caches. `--purge` also deletes the HUD configuration.
- Scopes MCP frames to the project and CodeBuddy configuration, labels unverified sessions and withholds metrics on a session mismatch.
- Counts each main-thread request once, even across incremental scans. Task results update todos only for matching calls. Quotas use the full model ID, and display names retain whole graphemes. Narrow rows reserve space for overflow counts and mixed tool results show failures.
- Hardened against bad local state: `unwire` refuses a symlinked Hud Home instead of deleting through it, a transcript cache that does not parse is discarded and rescanned, relative `XDG_*` paths are ignored, invisible Unicode format characters are stripped from model-written text and error rows, and the status line exits after its stdin timeout even when the host keeps the pipe open.

[Unreleased]: https://github.com/ifelseboyxx/codebuddy-hud/compare/v0.1.2...HEAD
[v0.1.2]: https://github.com/ifelseboyxx/codebuddy-hud/compare/v0.1.1...v0.1.2
[v0.1.1]: https://github.com/ifelseboyxx/codebuddy-hud/compare/v0.1.0...v0.1.1
[v0.1.0]: https://github.com/ifelseboyxx/codebuddy-hud/releases/tag/v0.1.0
