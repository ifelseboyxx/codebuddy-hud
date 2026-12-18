# AGENTS.md

- **依赖边界**：使用 `pnpm` 与 Node 标准库；运行时保持零外部 `dependencies`，新增开发依赖前先核查 `package.json`。源码检出可经 Node 类型剥离直接运行 `src/*.ts`（只用可擦除语法），插件分发走已跟踪的 `dist/`（ADR-0001），改动 `src/` 须同提交带上 `pnpm build` 产物。
- **验证门禁**：改动源码、依赖或校验配置后必须跑通 `pnpm verify`（零错误、零警告；快速迭代可用 `pnpm check:fast`，自动格式化并验证可用 `pnpm verify:fix`）。
- **分层**：`domain/` 与 `render/` 纯函数（不碰 Node I/O、`process.*`、`Date.now()`），`collectors/` 只读采集，`cli/` 与 `mcp/` 互不依赖，入口负责编排；单文件不超过 500 行。
- **只读与归属红线**：热路径只读 CodeBuddy 配置目录，自有配置与缓存写入 Hud Home（`~/.config/codebuddy-hud`、`~/.cache/codebuddy-hud`，`0o700` 目录 / `0o600` 文件）；仅 `src/cli/wire.ts` 可写 `settings.json`，写前遇损坏 JSON 报错并原样保留，`unwire` 前校验 `statusLine` 归属，恢复成功后才删备份；除 `unwire` 恢复成功后删除自身备份外，仅 `src/cli/sweep.ts` 可清理 Hud Home。
- **零凭据零网络**：`src/` 禁止网络模块、`fetch`/`WebSocket`、钥匙串命令与 CodeBuddy 凭据字面量（`codebuddy-security-fence.ts` 静态拦截）；MCP 工具只读重渲染 Frame。
- **终端防注入**：transcript 中模型写入的文本一律经 `sanitizeTerminalLabel` 净化后再渲染。
- **提交授权**：未经用户明确指令不执行 `git commit` / `git push`，改动默认停留在工作区待审阅；获授权后按 `.commitlintrc.cjs` 规范提交。

## References

- 审查判断规范（阳性对照、只读边界、测试粒度、持久化格式兼容、跨平台可移植性）：`CODING_STANDARDS.md`
- 发版、打 tag、提取 Release Notes 或维护 GitHub Rulesets：`RELEASING.md`
- 维护 `.scratch/<feature>/` 规格、ticket 生命周期或 `/wayfinder`：`docs/agents/issue-tracker.md`
- 应用或解释 issue triage 标签：`docs/agents/triage-labels.md`
- 命名领域概念、查术语或记录 ADR：`docs/agents/domain.md` -> `GLOSSARY.md` / `docs/adr/`
- 改动分层、数据流、持久化或校验映射：`docs/architecture.md`
- 改动 statusLine stdin、transcript、插件打包或 MCP 协议：`docs/host-contracts.md`
- 安全红线与漏洞报告：`SECURITY.md`；贡献流程：`CONTRIBUTING.md`
