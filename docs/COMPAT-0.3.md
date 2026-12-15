# 适配清单：面向 DSH 0.3.0-rc.2（2026-12-13 只读核对；2026-12-15 源码层复核与声明放宽）

> 目标版本 0.3.0-rc.2（npm latest，2026-12-15 实取）为**上游已发布、本机未安装**；本机现场仍是 0.2.2-rc.5（以 `status.cmd` 为准）。2026-12-13 本文是只读评估；2026-12-15 按本人「适配新版、同时兼容现在」做成源码层复核 + 声明放宽 + 测试（见第 4、6 节）。

## 1. 结论摘要

- **当前不可直接升级**：插件 `peerDependencies["@deepseek-ai/dsh-llm"]` 是 `>=0.2.2-rc.1 <0.3.0-0`，0.3.x 被上界排除，安装/加载会先卡在声明层。
- 真正的功能风险集中在 3 处：**工具注册接口**（`@deepseek-ai/dsh-tools` 的 `defineTool` / `ctx.tools.register`）、**Session/Agent 事件与对象形态**、**Cordis 4.0 loader 形态**。
- 未使用 `ctx.emit`、`ctx.agents`、`agent-loop`、`Session.create`，这几条破坏性改动对我们是**空集**。
- 结论：**属“可适配”，不是“不可适配”**，预计改动量 0.5–1 天（含测试端验证）。

## 2. 逐条对照

| 0.3.0 变更（release notes 原文摘要） | 我们的位置 | 影响 | 改法 |
|---|---|---|---|
| `peer` / 兼容声明 | `package.json` `peerDependencies` | **阻断** | 上界改为 `<0.4.0-0`；下界保留 `<0.2.2-rc.1` 兼容 |
| 工具扩展接口：原工具执行器改为「可组合的 Native/PTC 注册表」 | `index.mjs` 3 处 `import("@deepseek-ai/dsh-tools").then(({ defineTool }) => …)` + `ctx.tools.register(...)` | **高** | 先在目标版本上跑 `import` 探针；若 `defineTool` 仍导出且 `output.schema/render` 契约不变，则零改动；否则改注册形态 |
| Session 上下游职责拆分、弃用 `Session.create` 等 | `ctx.on("session/event", (session, ev) => …)`（index.mjs:545）与 gate 标记挂在 session 对象上的 Symbol | **中** | 改为从新投影/数据接口读，不再写 session 自定义属性；落盘 gate-marks 已有，可去掉内存 Symbol 兜底 |
| `ctx.emit()` 改为跑完全部监听器再抛 `AggregateError` | 全仓 `ctx.emit` 计数 **0** | 无 | — |
| 移除 `agent-loop` 工厂与声明式 `agents` 配置，统一 `ctx.agents` | 全仓 `ctx.agents` 计数 **0**；但 `export const inject = ["agents","tools"]` | **低**（服务名需确认存在） | 若服务改名/移除，改 `inject` 列表；我们只用 `exec.agent?.session` 读上下文 |
| Cordis 4.0-rc12：Loader/Include API、YAML 解析、配置校验 | 插件形态是 `apply(ctx, config)` + `inject`（Cordis 插件） | **中** | 在目标版本上冒烟：能否加载、能否读到 config、`configFile` 外置合并是否仍生效 |
| 配置文件校验变严 | 我们读原始 `config` 对象（未声明 schema） | **低** | 出现未知键报错时，把我们的键加入 `config` schema 或降级为宽松读取 |
| 文件编辑模式切换为 `apply_patch` | `FILE_EDIT_TOOLS` / `DEFAULT_BLOCKED_TOOLS` 已含 `apply_patch` | 无（已对齐） | 升级后确认新工具名集合无新增（如 `multi_edit` 是否废弃） |
| Node 最低 24.22.3 | `engines.node = "^22.19.0 || >=24"` | 低 | 0.3 用户会被 `>=24` 覆盖；若要严格，改为 `>=24.22.3` |
| `ctx.deepseekAuth` 统一授权（模型/搜索/抓取） | 插件不直接取授权，只用 host 工具 | 无 | — |
| 前端槽位/样式隔离变化 | 本插件无 `client` 包 | 无 | — |

## 3. 适配步骤（B 阶段可直接照做）

1. **探针脚本（只读）**：在目标版本环境里 `import("@deepseek-ai/dsh-tools")` 打印导出键；`import("@deepseek-ai/dsh-llm")` 确认 `createUserMessage` 仍在。
2. 按探针结果改 `peerDependencies` 与（必要时）3 处注册代码；每处先写失败用例（现有 `test/` 已覆盖 gate 纯逻辑，注册层需新增“导出形状”断言）。
3. 在测试端 `D:\software\DSH-test\home` 加载一次，跑 `node D:\software\ToolsUse\_tools\dsh\test-end-freeze.mjs --check` 前后对比。
4. 回归：`node --test`（当前 165 用例）+ 桌面端关开插件，看日志 `plugin loaded` / `inject vN` 与门铃注入是否正常。
5. 原计划「第 3–4 步都过才放宽 peer」；**2026-12-15 本人要求先适配新版、同时兼容现在**，且源码层未发现接口断裂，故先放宽声明并保留 0.2 分支；在 0.3 上的运行验证（第 3–4 步）仍需本人装 0.3 后完成，见第 4 节。

## 4. 已查清与仍未实测（2026-12-15）

源码层（`node D:\software\ToolsDev\dsh_upgrade\dsh_source_check.js --target 0.3.0-rc.2`，27 包对照 0.2.2-rc.5，结果 `no source-level break found`）：

- `@deepseek-ai/dsh-tools` 仍有 `defineTool`（选项 `name`/`description`/`parameters`/`output.schema`/`output.render`/`execute` 未变）与 `ToolsService`（服务名 `tools`，`register()` 在）；我们 3 处注册不用改。
- `@deepseek-ai/dsh-llm` 仍有 `createUserMessage`，`form: 'instructions'` 仍在 `ContextForm` 里。
- `inject` 的 `agents` 服务仍在（`@deepseek-ai/dsh-agent` 的 `super(ctx, 'agents')`）；`session/event` 仍是 `(session, event)`；`user/message`/`assistant/message`/`tool/result`/`turn/start`/`turn/end` 都在，`assistant/message`（`{message, stream, ...}`）与 `tool/result`（`{message, ...}`）的数据形状与 0.2.2-rc.5 逐项一致。
- 删除导出（`dsh-tools` 的 `ToolExecutor` 等、`dsh-llm` 的 `assertUsableApiKey` 等）本插件都没用。

仍未实测：

- 0.3.0-rc.2 宿主上**实际加载**（`plugin loaded`、三行 `* tool registered`、`session/event` 监听是否正常）——本机没装 0.3，本轮没跑。
- Cordis 4.0-rc12 loader 对本插件 `apply(ctx, config)` + `inject` 的加载效果——未实测。

## 5. 回滚

- 本清单阶段无代码改动，无需回滚。
- B 阶段改动前：`git tag pre-0.3-compat`；若测试端失败，`git reset --hard <tag>` 并按原 peer 区间重新打包。

## 6. B 阶段进度（2026-12-13；2026-12-15 更新）

已在**不依赖 0.3 安装**的前提下备好资产：

| 资产 | 作用 | 命令 |
|---|---|---|
| `peer-range.mjs` | 判断「某版本是否落在 peer 区间内」，含预发布语义，引 0 个依赖 | `node test/peer-range.test.mjs` |
| `test/host-contract.test.mjs` | ①红门：peer 区间必须接受本文标题里的目标版本；②结构护栏：`inject` 精确值、0.3 破坏性 API 零出现、3 处注册都走 `defineTool` + `ctx.tools.register` | `node test/host-contract.test.mjs` |
| 红门（适配完成前应红） | 防「文档写着适配了、声明却还挡着」 | `node test/host-contract.test.mjs --target=0.3.0-rc.2` |

现状（2026-12-13）：`peer-range` 用例全绿；红门**红**（当时上界 `<0.3.0-0` 排除 `0.3.0-rc.1`）；结构护栏绿。

### 2026-12-15：声明放宽（保留当前兼容）

- 目标：同时接受 0.3.0-rc.2 与当前 0.2.2-rc.5；**运行代码不改**（源码层核对无接口断裂）。
- `package.json` peer 追加 `|| >=0.3.0-rc.1 <0.4.0-0`（原有 0.1/0.2 分支全部保留）。
- 用例：`test/host-contract.test.mjs` 新增「兼容现在（0.2.2-rc.5 与 0.2 各分支）」与「0.3.0-rc.1/rc.2/0.3.0 接受、0.4 拒绝」；红门目标改 0.3.0-rc.2，**已由红转绿**。`test/peer-range.test.mjs` 的区间常量同步。
- 实际版本 0.15.0，`CHANGELOG.md` 有对应段。
- 仍未实测：在 0.3.0-rc.2 宿主上加载（见第 4 节）；需本人装 0.3 后看日志确认。

两个实测结论（别再猜）：

- **预发布坑**：`>=0.3.0-rc.1 <0.4.0-0` 只放行 `0.3.0-*`；`0.3.1-rc.1` 这类**更高 patch 的预发布**仍被 npm 规则挡掉（预发布只匹配"同 major.minor.patch 且自带预发布"的比较式）。放宽 peer 时要按这条在测试里验证，不要以为"下界写了 rc 就全放"。
- **进程内探针做不了**：`@deepseek-ai/dsh-tools` / `dsh-llm` 由宿主注入，宿主进程外 import 报 `ERR_MODULE_NOT_FOUND`（2026-12-13 在插件目录与 `~/.dsh/profiles/web` 各试一次）。所以 0.3 上验接口**只能看插件日志**，不为一次性验收往插件里加常驻探针代码。

### 在 0.3 环境上接着做（替换第 3 节第 3–4 步）

1. 装目标版本并加载插件后，看 `~\.dsh\ops-conventions\ops-conventions.log`：`status tool registered` / `narrow tool registered` / `write tool registered` 三行齐 → 注册接口可用；缺行 → 按该行后面的原因（`defineTool is not a function`、`Cannot find module`、`ctx.tools unavailable`）改注册形态。
2. 三行齐后跑第 3 节回归；声明已按 2026-12-15 放宽（保留 0.2 分支），若回归发现问题再按第 5 节回滚。
3. `node test/host-contract.test.mjs --target=0.3.0-rc.2` 转绿 = 声明与目标版本对齐。
