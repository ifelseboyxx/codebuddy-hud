<div align="center">

<img src="assets/logo.png" width="84" alt="codebuddy-hud logo">

# codebuddy-hud

**CodeBuddy Code 状态栏的实时终端 HUD，附带安装技能与只读 MCP 状态工具。**<br>
模型与思考强度、Git、Credits、吞吐、TTFT、缓存命中率、上下文、模型配额、团队，以及会话中正在运行的工具、技能、MCP 服务、子代理与待办。零凭据、零网络、零运行时依赖。

[![CI](https://github.com/ifelseboyxx/codebuddy-hud/actions/workflows/ci.yml/badge.svg)](https://github.com/ifelseboyxx/codebuddy-hud/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform: macOS · Linux · Windows](https://img.shields.io/badge/platform-macOS%20%C2%B7%20Linux%20%C2%B7%20Windows-lightgrey.svg)
![Node ^22.20 || >=24](https://img.shields.io/badge/node-%5E22.20%20%7C%7C%20%3E%3D24-brightgreen.svg)
![Zero Runtime Deps](https://img.shields.io/badge/runtime%20deps-0-D97757)

[安装](#安装) · [显示内容](#显示内容) · [配置](#预览与配置) · [MCP 工具](#mcp-工具hud_status) · [卸载](#卸载) · [English](README.md)

<img src="assets/preview.svg" width="100%" alt="CodeBuddy Code 会话中提示框下方的 codebuddy-hud full 预设，采用 CodeBuddy 绿色主题：模型与 effort、目录与 Git 状态、时长、子代理/团队/压缩徽章、Credits、上下文条、模型配额，以及工具、MCP、子代理、待办与技能汇总">

</div>

## 为什么

CodeBuddy Code 跑一轮任务时，你想知道上下文还剩多少、当前模型的配额还剩多少、会话花了多少 Credits，以及哪些工具、MCP 服务和子代理正在运行，而不必离开提示符或翻 transcript。

`codebuddy-hud` 在每次状态栏刷新时把这些信息渲染在提示符下方，按终端宽度排布；CodeBuddy Code 没有上报的指标会如实降级隐藏。CodeBuddy Code 最多显示三行状态栏并裁掉每行首尾空白，所以每个预设都控制在三行以内。

## 显示内容

`full` 预设（默认）：

```text
[GLM-5.4 ✦ xhigh] │ codebuddy-hud git:(main ↑1) 6f +503 -149 │ ◷ 47m │ Agents 1/2 │ Team hud-port 2/3 │ [cmp:1] │ Credits 12.4 │ 118.4 token/s · TTFT 1.6s · Cache 94%
Context ███░░░░░░░ 34% (68k/200k) │ Quota: 76% left (3h15m)
◐ Tools (33): Bash, Read ×14, Edit ×6 +4 │ ◐ MCPs (2): context7, github │ ◐ Agents (1/2): Explore, general-purpose │ ▸ Todos 2/4 │ ✓ Skills (2): tdd ×2, codebase-design
```

- **身份行（`identity`）**：模型与思考强度图标（`◔ minimal|low` / `◑ medium` / `◕ high` / `✦ xhigh|max`）、目录与不加锁的 Git 状态（分支、合并冲突 `=N`、远端 `↑N↓N`、去重改动文件数 `Nf` 及含安全上限未跟踪文本文件的 `+N -M` 增删行数，低于 100 列时降级为 `git:(branch) Nf`）、时长、子代理、团队与压缩徽标、会话 Credits、性能胶囊（最近一次请求的解码 `token/s`、`TTFT` 与 `Cache%`；缓存命中率异常下跌时 `Cache%` 变红并带 `!`，同时出现 `[! Cache -Npp]` 徽标）。行宽不够时先丢弃低优先级片段。
- **用量行（`usage`）**：按占用着色的上下文条（`已用/容量`；当 CodeBuddy Code 上报的 `used_percentage` 高出整窗占比超过 1pp 时标注 `compact (已用/容量)`，窄终端下随容量一并隐藏），以及当前会话模型的剩余配额与重置倒计时。空值沿用最近一次有效配额，模型不匹配时隐藏。
- **活动行（单行汇总 `activity`，或用 `tools`、`skills`、`mcps`、`agents`、`todos` 之一替换它）**：运行中（`◐`）、已完成（`✓`）与失败（`✗`）的条目，按终端宽度排布，溢出显示 `+N more`。宽度足够时汇总行列出工具、MCP 服务、子代理与技能的名称；行宽不够时先把工具清单收回为计数，技能名称最后收回。后台子代理以 `&` 标记。

### 预设

| 预设 | 行 | 片段 |
| :--- | :--- | :--- |
| `full` *（默认）* | `identity`、`usage`、`activity` | 全部 |
| `minimal` | `identity`、`usage` | `model`、`git`、`context`、`quota` |
| `zen` | `identity`（内联折叠 `Ctx%` 与 `Quota%`） | `model`、`git`、`context`、`quota` |

配置最多容纳三行；`configure --enable` 会拒绝第四行。

## 安装

需要 Node.js `^22.20.0 || >=24.0.0`，以及支持插件的 CodeBuddy Code。

```bash
codebuddy plugin marketplace add ifelseboyxx/codebuddy-hud
codebuddy plugin install terminal-hud@codebuddy-hud
```

然后在 CodeBuddy Code 中运行技能启用状态栏：

```text
/terminal-hud:hud setup
```

插件无法自行设置 `statusLine`，因此 setup 会执行 `codebuddy-hud wire`：把 `~/.codebuddy/settings.json`（或 `$CODEBUDDY_CONFIG_DIR/settings.json`）中的 `statusLine` 指向插件的 `dist/hud.mjs`。已有的非本工具 `statusLine` 会先备份；损坏的 `settings.json` 会被拒绝写入并原样保留。新状态栏在下一次刷新时生效，显示在 CodeBuddy Code 自带底栏的上方。自带底栏已经显示模型、思考强度、Git 分支与剩余上下文；如需隐藏这些重复项，在 `settings.json` 中把 `"tui": { "statusLine": [...] }` 设为想保留的底栏项（`[]` 全部隐藏）。

每份宿主设置都有独立的恢复记录，默认保存在 `~/.config/codebuddy-hud/statusline-<hash>.json`。请保留到 `unwire` 成功恢复原命令。如果开发版留下了 `statusline-backup.json`，先核对它对应的设置文件并恢复原 `statusLine`，再移走旧备份并重新执行 setup。

### 升级

```bash
codebuddy plugin marketplace update codebuddy-hud
codebuddy plugin update terminal-hud@codebuddy-hud
```

升级后再运行一次 `/terminal-hud:hud setup`：插件目录带版本号，旧的 `statusLine` 路径会失效。`/terminal-hud:hud check` 会提示路径已过期。

### 从源码运行

```bash
git clone https://github.com/ifelseboyxx/codebuddy-hud.git && cd codebuddy-hud
node src/cli-entry.ts wire     # 经 Node 类型剥离直接运行 src/
node src/cli-entry.ts status   # 查看接线、配置与缓存位置
```

## 预览与配置

可以用自然语言调用 `/terminal-hud:hud`，也可以直接运行 CLI。下文的 `codebuddy-hud` 指 `node <插件根目录>/dist/cli.mjs`，技能会自动解析插件根目录。

```bash
codebuddy-hud preview --all --width 120   # 用固定示例会话预览所有预设
codebuddy-hud preview --live              # 按原宽度重渲染 CodeBuddy Code 最近一次发来的真实帧
codebuddy-hud preview --live --width 80   # ……或指定其他宽度

codebuddy-hud configure minimal                            # 切换预设（会清除行与片段的覆盖项）
codebuddy-hud configure --disable activity --enable todos  # 替换一个行模块（最多三行）
codebuddy-hud configure --disable cost                     # 隐藏一个内联片段
codebuddy-hud configure --set maxAgentChips=4
codebuddy-hud configure --reset
codebuddy-hud configure --show                         # 查看生效配置
```

| 键 | 取值 | 默认 |
| :--- | :--- | :---: |
| `preset` | `full` \| `minimal` \| `zen` | `full` |
| `lines` | 有序子集，最多三项： `identity`, `usage`, `activity`, `tools`, `skills`, `mcps`, `agents`, `todos` | 随预设 |
| `segments` | 布尔开关： `model`, `git`, `duration`, `badges`, `cost`（Credits）, `perf`, `context`, `quota` | 随预设 |
| `maxAgentChips` | integer `0..20` （`0` 隐藏 agents 行） | `8` |

配置位于 `~/.config/codebuddy-hud/config.json`（`XDG_CONFIG_HOME`），缓存位于 `~/.cache/codebuddy-hud/`（`XDG_CACHE_HOME`）。在 POSIX 系统上，HUD 写入时将自有目录权限设为 `0o700`，文件权限设为 `0o600`。颜色沿用 CodeBuddy Code 的绿色主题：`COLORTERM` 为 `truecolor` 或 `24bit` 时输出 24 位真彩色，否则取最接近的 xterm-256 色，`NO_COLOR` 关闭颜色。相对路径的 `XDG_*` 按 XDG 规范忽略。CodeBuddy Code 不向状态栏传终端宽度，HUD 从 `/dev/tty` 读取控制终端的实时宽度；`CODEBUDDY_HUD_WIDTH` 可覆盖，没有终端时依次回退到 `COLUMNS` 与 120 列。

## MCP 工具（`hud_status`）

只读工具 `hud_status` 以纯文本重渲染当前 CodeBuddy 配置和项目下的最新一帧，调用时重新读取 HUD 设置、Git 状态和 transcript 活动。可选参数 `width` 接受 40 到 240 列。预设和可用宽度会影响指标的显示。

请留意帧的时间和会话标记。任一端缺少会话 ID 时，工具会标明会话未经核实。两个 ID 不一致时，工具不返回指标。若尚无帧，请运行 `/terminal-hud:hud check` 检查接线并等待状态栏刷新。`preview --live` 取当前 CodeBuddy 配置下所有项目中最新的一帧。

## 卸载

先解除状态栏，再移除插件，避免 CodeBuddy Code 留下指向已删除目录的 `statusLine`：

```text
/terminal-hud:hud uninstall
```

或手动执行：

```bash
codebuddy-hud unwire            # 恢复备份的 statusLine（仅当当前是本工具的）并清除缓存
codebuddy-hud unwire --purge    # 额外删除 config.json，保留其他恢复记录
codebuddy plugin uninstall terminal-hud@codebuddy-hud
```

如果你手动删除了 `statusLine`，且备份中还有原命令，`unwire` 会提示 `restore-pending`。如需恢复原命令，请在移除插件前依次运行 `codebuddy-hud wire` 和 `codebuddy-hud unwire`。如需继续使用 HUD，只运行 `codebuddy-hud wire` 即可。恢复成功前，备份会一直保留。

如果另一个安装或卸载操作正在进行，请等它结束后运行 `codebuddy-hud status` 检查状态，再重试。

若 `unwire` 报错，请先解决问题再移除插件。若当前 `statusLine` 属于其他工具，`unwire` 会保留它和 Hud Home。其他情况下，两种清理方式都会删除各配置共用的已知缓存，保留无关文件。

## 工作原理

```text
statusLine stdin JSON ──┐
transcript JSONL      ──┼──> collectors（只读） ──> 纯函数渲染 ──> ANSI 行
git（不加可选锁）     ──┘
```

| 指标 | 来源 | 精度 |
| :--- | :--- | :--- |
| 上下文 | stdin `context_window`（回退到 transcript 最近一次主线程请求的 `rawUsage.prompt_tokens`） | 精确；当 0..100 范围内的 `used_percentage` 高出 `current_usage / context_window_size` 超过 1pp 时推断标注 `compact` |
| 模型配额 | transcript 最近一次有效的 `rawUsage.quota` | 空值沿用上次报告，模型不匹配时隐藏，重置时间过后按剩余 100% 显示 |
| Credits | transcript 每次主线程请求的 `rawUsage.credit`，加上子代理各阶段的 `credit-usage` 条目 | transcript 记录到的总和；CodeBuddy Code 的 stdin `cost.total_cost_usd` 恒为 0 |
| 时长 | stdin `cost.total_duration_ms` | 宿主上报 |
| `token/s` | transcript `rawUsage.model_calls[]`：最后一次成功调用的输出 token / 首 token 之后的时长 | 最近一次主线程请求；短于 200 ms 或少于 16 token 时不显示 |
| `TTFT` | transcript `rawUsage.model_calls[].time_to_first_token_ms` | 宿主实测，最近一次主线程请求 |
| `Cache%` | stdin `current_usage`（回退到 transcript 的缓存 token / 提示 token） | 最近一次请求 |
| 缓存异常（`!`、`[! Cache -Npp]`） | transcript 按 message id 去重的用量 | 同模型、相邻两次请求均不少于 10k token、间隔 5 分钟内且中间无压缩时，命中率下跌超过 25pp |
| 思考强度 | CodeBuddy Code `settings.json` 中的 `reasoningEffort` | 最近一次保存的值；单次进程的 `--effort` 与会话内临时切换不可见 |
| 团队 | stdin `team` | 宿主上报的活跃与总成员数 |
| 工具、技能、MCP、子代理、待办 | transcript `function_call` / `function_call_result`（cli 工具模式）与 `ptc-execution`（ptc 工具模式，隐藏 `REPL` 容器），`Agent`、`TaskCreate` / `TaskUpdate` / `TodoWrite`、`Skill` 与斜杠技能提示、含延迟调用在内的 `mcp__` 工具 | transcript 记录到的部分精确 |

transcript 扫描是增量的：按 transcript 缓存解析状态与字节偏移，每次刷新只读取新增的完整行，文件被替换时重新扫描。CodeBuddy 配置目录之外的 transcript 会被忽略。模型写入的文本（工具目标、描述、待办）在渲染前会剥离终端转义序列与双向控制字符。详见 [docs/architecture.md](docs/architecture.md) 与 [docs/host-contracts.md](docs/host-contracts.md)。

## 安全

零凭据接触、零网络，每次 `pnpm verify` 都做静态校验：禁止网络模块、禁止引用 CodeBuddy Code 凭据文件与 API Key 变量、禁止访问系统钥匙串，`settings.json` 只有一个校验归属的写入方。详见 [SECURITY.md](SECURITY.md)。

## 开发

```bash
pnpm install --frozen-lockfile
pnpm verify        # lint、format:check、typecheck、validate、build、dist:check、test
pnpm check:fast    # 快速静态检查
pnpm dev           # 实时预览 README 与文档
pnpm preview:svg   # 重新生成 assets/preview.svg
```

`dist/` 在 `main` 上跟踪（[ADR-0001](docs/adr/0001-track-standalone-dist-on-main.md)），每次改动源码都要一并提交重新构建的产物。另见 [CONTRIBUTING.md](CONTRIBUTING.md)、[RELEASING.md](RELEASING.md) 与 [CHANGELOG.md](CHANGELOG.md)。

## 致谢

移植自 [claude-hud](https://github.com/ifelseboyxx/claude-hud)，即面向 Claude Code 的同款 HUD。

## 许可

[MIT](LICENSE)
