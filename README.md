<div align="center">

<img src="assets/logo.png" width="84" alt="codebuddy-hud logo">

# codebuddy-hud

**A live terminal HUD for the CodeBuddy Code status line, with a setup skill and a read-only MCP status tool.**<br>
Model and effort, Git, credits, throughput, TTFT, cache hit rate, context, model quota, team, and the tools, skills, MCP servers, subagents and todos active in the session. Zero credentials, zero network, zero runtime dependencies.

[![CI](https://github.com/ifelseboyxx/codebuddy-hud/actions/workflows/ci.yml/badge.svg)](https://github.com/ifelseboyxx/codebuddy-hud/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform: macOS · Linux · Windows](https://img.shields.io/badge/platform-macOS%20%C2%B7%20Linux%20%C2%B7%20Windows-lightgrey.svg)
![Node ^22.20 || >=24](https://img.shields.io/badge/node-%5E22.20%20%7C%7C%20%3E%3D24-brightgreen.svg)
![Zero Runtime Deps](https://img.shields.io/badge/runtime%20deps-0-D97757)

[Install](#install) · [What you see](#what-you-see) · [Configure](#preview-and-configure) · [MCP tool](#mcp-tool-hud_status) · [Uninstall](#uninstall) · [简体中文](README.zh-CN.md)

<img src="assets/preview.svg" width="100%" alt="A CodeBuddy Code session with the codebuddy-hud full preset under the prompt, in CodeBuddy green: model and effort, folder and Git status, duration, agent, team and compaction badges, credits, context bar, model quota, and the tools, MCP, agents, todos and skills summary">

</div>

## Why

While CodeBuddy Code works through a turn, you want to see how full the context is, how much of the model quota remains, how many credits the session has spent, and which tools, MCP servers and subagents are running, without leaving the prompt or tailing transcripts.

`codebuddy-hud` renders that below the prompt on every status line update, packed to the terminal width, and degrades honestly when CodeBuddy Code does not report a metric. CodeBuddy Code shows at most three status rows and trims each row, so every preset fits in three rows.

## What you see

`full` preset (default):

```text
[GLM-5.4 ✦ xhigh] │ codebuddy-hud git:(main ↑1) 6f +503 -149 │ ◷ 47m │ Agents 1/2 │ Team hud-port 2/3 │ [cmp:1] │ Credits 12.4 │ 118.4 token/s · TTFT 1.6s · Cache 94%
Context ███░░░░░░░ 34% (68k/200k) │ Quota: 76% left (3h15m)
◐ Tools (33): Bash, Read ×14, Edit ×6 +4 │ ◐ MCPs (2): context7, github │ ◐ Agents (1/2): Explore, general-purpose │ ▸ Todos 2/4 │ ✓ Skills (2): tdd ×2, codebase-design
```

- **Identity (`identity`)**: model with effort glyph (`◔ minimal|low` / `◑ medium` / `◕ high` / `✦ xhigh|max`), folder and non-locking Git status (branch, conflict count `=N` when present, upstream `↑N↓N`, deduplicated changed file count `Nf`, and `+N -M` line counts including bounded untracked text files; degrades to `git:(branch) Nf` below 100 columns), duration, agent, team and compaction badges, session credits, and a perf capsule (latest-request decode `token/s`, `TTFT` and `Cache%`; an anomalous cache drop turns `Cache%` red with `!` and adds a `[! Cache -Npp]` badge). Lower-priority segments drop first when the row would overflow.
- **Usage (`usage`)**: color-coded context bar (`used/size`, or `compact (used/size)` when CodeBuddy Code's `used_percentage` exceeds the full-window ratio by more than 1pp; drops with capacity on narrow panes) and the remaining quota of the session's model with its reset countdown. The HUD keeps the last valid quota report across empty updates and hides it on a model mismatch.
- **Activity (`activity` summary, or one of `tools`, `skills`, `mcps`, `agents`, `todos` in its place)**: running (`◐`), completed (`✓`) and failed (`✗`) items, packed to the terminal width with `+N more`. The summary names the tools, MCP servers, agents and skills when the row has room; on a narrow row the tool list falls back to a count first and the skill names last. Background agents are marked `&`.

### Presets

| Preset | Lines | Segments |
| :--- | :--- | :--- |
| `full` *(default)* | `identity`, `usage`, `activity` | all |
| `minimal` | `identity`, `usage` | `model`, `git`, `context`, `quota` |
| `zen` | `identity` (folds `Ctx%` and `Quota%` inline) | `model`, `git`, `context`, `quota` |

A config may hold at most three lines; `configure --enable` refuses a fourth.

## Install

Requires Node.js `^22.20.0 || >=24.0.0` and CodeBuddy Code with plugin support.

```bash
codebuddy plugin marketplace add ifelseboyxx/codebuddy-hud
codebuddy plugin install terminal-hud@codebuddy-hud
```

Then, inside CodeBuddy Code, run the skill to activate the status line:

```text
/terminal-hud:hud setup
```

Plugins cannot set `statusLine` themselves, so setup runs `codebuddy-hud wire`. It points `statusLine` in `~/.codebuddy/settings.json` (or `$CODEBUDDY_CONFIG_DIR/settings.json`) at the plugin's `dist/hud.mjs`. A foreign `statusLine` is backed up first; a corrupt `settings.json` is refused and left untouched. The new status line shows on the next render, above CodeBuddy Code's own footer. That footer already shows model, effort, git branch and remaining context; to hide those duplicates, set `"tui": { "statusLine": [...] }` in `settings.json` to the footer items you want to keep (`[]` hides all).

Each settings file has a separate recovery record in `~/.config/codebuddy-hud/statusline-<hash>.json`. Keep it until `unwire` restores the original command. If you used a development build with `statusline-backup.json`, check which settings file it belongs to and restore that original `statusLine` before moving the old backup aside. Then run setup again.

### Upgrade

```bash
codebuddy plugin marketplace update codebuddy-hud
codebuddy plugin update terminal-hud@codebuddy-hud
```

Then run `/terminal-hud:hud setup` again. The plugin directory is versioned, so the old `statusLine` path stops existing after an upgrade. `/terminal-hud:hud check` reports a stale path.

### From source

```bash
git clone https://github.com/ifelseboyxx/codebuddy-hud.git && cd codebuddy-hud
node src/cli-entry.ts wire     # runs src/ directly via Node type stripping
node src/cli-entry.ts status   # wiring, config and cache locations
```

## Preview and configure

Ask `/terminal-hud:hud` in natural language, or run the CLI directly. Below, `codebuddy-hud` stands for `node <plugin root>/dist/cli.mjs`; the skill resolves the plugin root for you.

```bash
codebuddy-hud preview --all --width 120   # every preset against a fixed sample session
codebuddy-hud preview --live              # re-render the last real frame CodeBuddy Code sent, at its width
codebuddy-hud preview --live --width 80   # ...or at any other width

codebuddy-hud configure minimal                            # switch preset (drops line/segment overrides)
codebuddy-hud configure --disable activity --enable todos  # swap a line module (at most three lines)
codebuddy-hud configure --disable cost                     # hide an inline segment
codebuddy-hud configure --set maxAgentChips=4
codebuddy-hud configure --reset
codebuddy-hud configure --show                         # show the effective config
```

| Key | Values | Default |
| :--- | :--- | :---: |
| `preset` | `full` \| `minimal` \| `zen` | `full` |
| `lines` | ordered subset of at most three of `identity`, `usage`, `activity`, `tools`, `skills`, `mcps`, `agents`, `todos` | preset |
| `segments` | booleans for `model`, `git`, `duration`, `badges`, `cost` (credits), `perf`, `context`, `quota` | preset |
| `maxAgentChips` | integer `0..20` (`0` hides the agents row) | `8` |

Config lives in `~/.config/codebuddy-hud/config.json` (`XDG_CONFIG_HOME`), caches in `~/.cache/codebuddy-hud/` (`XDG_CACHE_HOME`), with `0o700` directories and `0o600` files on POSIX. Writes also tighten existing HUD directory permissions on POSIX. Colors follow CodeBuddy Code's green theme: 24-bit when `COLORTERM` is `truecolor` or `24bit`, otherwise the nearest xterm-256 colors, and `NO_COLOR` disables them. Relative `XDG_*` paths are ignored, as the XDG spec requires. CodeBuddy Code passes no terminal width to the status line, so the HUD reads the live width of the controlling terminal from `/dev/tty`; `CODEBUDDY_HUD_WIDTH` overrides it, and without a terminal it falls back to `COLUMNS`, then 120.

## MCP tool (`hud_status`)

The read-only `hud_status` tool re-renders the latest frame for this project and CodeBuddy configuration as plain text. It reads current HUD settings, Git status and transcript activity. Optional `width` accepts 40 to 240 columns. The preset and available space determine which metrics appear.

Check the session label and frame age. If either session ID is missing, the tool labels the session unverified. If the IDs differ, it withholds metrics. For a missing frame, run `/terminal-hud:hud check` and let the status line refresh. `preview --live` uses the latest frame across projects in the same CodeBuddy configuration.

## Uninstall

Detach the status line before removing the plugin, so CodeBuddy Code never keeps a `statusLine` pointing at a deleted directory:

```text
/terminal-hud:hud uninstall
```

or manually:

```bash
codebuddy-hud unwire            # restore the backed-up statusLine (only if the current one is ours) and remove caches
codebuddy-hud unwire --purge    # also remove config.json, keeping other recovery records
codebuddy plugin uninstall terminal-hud@codebuddy-hud
```

If you deleted `statusLine` manually, `unwire` reports `restore-pending` when it still has your previous command. To restore it, run `codebuddy-hud wire` and then `codebuddy-hud unwire` before removing the plugin. To keep using the HUD, run only `codebuddy-hud wire`. Both paths keep the backup until restoration succeeds.

If another setup or uninstall is in progress, wait for it to finish and run `codebuddy-hud status` before retrying.

If `unwire` reports an error, keep the plugin installed until you resolve it. A foreign `statusLine` leaves Hud Home untouched. Otherwise cleanup removes known caches across profiles. Both modes preserve unrelated files.

## How it works

```text
statusLine stdin JSON ──┐
transcript JSONL      ──┼──> collectors (read-only) ──> pure render ──> ANSI lines
git (no optional locks)─┘
```

| Metric | Source | Fidelity |
| :--- | :--- | :--- |
| Context | stdin `context_window` (transcript `rawUsage.prompt_tokens` of the last main-thread request as fallback) | exact; infers `compact` when an in-range `used_percentage` exceeds `current_usage / context_window_size` by more than 1pp |
| Model quota | latest valid transcript `rawUsage.quota` | empty updates keep the last report, a model mismatch hides it, and the HUD assumes 100% remaining after reset |
| Credits | transcript `rawUsage.credit` per main-thread request plus `credit-usage` entries for subagent stages | sum of what the transcript records; stdin `cost.total_cost_usd` is always 0 on CodeBuddy Code |
| Duration | stdin `cost.total_duration_ms` | host-reported as of the last turn result |
| `token/s` | transcript `rawUsage.model_calls[]`: output tokens over the time after the first token, from the last successful call | latest main-thread request; hidden below 200 ms or 16 tokens |
| `TTFT` | transcript `rawUsage.model_calls[].time_to_first_token_ms` | host-measured, latest main-thread request |
| `Cache%` | stdin `current_usage` (transcript cached over prompt tokens as fallback) | latest request |
| Cache anomaly (`!`, `[! Cache -Npp]`) | transcript usage per message id | drop of more than 25pp between consecutive same-model requests of at least 10k tokens within 5 minutes, excluding compactions |
| Effort | `reasoningEffort` in CodeBuddy Code `settings.json` | the last saved value; a per-process `--effort` or an in-session change is not visible |
| Team | stdin `team` | host-reported active and total members |
| Tools, skills, MCPs, agents, todos | transcript `function_call` / `function_call_result` (cli tool mode) and `ptc-execution` (ptc tool mode, the `REPL` container hidden), `Agent`, `TaskCreate` / `TaskUpdate` / `TodoWrite`, `Skill` and slash-skill prompts, `mcp__` tools including deferred calls | exact for what the transcript records |

CodeBuddy Code does not re-render the status line while a turn runs, so a long turn shows the state from its start until the turn ends. Meanwhile `codebuddy-hud preview --live` and `hud_status` re-read the transcript and Git, but context and duration still come from the frame's stdin when it carries them.

The transcript scan is incremental: parser state and byte offset are cached per transcript, only complete new lines are read on each update, and a replaced file triggers a rescan. Transcripts outside the CodeBuddy config directory are ignored. Model-written text (tool targets, descriptions, todos) is stripped of terminal escape sequences and bidi controls before rendering. See [docs/architecture.md](docs/architecture.md) and [docs/host-contracts.md](docs/host-contracts.md).

## Security

Zero credential contact and zero network, enforced statically on every `pnpm verify`: no network modules, no CodeBuddy Code credential files or API key variables, no keychain access, and a single ownership-checked writer for `settings.json`. See [SECURITY.md](SECURITY.md).

## Development

```bash
pnpm install --frozen-lockfile
pnpm verify        # lint, format:check, typecheck, validate, build, dist:check, test
pnpm check:fast    # fast static loop
pnpm dev           # live-reloading preview of README and docs
pnpm preview:svg   # regenerate assets/preview.svg
```

`dist/` is tracked on `main` ([ADR-0001](docs/adr/0001-track-standalone-dist-on-main.md)); commit the rebuilt bundles with every source change. See [CONTRIBUTING.md](CONTRIBUTING.md), [RELEASING.md](RELEASING.md) and [CHANGELOG.md](CHANGELOG.md).

## Acknowledgements

Ported from [claude-hud](https://github.com/ifelseboyxx/claude-hud), the same HUD for Claude Code.

## License

[MIT](LICENSE)
