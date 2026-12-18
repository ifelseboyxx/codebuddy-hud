# Glossary

## Language

**Line Module**:
An independently pluggable and reorderable status line row: `identity`, `usage`, the one-row `activity` summary, or an individual **Activity Line** (`tools`, `skills`, `mcps`, `agents`, `todos`). CodeBuddy Code shows at most three rows, so a config holds at most three.
_Avoid_: Row widget, bar block, footer slot

**Inline Segment**:
An individually toggleable field within a composite row: `model`, `git`, `duration`, `badges`, `cost`, `perf`, `context`, `quota`.
_Avoid_: Sub-chip, inline pill, header token

**Preset**:
A named default selection of **Line Modules** and **Inline Segments** (`full`, `minimal`, `zen`). Switching presets drops user overrides.
_Avoid_: Theme, profile, layout mode

**Activity Line**:
A row dedicated to live or recently completed session activity for tools, skills, MCP servers, subagents or todos, read from the session transcript.
_Avoid_: Detail row, footer line, sub-bar

**Overflow Indicator**:
The trailing `+N more` marker on a row showing how many items exceed its single-line width.
_Avoid_: Truncation tag, ellipsis badge, more button

**Model Quota**:
The session model's remaining allowance and reset countdown. The HUD retains the latest valid `rawUsage.quota` across empty updates, hides it on a model mismatch and assumes a full allowance after reset.
_Avoid_: Plan quota, rate limit window, 5h/7d

**Credits**:
The session's billed spend as CodeBuddy Code records it in the transcript: `rawUsage.credit` per main-thread request plus one `credit-usage` entry per subagent stage. Rendered by the `cost` **Inline Segment**.
_Avoid_: Cost in USD, price, tokens

**Cache Anomaly**:
A drop of more than 25 percentage points in prompt-cache hits between consecutive same-model requests of at least 10k tokens within the 5-minute cache TTL, excluding compactions. Shown as `Cache N%!` and a `[! Cache -Npp]` badge.
_Avoid_: Cache miss, TTL expiry, cold cache

**Effort Tier**:
The reasoning effort level saved as `reasoningEffort` in CodeBuddy Code's `settings.json` (`minimal`, `low`, `medium`, `high`, `xhigh`, `max`), shown as a glyph next to the model name.
_Avoid_: Thinking level, reasoning budget

**Hud Home**:
The HUD's own private state outside CodeBuddy Code's directory: config under `~/.config/codebuddy-hud/` (`XDG_CONFIG_HOME`) and caches under `~/.cache/codebuddy-hud/` (`XDG_CACHE_HOME`), `0o700` directories and `0o600` files.
_Avoid_: CodeBuddy dir, plugin data dir, state folder

**CodeBuddy Config Dir**:
CodeBuddy Code's own directory (`CODEBUDDY_CONFIG_DIR` or `~/.codebuddy`). The HUD only reads it; the single exception is `wire` / `unwire` editing `statusLine` in `settings.json`.
_Avoid_: CodeBuddy Home, profile dir

**Frame**:
A status line input stored per CodeBuddy configuration and project under Hud Home `frames/`. It includes raw stdin JSON, terminal width, timestamp and a configuration key. `preview --live` selects the newest **Frame** in the configuration. `hud_status` selects the project's latest **Frame** and checks session IDs when available.
_Avoid_: Snapshot, last render, tick

**Owned statusLine**:
A command matching the current installation exactly or recorded for this settings file by `wire`. `unwire` checks the recorded command before restoring the original value. With no record, it can remove only the exact current command.
_Avoid_: Our status line, managed command

**Plugin Root**:
The directory holding `.codebuddy-plugin/plugin.json`: a versioned plugin cache directory after `codebuddy plugin install`, or a source checkout. Exposed to plugin configs as `${CODEBUDDY_PLUGIN_ROOT}`.
_Avoid_: Install dir, package dir

## Relationships

- A **Preset** selects **Line Modules**; each **Line Module** renders zero or one row, and a row may end in an **Overflow Indicator**.
- `wire` writes an **Owned statusLine** that points into the current **Plugin Root**; every render stores a **Frame** in **Hud Home**.
