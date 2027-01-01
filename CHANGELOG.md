## 0.17.1（2027-01-01）

### 修复：Linux 发布测试失败，补发 0.17.1
- 现象：GitHub `release` run #46 的 Test（`npm test`）在 ubuntu Node 22 上失败 3 项，均在 `test/components.test.mjs`；BOM 检查通过，Pack 与 Create GitHub Release 全部跳过，**0.17.0 的 GitHub Release 未生成**。
- 根因：`ops_write` 的 `writeWhitelist` 合同是 Windows 绝对路径；组件测试在 Linux 上用 `mkdtemp` 生成的 `/tmp/...` 当白名单，被 `normalizeWriteWhitelist` 过滤成空，`ops_write` 未注册，依赖它的裸写门也没有候选路径。
- 改法：测试的注册/裸写门断言改用 Windows 样式路径，真实 `ops_write` 落盘只在 Windows 上验证；`ops_write` 的行为合同不变。CI 逻辑测试改为完整 `npm test`，与 release 一致，避免只跑 3 个文件而漏测。
- 验证：Node 22 默认 `node --test` 与 Node 24 `node --test --test-isolation=none` 均 237 项 / 236 通过 / 1 跳过。功能代码与 0.17.0 相同；v0.17.0 tag 已推送但 Release 未生成，改发 **0.17.1**（完整变更见仓库 CHANGELOG 的 0.17.0 段）。
- 本版包含 0.17.0 的全部功能：按模型注入交互策略；单包拆为 bell / write-gates / reply-gates / ops-run / ops-write / observability / model-chain 7 个可开关组件；model-chain 自动换模型与设置页（含 Auto 档位匹配修复）；exec-tools 拆为 ops-run / ops-write。

## 0.17.0（2027-01-01）

### 修复：model-chain Auto 档位匹配（2027-01-01）
- 现象：本机 desktop 的 `modelChain` 两项都没写 `reasoningEffort`（设置页的 Auto），失败日志却是 `model-chain: no next (minimax-cn/DeepSeek-Flash@auto)`，没有切到下一项。
- 根因：`sameModelChainSelection` 对 `reasoningEffort` 做精确字符串比较，链项省略（`undefined`/空串）与当前选择的 `auto` 不相等。
- 改法：`rule.mjs` 新增匹配归一：省略/空串与 `auto`（大小写不敏感）视为同一 Auto；`high`/`low` 等显式基础档位仍严格匹配；返回的下一项保持原样，不改设置页和触发规则。
- 测试：`test/model-chain.test.mjs` 新增「省略档位 ↔ 显式 auto 双向匹配、空串等价、auto 不与 high 混配」用例，先 RED 后 GREEN；全量 237 项，236 通过、1 跳过（原有 `--target` 红门）。
- 该修复随 v0.17.0 发布；link 方式同步后由本人重载插件生效。

### 拆分：exec-tools 拆为 ops-run / ops-write（2027-01-01）
- 起因：原 `exec-tools` 一行同时装 `ops_run`、`ops_write`、`ops_status`，页面「运行中」与行内 `narrowTool`/`writeTool` 子开关状态可能不一致。按本人确认的方案 A 拆成两行，让每一行直接对应一个工具的启停。
- 改法：`cordis.patch.yml` / `package.json` exports/files / CI / `sync.cmd` 把 `exec-tools` 换成 `ops-run` 与 `ops-write`；新增 `ops-run.mjs`、`ops-write.mjs`，删除 `exec-tools.mjs`。`ops-run` 注册 `ops_run`（需 `narrowConfigFile`）与 `ops_status`，并保留 `ops_run` 的调用方工作区/会话授权；`ops-write` 注册 `ops_write`（需 `writeWhitelist`）。
- 开关收口：三个执行工具只认对应组件行；移除 `features` 里的 `statusTool`/`opsRun`/`opsWrite` 与 `execTools` 组（现为 conventions、observability 两组共 12 项），旧 `narrowTool`/`writeTool`/`statusTool` 配置键不再起作用。
- 依赖修正：`write-gates` 的裸写门只跟 `ops-write`、裸调用门只跟 `ops-run`；候选规则按 `writeWhitelist`/`narrowConfigFile` 是否配置生成，运行时按伙伴组件是否挂载启停，不再被旧 `narrowTool`/`writeTool`/`features` 键关掉。
- 本机迁移：desktop 的 `ops-run` 行开启、`ops-write` 行保持关闭；web 两行均关闭；备份在 `D:\software\ToolsDev\_backups\bell-split-ops-20270101\`。
- 测试：`test/components.test.mjs` 更新为 7 组件，并新增「旧开关不控制行挂载」「裸写门只跟 ops-write、裸调用门只跟 ops-run，伙伴挂载/卸载生效与闲置」断言；`test/config.test.mjs` 更新功能表断言。全量 236 项，235 通过、1 跳过（原有 --target 红门）。
- 该拆分随 v0.17.0 发布。

### 新增：model-chain 设置页（2027-01-01）
- 起因：模型链只能手改 JSON 不方便；按本人决定做插件内设置页（方案 A），只做 model-chain 这一行。
- Host：`model-chain.mjs` 导出 `Config`（schemastery；`modelChain` / `modelChainCodes` 为 `.volatile()` 字段，`@deepseek-ai/schemastery` 加入 peerDependencies）；`index.mjs` 在事件发生时现读 `.get()`，即使初始空链也注册监听，设置页保存后无需重启插件即生效。profile 的 `model-chain` 行成为链的唯一来源，`ops-conventions*.json` 不再带 `modelChain` / `modelChainCodes`。
- Client：新增 `client.js`（`dsh.client` + `./client` 导出，package `files`/CI/`sync.cmd` 同步），模块 id 为包名 `dsh-ops-conventions`；注册 `plugins.row.config`（key `dsh-ops-conventions#dsh-ops-conventions-model-chain`），通过 `ctx.configForms.get(行 id)` 读快照/`mutate` 保存，用 `ctx.modelDirectories` 的已有模型目录（provider 分组 + 推理档位）做下拉添加；页面支持加入链尾、上移/下移、删除、逐项档位选择、保存/放弃修改、只读与目录错误提示。
- 挂载：`cordis.patch.yml` 新增第 7 行 `dsh-ops-conventions-ui`（name 为包名 `dsh-ops-conventions`，`config.enabled: false`）承载浏览器半区；Host `apply` 直接返回，不重复注册组件，profile 不需要新增行。
- 测试：新增 `test/model-chain-ui.test.mjs`（客户端契约 + 纯函数）；`test/components.test.mjs` 当时更新为 6 组件 + UI 根行（后续 exec-tools 拆行后为 7 组件），并加 volatile 引用实时读取用例；`test/host-contract.test.mjs` 的 peer 检查扩到全部组件入口。全套 236 项 235 过 1 跳过。真机页面需本人重载插件后验证。

### 新增：自动换模型组件（model-chain，2027-01-01）
- 背景：模型调用优先级链（默认第一项、额度/限流类失败后自动换下一个）按本人决定做进本插件，成为第 6 个可独立开关的组件，不另起插件。
- 改法：新增 `model-chain.mjs` 入口与 `dsh-ops-conventions-model-chain` 行（`cordis.patch.yml`、`package.json` 的 exports/files、CI 语法检查、`sync.cmd` 同步清单）；纯函数 `normalizeModelChain` / `nextModelInChain` / `normalizeModelChainCodes` / `isModelChainError` 放 `rule.mjs`；`index.mjs` 仅在该组件挂载时注册 `agent/created` 与 `agent/request-finish`。
- 行为：`agent/created` 且 `source === "startup"`、非子代理会话时选 `modelChain[0]`；失败（默认 `QUOTA` / `ACCOUNT_QUOTA` / `RATE_LIMIT`，可用 `modelChainCodes` 改）时先 `await next()`，下游不重试才从当前完整选择（provider/model/reasoningEffort）在链中的位置取下一项并 `agent.model.select()`。最后一项、链外模型不换；`AUTH`、`CONTEXT_WINDOW_EXCEEDED` 默认不触发；链为空时组件休眠。
- 边界：`select()` 从下一个尚未准备的步骤生效，当前失败请求不重发（本轮仍报错结束，下一条消息换新模型）；`RATE_LIMIT` 会先由 `dsh-llm-retry` 按策略重试，耗尽后本组件才切。
- 测试：新增 `test/model-chain.test.mjs` 3 例（纯函数先 RED 后 GREEN）；`test/components.test.mjs` 增 model-chain 组件行为用例并更新为当时的 6 组件契约；README 增「自动换模型：模型优先级链」节。

### 拆分：单包拆成 5 个可独立开关的组件（门铃 / 写入门禁 / 回复门 / 窄工具 / 观测）
- 起因：此前 `dsh-ops-conventions` 整包一个 `apply`，插件页只有一条开关；想单关门铃/单关窄工具做不到。
- 改法：`cordis.patch.yml` 改为插入 5 行同包子路径组件：`dsh-ops-conventions/bell`、`write-gates`、`reply-gates`、`exec-tools`、`observability`
  （行 id 为 `dsh-ops-conventions-<组件>`）；`package.json` 的 `exports`/`files` 补齐 5 个入口；新增 `bell.mjs` 等 5 个小入口。
- 共享核心：`index.mjs` 仍是核心（配置解析/合并、规则、gate-marks 落盘、会话 Symbol 标记、日志/信号），导出
  `applyComponent(ctx, config, 组件名)`；5 个入口按组件名只注册自己的钩子/工具。跨组件状态放 `globalThis[Symbol.for(...)]`，
  按 `logFile` 隔离部署（测试互不串），同进程内 5 个组件实例共享已注入版本、回复缓存、已读标记与写入计数。
- 依赖处理：`ops_run` 的调用方授权从写入门禁挪到 `exec-tools`（跟工具走）；`write-gates` 的裸写禁区/裸调用拦截仅在
  `exec-tools` 组件实际挂载时生效，`replyCheckBlock` 仅在 `reply-gates` 挂载时生效；伙伴组件卸载后自动闲置。
- 行为澄清：`features.bell=false` 只关门铃，不再像以前那样在首个 pre-step 早退、连带跳过状态/维护/信号/压缩/回复检查；
  模型交互策略注入归 `bell` 组件，不再受 `features.bell` 影响（组件关掉才停）。
- 根入口 `index.mjs` 的 `apply` 保留为「一次全装」（兼容旧 profile 与既有测试），但 bundle patch 不再插入它，避免重复注册。
- 配置迁移：5 行各读自己的 `config`（`configFile` 打底 + YAML 显式键覆盖）。旧 profile 的 `id: dsh-ops-conventions` 行
  不再匹配任何 bundle 行，必须改成 5 行并把原 config 交给每一行（推荐把覆盖键挪进 `configFile` JSON，5 行只写 `configFile`）；
  未迁移时 5 行会按默认配置加载（只有门铃 + INDEX 门开，窄工具/待办门/结构门/回复扫描等全部关闭）。
- 测试：新增 `test/components.test.mjs` 4 例（patch/exports 契约、每组件只注册自己的钩子、伙伴组件挂载/卸载时依赖门的启停、
  5 个独立 ctx 合起来等价于单入口）；原有 223 例保持通过（1 例 --target 红门跳过）。
- 该拆分随 v0.17.0 发布。

## 0.16.0（2026-12-27）

### 适配：宿主声明放宽到 DSH 0.4.0-rc.1
- 目标：上游最新 0.4.0-rc.1（2026-12-26 发布）；本机仍是 0.3.0-rc.5。
- 源码层：`dsh_source_check.js --target 0.4.0-rc.1` 对 `dsh-ops-conventions@0.15.3` 判 OK（symbols=1 slots=1）→ 运行时代码不改。
- 改法：`package.json` 两条 peer 区间（`@deepseek-ai/dsh-tools` / `@deepseek-ai/dsh-llm`）各追加 `|| >=0.4.0-rc.1 <0.5.0-0`，保留 0.1/0.2/0.3 分支。
- 测试：`test/host-contract.test.mjs` 目标改 0.4.0-rc.1（读 `docs/COMPAT-0.4.md`）；新增 0.3 兼容保留与 0.4 接受/0.5 拒绝用例，先红后绿；`test/peer-range.test.mjs` 常量同步。
- 未实测：0.4.0-rc.1 宿主上的实际加载（本机未装 0.4）；详见 `docs/COMPAT-0.4.md`。

### 新增：子会话跳过面向用户的回复门（2026-12-20）
- 识别：会话投影里 `record.rows.subagent.val.identity` 非空即子会话（普通会话 `val={}`）；`compactionStats()` 增加 `subagent` 标记（`isSubagentProjection`）。
- 行为：子会话跳过 replyChecks / replyTimeCheck / todoReplyGate（这些面向用户）；INDEX/todo/PLAN/裸写等安全门照旧。
- 测试：`test/guard.test.mjs` 新增 2 例（含普通会话对照组），先 RED 后 GREEN；全套 18 个测试文件 PASS。

### 修复：回复核对解除后同一旧回复被重扫重拦
- 现象：上一条回复判定缺待办段后，门禁「自动解除」了它，但每个 step 重扫同一条旧回复又把它重新武装，写操作隔一次被拦一次（2026-12-19 本会话 `deny-reply-check` 49 次）。
- 根因：非时间类违规 `sig` 恒为空，`alreadyBlocked` 永远 false，解除后重扫再次记违规。
- 改法：任何违规都按「规则 id + 回复文本哈希」记签名；被拦过一次后同一条回复不再重新武装。
- 测试：`test/guard.test.mjs` 新增用例（先 RED 后 GREEN），全套 18 个测试文件 PASS。

### 新增：插件日志超过 10MB 自动裁到最近 2000 行
- 新增 `rule.mjs` 的 `trimLogIfBig(file, 10MB, 2000)`；`index.mjs` 的 `log()` 写完即检查。保留尾部以便 BELLVER 仍能读到最后的 `inject vN` / `plugin loaded`。
- 测试：`test/rule.test.mjs` 新增用例（先 RED 后 GREEN）。

### 修复：无害输出重定向（2>&1 / > $null / 2>nul）不算 shell 写
- 现象：只读命令带 `2>&1` 时被当写操作，命令里出现 writeWhitelist 路径（如 `habit_inbox.ps1 -Check`、`tools_check.py`）就撞「裸写禁区」被拒。
- 根因：`isShellWrite` 的 `>>?\s*\S` 把 `2>&1` 也当文件重定向；检查器白名单里明明已剥掉这类重定向，两处口径不一致。
- 改法：新增 `HARMLESS_REDIRECT`，`isShellWrite` 先剥掉 `2>&1/1>&2/>nul/2>nul/> $null/2>$null` 再判；真写文件（`> out.txt`）仍然是写。
- 测试：`test/rule.test.mjs` 新增「shell 写识别：无害输出重定向」用例（先 RED 后 GREEN），全套 18 个测试文件逐个 PASS。

### 调整：planGatePaths 不把工作区一次性脚本当预规划触发
- `ToolsDev/` 的路径触发正则改为排除 `_reports/` 与 `_tasks/`（`ToolsDev/(?!_reports/|_tasks/)…`），两份 `ops-conventions*.json` 同口径；配置在插件加载时读，重载后生效。

### 本机开发 link 模式（对外发布仍用 tgz）
- 起因：本地改代码后若未发版，重装/更新会按冻结的本地 tgz 还原，每次修复都靠发版才能保住改动。
- 改法：`install.mjs` 新增 `--link`；已有 `link:` 依赖时无参数安装/更新会保留 link（不再改回 `file:` tgz）；link 安装使用 Junction 指向仓库，卸载只删链接不删源码目录；安装前检查 link 目标存在，失效时给出修法。**对外发布/分发仍用 tag + 不可变 tgz。**
- 验证：临时 profile `--link` → 无参数重装仍为 link → 卸载后仓库完好；desktop/web 依赖已切 link，`update-all` 后仍为 link 且 lock 已刷新；`tools_check` PLUGINVER/SYNC/BELLVER OK。
- 说明：link 依赖把安装位置绑在源码目录上，仓库搬家需重跑 `--link`；插件页代码来源显示本地 link，不发版不产生新版本号。

### 修复：link 模式下补齐 `@deepseek-ai/dsh-tools` 的 peer 声明
- 现象：desktop 切 link 后日志 `status/write/narrow tool skipped: Cannot find package '@deepseek-ai/dsh-tools' imported from ...\index.mjs`，`ops_run`、`ops_write`、`ops_status` 全部未注册（本机 2026-12-19 15:31 起复现；之前 0.15.3 使用 profile 副本时正常）。
- 根因：DSH 的 `dsh-app-boot` profile resolution 只对 `link:` 层中 `peerDependencies` 已声明的宿主包做拦截解析（`src/profile-resolution/resolver.ts` 的 `routeLinked` / `readPeerNames`）。`@deepseek-ai/dsh-llm` 已声明，所以正常；`@deepseek-ai/dsh-tools` 漏声明，动态 import 落到 Node 原生解析后失败。
- 改法：`package.json` 的 `peerDependencies` 增加 `@deepseek-ai/dsh-tools`（范围与 `dsh-llm` 相同）；`test/host-contract.test.mjs` 新增静态契约：`index.mjs` 里 `from`/`import()` 的每个 `@deepseek-ai/*` 都必须在 peerDependencies 中声明。先 RED 后 GREEN。
- 生效：link 模式下改包声明后需由本人重启/重载 `dsh-ops-conventions`；重载后应重新出现 `ops_run`、`ops_write`、`ops_status` 的注册日志。

## 0.15.3（2026-12-19）

### 预规划门补强：七段、路径触发、受控写/shell 写计入
- 起因：`planGate` 只查 6 段且只在 4 文件/3 目录时触发；改插件/脚本行为（规则里的触发项）或 shell/`ops_write` 写不会计数；同时 `tools_check` 的 TASKDIR 把工作区 `_tasks\PLAN.md` 判 FAIL，按规则写 PLAN 又被结构检查打红。
- 改法：`index.mjs` 的 `planSectionsOk` 要求 7 段（含反前提检查）；新增配置 `planGatePaths`（正则）命中写入目标即要求 PLAN，覆盖文件编辑、`ops_write` 与写命令；`ops_write` 计入文件/目录累计，shell 写按次数计入；`env-before.ps1`/`taskrun.ps1` 的段数口径同步为 7。
- 测试：`test/guard.test.mjs` +5（先 RED 后 GREEN），guard 25/25；`tools_check.py` 的 TASKDIR 允许工作区 `_tasks` 只放 `PLAN.md`（新用例 `test_tools_check_taskdir.py` 5 个，先 RED 后 GREEN）。

### 修复：待办段核对不再逼着中间消息重复待办段
- 现象：生产里中间步的 `agent/pre-step` 收到空 `messages`（日志 `dec=0 in=0`），0.15.2 的「中间工具步跳过待办段核对」判定因此恒为 false；再加上 7a8c290 的「本轮文本优先于上一条回复」，开场句/中间进度句不带待办段就被拒写，只能每条消息都写待办段（2026-12-17 本人指出「待办还在重复输出」）。
- 改法：`index.mjs` 的中间步判定增加 `noNewMessages`（`im`/`dm` 都为空视为中间步，跳过待办段核对）；待办段核对改为对上一条回复与本轮文本分别判，**只报两边都缺的 id**（任一列出即放行）。
- 测试：`test/guard.test.mjs` +2（上一轮已列待办、本轮开头句未列 → 放行；空 messages 的中间步不查待办段），先 RED 后 GREEN；guard 20/20，全套逐文件通过。

### 修复：跨会话 turn/start 不再搬运别的会话的本轮文本
- 现象：主会话这一轮还没写完时，另一个会话（本次是并发子代理子会话）`turn/start`，`index.mjs` 的 `lastAccSid` 分支会把主会话的半截进度文本写进它的 `prevReplyBySid`、并删掉本轮缓存；后续依赖「上一条回复」的检查（待办段核对等）拿到错位文本（2026-12-16 23:12 实测：prevTurn 556→107，两条 edit 被拒）。
- 改法：`rule.mjs` 新增 `sameSessionId`（只容忍 `session-`/`session_` 前缀差异）；`turn/start` 只在同一会话时才转正 `lastAccSid` 的累积文本，跨会话跳过并记 `turn/start cross-session skip` 日志；本会话自己的 turn/start 放行并记 promote 日志。
- 测试：rule +1（sameSessionId）、guard +1（跨会话 turn/start 不搬运；本会话仍转正），先 RED 后 GREEN；rule 82/82、guard 18/18，全套逐文件通过。
- 子会话识别：未加特殊逻辑；子会话身份可从 session projcache 的 `subagent` 行辨认（本次 `272ba975…` 有 `subagent.identity`），留作可选项。

## 0.15.2（2026-12-16）

### 修复：待办段核对不再在中间工具步 / 空回复上硬拦；自检句明确「同一件事不两段重复」
- 现象：`agent/pre-step` 已经跳过中间工具步的回复核对，但 `tools/pre-execute` 的「待办段核对」没有这层判断，导致中间进度句没写「## 待办」就被拒写，只能每条进度都补待办段（2026-12-16 本人指出待办/自检重复）；另上一条回复为空（重载后）时也会被当成漏报。
- 改法：`index.mjs` 在每次 pre-step 记下 `lastReplyIntermediate`（上一条 assistant 带 tool_calls / 最后是 tool 结果），`tools/pre-execute` 的待办段核对遇到中间步跳过；`rule.mjs` 的 `todoReplyMisses` 对空/纯空白回复返回 []。
- 测试：`rule.test.mjs` +1（空回复不报），`guard.test.mjs` +1（中间工具步不拦），先 RED 后 GREEN（rule 81/81、guard 17/17）。
- 门铃句补注：自检「待办/等待/其他主线的 FAIL 归待办，同一件事不两段重复」（VERSION 141→142）。两者都随 0.15.2 发。

## 0.15.1（2026-12-16）

### 修复：现状版本核对不再把「目标版本/兼容区间/上游发布」语境当现状声明
- 现象：回复正文里写「目前 npm 的 latest 是 0.3.0-rc.2」「peer 区间接受 0.3.0-rc.2」会被下一轮的 [版本核对] 当成本机 host 声明报出来（2026-12-16 本会话实际发生；此前只修了待办段）。
- 改法：`staleClaimVersions` 逐行扫描时跳过含 目标版本/目标宿主/兼容/接受/区间/候选/待验证/要装/适配目标/支持范围/npm/registry/dist-tags/latest/next/peer 的整行；本机现状句照常抓。
- 测试：`test/rule.test.mjs` +2（目标/兼容/上游语境不报、同类正文的现状声明仍报），先 RED 后 GREEN（80/80）。

### 改进：守卫拒绝不再重复记 fail；过期时间只拦一次；待办段解析更稳
- 信号重复计数：宿主把门禁拒绝报成 isError 的 tool result，`tools/result` 又记了一次 kind=fail。改法：`rule.mjs` 新增 `isGuardDenyMessage`（识别「操作约定｜…」/「[操作约定…」/「ops_run 被拒：」），`index.mjs` 识别到就不再记 fail；真实失败照记。
- status-time-stale 反复拦：每个 step 的 pre-step 都重扫同一条「上一条回复」的过期时间，导致每个步骤首个写都被拦一次。改法：按「规则 id + 命中的时间文本」签名，同一签名在会话内只硬拦一次（`REPLY_TIME_BLOCKED`），新签名照拦、回复正常后清空。
- 待办段解析：`todoReplyMisses` 原来用 `/##\s*待办/` 在全文任意位置匹配，正文行内代码提到标题字样会截错小节。改法：改为按行扫描，只认行首标题（`## 待办` 或单独 `**待办**`），并跳过代码围栏。同时待办段核对优先用「本轮已写文本」，本轮没文本才回落到本会话上一条回复（修中途换 step/重载后永远判缺）。
- 测试：rule +2、guard +3（先 RED 后 GREEN）；`node test/rule.test.mjs` 78/78、`node test/guard.test.mjs` 16/16，逐文件全部测试通过。

### 修复：现状版本核对不把「待办」段里的待验证目标版本当成现状声明
- 现象：回复的「## 待办」段里写「装 DSH 0.3.0-rc.2 后验证（当前 live=0.2.2-rc.5）」，下一轮注入的「[版本核对]」把目标版本 0.3.0-rc.2 当成本会话的现状声明报出来（2026-12-16 本会话实际发生）。
- 改法：`staleClaimVersions` 逐行扫描时维护标题状态：进入「待办」段（`## 待办` / 单独 `**待办**`）后跳过该段，遇到下一个标题退出；正文仍按原规则扫描。
- 测试：`test/rule.test.mjs` +3（待办段目标版本不报、正文旧版本仍报、待办段结束后的正文仍扫描），先 RED 后 GREEN；`node test/rule.test.mjs` 74/74。

### 修复：新会话不再借用上一个会话的回复做「待办段核对 / 回复核对」
- 现象：新会话还没有自己的回复时，门禁把上一个会话的最终回复（`prevReplyGlobal`）当「上一条回复」。那个回复里没有本会话待办里 ASK/OPEN 的 id，新会话的所有写类工具被连续拒绝（2026-12-16 本机新会话实测 5 次 deny-todo-reply）；同一兜底还让开局的「[版本核对]」核对上一个会话的回复。
- 根因：`index.mjs` 的版本扫描（原第 828 行）与待办段核对（原第 994 行）都写 `prevReplyBySid.get(sid) || prevReplyGlobal`；`sid` 是新会话时本会话还没有回复，键不存在，就落到全局旧回复。
- 改法：`rule.mjs` 新增 `pickPrevReply`——有会话时只取本会话自己的上一条回复（没有就返回空，由调用方回落到本轮文本），不再落到全局；只有无会话（子代理等）保留全局兜底。`index.mjs` 两处调用改用它。
- 测试：`test/rule.test.mjs` +3（新会话不取全局、有自己回复优先自己、无会话保留兜底）；`test/guard.test.mjs` +2（新会话待办段核对不被旧会话回复判缺；新会话不被旧会话回复触发回复核对）；先 RED 后 GREEN，逐文件全套通过。
- 未发版：版本号保持 0.15.0（避免 repo/cache-tgz/installed/profile-dep 四处版本不一致），只同步已装副本；发布时由发布流程统一升版本 + 打包。

## 0.15.0（2026-12-15）
### 适配：DSH 0.3.0-rc.2，同时保留 0.2.2-rc.5 兼容
- 背景：npm `@deepseek-ai/dsh` latest 已到 0.3.0-rc.2，本机仍是 0.2.2-rc.5；插件 peer 上界 `<0.3.0-0` 在安装/启用检查时会挡住 0.3。
- 源码层核对（`dsh_source_check.js --target 0.3.0-rc.2`，27 包）：无 source-level break；`defineTool`/`ToolsService`(tools)/`agents` 服务、`session/event`、`createUserMessage` 都在，事件形状与 0.2.2-rc.5 一致 → 运行代码不改。
- 改法：`package.json` peer 追加 `|| >=0.3.0-rc.1 <0.4.0-0`；原有 0.1/0.2 分支全部保留（当前 0.2.2-rc.5 仍被接受）。
- 测试：`test/host-contract.test.mjs` 新增「兼容现在（0.2.2-rc.5 与 0.2 各分支）」与「0.3.0-rc.1/rc.2/0.3.0 接受、0.4 拒绝」；红门目标改 0.3.0-rc.2，红→绿；`test/peer-range.test.mjs` 常量同步。
- 未实测：0.3.0-rc.2 宿主上的实际加载/三行注册/回归（本机未装 0.3）；详见 `docs/COMPAT-0.3.md` 第 4、6 节。

## 0.14.9（2026-12-14）
### 修复：窄工具 `ops_run` 改异步 spawn，不再卡住宿主事件循环
- 现象：`ops_run` 用 `spawnSync` 同步跑脚本，子进程跑多久宿主就被卡多久（`checks-run` 约 11–19 秒、`maint-weekly` 约 57 秒）；期间界面连接无法响应，客户端重连后重新加载会话历史（界面显示「载入历史…」）。
- 改法：`narrow.mjs` 的 `defaultSpawn` 改为异步 `spawn`（`await` 子进程结束，stdout/stderr 收集、超时 kill、上限截断逻辑不变）；`runNarrow` 改为 `await spawn(...)`。spawn 实现可注入，便于测试。
- 测试：`test/narrow.test.mjs` 新增 2 条（`runNarrow` 等待异步 spawn 且事件循环可跳动；`defaultSpawn` 注入 fake child 验证 close 时汇总输出），全套 16/16。
- 生效：改的是插件代码，关开 `dsh-ops-conventions` 一次即可（热重载），不需要重启宿主。
## 0.14.8（2026-12-12）

### 习惯收件箱：过滤后台子代理的完成通知

- 现象：`Background subagent la-42 finished and will do no further work ...` 以 `user/message` 进入捕获，正文里带「为啥/不对」等词就能过标记判断，被当成用户追问记进 `habit_inbox.jsonl`。
- 改法：`rule.mjs` 的 `habitCandidate` 增加前缀过滤 `/^background\s+(subagent|job)\b/i`（与既有的 `background job` 过滤合并口径）。
- 测试：`test/rule.test.mjs` 新增反例（通知体带纠正词也必须返回空）；全量 rule 用例 68/68。

## 0.14.7（2026-12-11）
### 修：ops_write 写回不再把 CRLF 写成 LF

- 现象：往 CRLF 笔记（如 `linear_algebra` 各篇）用 `ops_write` 全文写回后，行尾变成 LF，`notes_check` 报 mixed line endings；此前只能再用一次相对路径 python 绕过裸写禁区归一。
- 做法：`rule.mjs` 新增纯函数 `preserveWriteEol(content, previousContent)`——原文件含 CRLF 时把新内容统一转 CRLF，否则原样；`index.mjs` 在 `prepareWriteContent`（BOM 处理）之后、落盘之前调用。
- 测试：`test/ops-write.test.mjs` +3（CRLF 保留、LF 不动、新文件不动、已 CRLF 不重复转换），全量 `node --test` 165/165。
- 生效：改的是插件代码，需关开 `dsh-ops-conventions` 一次。
## 0.14.6（2026-12-10）

### 结构门 × 裸写禁区死锁：检查器载体放行

- 现象：别的会话要把规则写进 `ToolsDev` 的清单/门铃文件时，结构门要求先跑 `tools_check.py`；而 0.14.5 起 `writeWhitelist` 会被派生进裸写禁区，恰好登记了该文件——shell 里跑检查器（命令带 `2>&1` 即被判成"写"）被拒，形成「不跑检查器不许写 / 跑检查器又被拒」的死锁。复现命令：`"x=" + (Get-Date); python .\tools_check.py 2>&1 | Select-Object -Last 12`（workdir 在工具区）。
- 根因：严格白名单 `isCheckerCommandSafe` 只认「检查器 / 显示命令」为段，带无害前缀的调用落到结构门；结构门按 workdir 判写、裸写禁区按路径命中判写，两处都没有「这条命令只是在跑检查器」的豁免。
- 改法：`rule.mjs` 新增 `isStructCheckerCarrier(name, args, gates)`——shell 且含检查器、剥掉安全重定向后无写动词/文件重定向/`&&` 串联即算载体；`index.mjs` 在 `isCheckerCommandSafe` 之后早退放行，落盘标记仍由 post-execute 的 `structCheckIds` 写入。刻意收窄：`Remove-Item x; python tools_check.py`、`python tools_check.py > out.txt`、`... && echo` 仍拒。
- 测试：新增 `test/checker-carrier.test.mjs` 7 条（含两条反例）；全量 16 个测试文件逐个 `node test/<file>` 全 PASS。

## 0.14.5（2026-12-08）

### 裸写禁区从 `writeWhitelist` 派生：登记即"只走 ops_write"

- 背景：白名单只管"走通道时放不放"，管不住"必须走通道"——`tools-run.json` 等文件此前不在 `denyRawWritePaths`，一次提权就能用 `write`/`pwsh` 裸写绕过 `whitelist-edit`。
- 改法（本人 2026-12-08 选 B）：新增 `rule.mjs` 的 `rawWritePathsFrom(config)` = 显式 `denyRawWritePaths` ∪ `writeWhitelist` 全部条目（归一化/去重/目录去尾斜杠）；`index.mjs` 改用该函数；`config.mjs` 的 `rawWriteGate` 改为「两处任一非空即开」。
- 效果：**凡登记进 `writeWhitelist` 的路径（含目录子树），`write`/`edit`/`pwsh` 等裸写一律被拒**，只留 `ops_write` / `ops_run`（两者在禁区内豁免，避免死锁）。
- 测试 +2（去重、目录前缀命中、`ops_write` 豁免、未登记不拦、只有 `writeWhitelist` 也能开门），`node --test` **155/155**。

## 0.14.4（2026-12-02）

### 安装器备份轮转：profile 的 `package.json.bak-*` 只留 5 个

- 现象：每台 profile 累积 23 个 `package.json.bak-*`（每次 install/update 一个），无上限。
- 改：新增 `retention.mjs`（纯函数 `selectStaleBackups`）+ 单测；`install.mjs` 备份后按名称排序删最旧，保留 `BACKUP_KEEP = 5`；`package.json files` 加 `retention.mjs`。
- 本机已清：desktop/web 各从 23 个降到 5 个（另一处 `.bak-config-`/`.bak-migrate-` 分属其它写入方，见工具区清扫器）。
- 测试 +2，`node --test` **153/153**。

## 0.14.3（2026-11-22）

### 修：结构门误伤——正文里出现命令字样不该触发

- 反馈来源：博客会话编辑文档时被 `结构门:env` 拒一次，原因是**正文里有 `reg add` 字样**；插件日志核对：`guard deny-struct gate=env … tool=pwsh`（2026-11-21T17:33/17:39Z 两条），确实是 shell 命令把文档正文带进了命令文本。
- 改法（`structGatesFor`）：
  - **shell 工具**：先剥离引号与 here-string 内的文本（`stripQuotedText`）再匹配——被引号包住的命令字样是数据，不是要执行的命令；裸写的 `reg add HKCU\X` 仍照样拦。
  - **文件工具**（`write`/`edit`/`multi_edit`/`apply_patch`/`notebook_edit`）：只看路径类参数（`path`/`file_path`/`paths` 等），**绝不看 `content`/`old_string`**。
  - **未知能力**（工具名为空或 `ops_run`/`ops_write` 这类）：保持 fail-closed，仍按全部字符串匹配。
- 已知代价（有意接受）：`pwsh -Command "reg add …"` 这种把命令整体塞进引号的写法会漏拦——门禁是提醒件，不为它牺牲日常可用性。
- 测试 +1（write/edit 正文含命令字样不触发、路径命中仍触发、shell 裸命令仍触发、未知能力仍 fail-closed），`node --test` **147/147**。

## 0.14.2（2026-11-22）

### 修：`test/plan-file.test.mjs` 带 BOM，导致 v0.14.1 的 release 直接失败

- 现象：v0.14.1 的 release 工作流在第一步 `Reject BOM in release files` 退出（日志点名 `./test/plan-file.test.mjs`），Test/Pack/Release 全没跑，Release 未生成。
- 修：去掉该文件 3 字节 BOM（1145 → 1142 字节）；全仓复扫 json/yml/yaml/mjs/md，仅此一个。
- 机制补救：新增 `test/bom.test.mjs`，`node --test` 扫全树，任何 BOM 文件即失败——本地测试就红，不用等打完 tag 才发现；CI 同一门禁保留作双保险。
- `node --test` **146/146**。

## 0.14.1（2026-11-22）

### 功能分区：三组开关（A 方案）

- 现状：子系统已到 15 项，职责从“约定执行”扩到“观测 + 宿主执行工具”。按演进节奏分三组（`config.mjs` 的 `FEATURE_GROUPS`）：
  - `conventions`：`bell` `indexGate` `todoGate` `structGate` `replyCheck` `planGate` `rawWriteGate` `bareCommandGate`；
  - `observability`：`statusLine` `maintHint` `signals` `versionWarn` `statusTool`；
  - `execTools`：`opsRun` `opsWrite`。
- 用法：`features: { "execTools": false }` 一次关整组；组名与单项开关同级、不嵌套。语义仍是**只能减不能加**（组名写 true 不会打开没配置的子系统）。
- 包结构不变（仍 1 个包），只是开关分组 + README 分节，发版链路不翻倍；等出现“只装门禁不装执行工具”的需求再考虑物理拆包。
- 测试 +2（组关整组/其它组不受影响、组名 true 不打开未配置项），`node --test` **145/145**。

## 0.14.0（2026-11-22）

### 预规划门按会话工作区解析 PLAN.md

- 起因：`planFile` 是全局单一路径（原来是 `ToolsDev\tasks\PLAN.md`），在别的工作区做多文件任务时，写这个文件本身就要 `danger-full-access`——被迫为「写计划」提权。
- 改法：`rule.mjs` 新增纯函数 `planFileFor(configured, workspace)`；`index.mjs` 在预规划门里用 `resolveCallerWorkspace(sess, agent)` 拿到会话工作区，解析成 `<workspace>\_tasks\PLAN.md`；拿不到工作区时回落到配置的 `planFile`（行为不变）。
- `isPlanTarget` / `planSectionsOk` 改为接收目标路径参数，不再依赖模块级常量。
- 测试 +5（工作区优先、尾部分隔符、正斜杠、无工作区回落、全空）。

## 0.13.0（2026-11-21）

### 裸调用拦截 `denyBareCommands`：这三种命令必须走 `ops_run`

- 起因：`habit_inbox.ps1 -Done N -Layer L -Why "<自由文本>"`、`ov reindex <任意URI>`、`mem-reindex.ps1 -Uri <任意URI>` 都带着自由文本或可变 URI，白名单（只认字面量）永远装不进去，于是每次都要人点「允许一次」。而这三件事其实都有免审批入口。
- 新配置 `denyBareCommands: [{ id, pattern, hint }]`：shell 命令串命中 `pattern`（正则，自动加 `i`）就拒绝，回 `hint` 指回替代入口。默认不配＝不生效；非法正则/缺字段的条目跳过不抛。
- 正则只锚「语句开头或 `; | &` 之后」，所以 `Get-Content D:\x\mem-reindex.ps1` 这类**读**不受影响；`ops_run` / `ops_write` / 其它非 shell 工具完全不查。
- 能力自检：`opsRun` 关着时门禁自动不生效（没有替代通道就不拦），日志写 `bare-deny gate: idle`。
- 新增 `features.bareCommandGate`，可用 `features: { "bareCommandGate": false }` 关。
- 测试 +6（规则构建与非法正则、裸 ov reindex、启动 mem-reindex*.ps1、读脚本不拦、`-Done` 拦而 `-List`/`-DoneFromFile` 放行、非 shell 工具豁免、空规则）。

## 0.12.0（2026-11-21）

### 结构门只读豁免 `writeOnly`：读操作不再被拦

- 起因：结构门只按 `pathRe` 匹配参数里的路径，不看这次调用是不是写。列个目录（`Get-ChildItem D:\software\ToolsUse\_tools`）或 `read`/`grep` 命中路径也会被 `deny-struct` 拦一次，24h 同类 13 次。
- 新增可选门配置 `writeOnly: true`：命中路径时，**能证明是读就不拦**——① shell 且不是写命令（`isShellWrite` 判定）；② 工具名明确只读（`isReadOnlyTool`）。其余情况（`edit`/`write`/shell 写，以及 `ops_run`/`ops_write` 这类能力未知的）**照拦**，保持 fail-closed。
- 默认 `writeOnly: false`，不配就是原行为；`env` 门**不要**加（它靠 `reg add` 这类非写动词匹配，加了会失效），用例里用 `reg add HKCU\X` 钉住这条回归。
- 测试 +7（默认 false、只读命令豁免、写命令仍拦、文件写工具仍拦、只读工具豁免、未知能力 fail-closed、legacy 门行为不变）。

## 0.11.0（2026-11-21）

### 裸写禁区 `denyRawWritePaths`：这几个文件只能走受控通道

- 起因：7 天 222 次授权请求里 142 次（64%）是「从笔记/课程/博客会话跨区写工具区」——改进池、决策台账、记忆索引。它们本来就有免审批入口（`ops_run` 的 `improve` / `decisions` / `todo-write`，`ops_write`），但当时直接用裸 `edit`/`pwsh`，每次都要人点「允许一次」。
- 配置 `denyRawWritePaths: [路径...]`：命中即拒（只报命中的那个路径），拒绝理由指回受控通道。默认不配＝不生效。
- 只拦两种：裸文件写工具（`write`/`edit`/`multi_edit`/`apply_patch`/`notebook_edit` 的 path 类参数）、**命令行写**（先过 `isShellWrite`，只读命令如 `Get-Content` 不拦）。`ops_write` / `ops_run` / `read` / `grep` 一律放行。
- 路径判定按「等于或在其子路径下」，不做裸前缀匹配，避免 `DECISIONS.md.bak` 这类同名文件被误拦。
- **能力自检**：`ops_run` 与 `ops_write` 都没开时门禁自动不生效（没有通道可走就不拦），日志写 `raw-write gate: idle`。
- 新增 `features.rawWriteGate`，可用 `features: { "rawWriteGate": false }` 关。
- 测试 +5（归一化、命中与不命中、内容提到路径不算、只读命令放行、受控通道豁免）。

## 0.10.1（2026-11-21）

### 功能开关表 `features`：一处看全、一处关

- 起因：独立功能已 13 项（门铃注入、INDEX 门、待办门、结构门、回复核对、计划门、状态行、维护摘要、信号采集、版本核对、`ops_status`、`ops_run`、`ops_write`），开关散在 YAML + 两份 JSON 里，插件页只能整插件开关。
- `config.mjs` 新增 `resolveFeatures(config)` 产出 13 个布尔值；`index.mjs` 顶部统一取 `feat`，各子系统的注册/注入条件改读它。
- **语义只能减不能加**：功能要先在配置里配好（`status: true`、`narrowTool: true` 等），`features: { x: false }` 才能关；单独 `features: { x: true }` 不会打开没配置的功能。未知键忽略。
- 开关名：`bell` `indexGate` `todoGate` `structGate` `replyCheck` `planGate` `statusLine` `maintHint` `signals` `versionWarn` `statusTool` `opsRun` `opsWrite`。
- 例：`{ "features": { "planGate": false, "opsWrite": false, "signals": false } }`
- 测试 +3（默认继承、false 可关、true 不能凭空开、未知键/非对象忽略），`node --test` **120/120**。

## 0.10.0（2026-11-21）

### ops_write：宿主侧受控写文件工具

- 新增可选工具 `ops_write`（配置 `writeTool: true` + `writeWhitelist: [...]`，默认关闭）：在宿主进程写单个文件、不经过会话沙箱，因此授权全部放在工具内——绝对路径 + 白名单（精确文件或目录前缀）、拒绝 `..` 逃逸与 `.dsh`/`profiles`/`node_modules`、内容上限 512 KB、`.json` 必须可解析、`.ps1` 自动补 UTF-8 BOM、每次调用写一行审计（`ops_write ok/deny ...`）。
- 纯函数 `normalizeWriteWhitelist` / `isWritePathAllowed` / `prepareWriteContent` 带单测 `test/ops-write.test.mjs`（6 条：白名单归一、精确/目录匹配、越权拒绝、BOM 策略、JSON 校验、超限）。
- `node --test` **117/117**。
- 用途：改工具区脚本、修 BOM 这类「编辑源文件」操作不再需要 `danger-full-access` 审批；`writeWhitelist` 为空时不注册工具。

## 0.9.12（2026-11-20）

### 门禁标记文件清理（补 0.9.11）

- 0.9.11 开始把门禁标记按会话写到 `gate-marks\gate-<sid>.json`，文件会随会话数增长。本次加清理：进程内首次写标记后清理一次——**超过 14 天的删、超过 200 个只保留最新**；删除失败忽略，不影响判定。
- 纯函数 `selectGateMarkFilesToDelete(entries, {nowMs,maxAgeMs,maxFiles})` 带单测（过期 + 超量各删一个、空列表为空）；集成测试沿用 0.9.11 的"换上下文后同 id 放行"用例。
- `node --test` **104/104**。

## 0.9.11（2026-11-20）

### 门禁标记按会话落盘：同一会话换上下文后不再重复被拦

- 问题：三个「本会话已做过」的勾（读 INDEX / 跑待办校验器 / 跑结构门检查）只挂在会话对象的内存符号上（`index.mjs` 的 `READ_INDEX`/`TODO_CHECKED`/`STRUCT_CHECKED`）。会话上下文被替换/重建后，新对象没有这些符号 → 同一会话重复被拦（SIGNALS 24h：struct 105、todo 87、index 50）。
- 改法：`rule.mjs` 新增纯函数 `gateMarkPath(dir, sid)`（sid 净化，非法字符不外逃）、`normalizeGateMarks`、`mergeGateMarks`；`index.mjs` 把勾同时写到 `logFile` 同级的 `gate-marks/gate-<sid>.json`，读取时「内存 → 文件」回退，写失败只留内存（宁可多拦一次，不误放行）。
- 语义不变：真正的新会话（新 session id）仍然要从头做一遍；判定标准一处没放松。
- 测试 +4（路径净化、归一化、并集合并、集成用例：换上下文对象后同 id 放行、另一 id 仍拦），`node --test` **103/103**。

## 0.9.10（2026-11-20）

### 回复核对：扫描拼接后的整条回复，而不是最后一块流式分块

- 长回复分块到达时，最后一块可能从 `## 待办` 之后开始，单独扫描它会误报 `reply-sections-no-todo`（实测 `len=1110 hits=1` 而整条回复两段齐全）。
- 新增 `pickReviewText({prevTurn, prev, cached})` 纯函数：按「整轮拼接文本 → 上一条回复 → 缓存」优先取；`index.mjs` 改用它。

### 版本核对：插件自身版本与依赖范围不再算「本机现状」

- `staleClaimVersions` 先剥掉依赖范围表达式（`>=x <y`、`^x`、`~x`、`x ||`），并把 `live.pluginVersion` 加入忽略集；「现在插件是 0.9.9」「peer 要求 >=0.2.2-rc.1 <0.3.0-0」不再被判为版本误报，真·陈旧版本（如写 `当前宿主 0.2.2-rc.1`）仍会报。

### habit 收件箱：补注入前缀过滤

- `habitCandidate` 的前缀过滤补上：`<openviking-context\b`（带属性的形式，旧正则 `^<openviking-context>` 命不中）、`[上下文提醒]`、`[会话压缩提示]`、`[版本核对]`、`[回复核对]`、`[事件信号]`、`[维护报告]`、`[OpenViking memory plugin]`、`background job …`（后台任务完成通知）。
- 一天内曾有多条这类注入被当用户追问写进收件箱；测试用带纠正词（「别再…」）的真实注入样本作负例，确保它们不会因含 marker 而漏进来。

测试：`node --test` **99/99**（新增 3 条版本核对 + 2 条 habit 过滤，均为先红后绿）。

## 0.9.9（2026-11-20）

### 配置外置：路径类键挪出 `cordis.patch.yml`（B 方案）

- 起因：profile 的 `cordis.patch.yml` 里本插件占约 88 行（其它插件 2–7 行），其中一半是「本机路径」这类纯数据。改一个路径要在几十行 YAML 里找多处。
- 新增 `config.mjs`：`readExternalConfig(config, readJson)` + `mergeExternalConfig`。YAML 里写 `configFile: <json>` 时读该 JSON 作为底，**YAML 显式键优先**，被覆盖的键名记日志；文件读不到/解析失败则完全按 YAML 跑（fail-open，行为不变）。
- `index.mjs` 在 `apply()` 最前面合并，并在插件日志写一行：`config file=… keys=N yamlOverrides=…` 或 `config file unreadable …`。
- 新增 `scripts/migrate-config.mjs`：把 profile 里本插件的「路径类键」（18 个，如 `skillsDir`/`todoFile`/`narrowConfigFile`/`asarCandidates`…）搬到 JSON、YAML 只留开关 + `configFile` 指针；**内建等价断言**（迁移前后插件实际生效的 config 深度相等，去掉新增指针），不一致就不写文件；`--write` 前自动备份 YAML。
- 本机已迁移（desktop）：YAML 该块从 88 行降到 15 个键，路径键进 `D:\software\ToolsUse\_tools\misc\ops-conventions.json`（1427 字节），备份 `cordis.patch.yml.bak-migrate-20261119T160636`；读回等价 OK。
- 兼容：不写 `configFile` 的老配置完全不受影响；web profile 未迁移（仍用内联配置，可用同一脚本单独迁）。
- 测试 +8（无 configFile 不读文件、文件补键、YAML 覆盖并记 overrides、数组整体替换、读文件抛错记 error、非对象报错、空配置返回 null、指针保留），`node --test` 94/94。

## 0.9.8（2026-11-19）

### 修：会话工作区取不到导致 ops_run 全部被拒

- 现象：0.9.7 在本机首次启用 `narrowTool` 后，任何 `ops_run` 调用都被拒，理由「拿不到调用方工作区（会话未提供 cwd/workspace）」。原因是本机会话对象上 **`sess.cwd` 为空**，工作区实际在会话 header/meta 里（对照 `dsh-session` 的 `meta.cwd`、`header.cwd` 与 `dsh-workspace` 用 `header.cwd` 校验的实现）。
- 修：`narrow.mjs` 新增 `resolveCallerWorkspace(sess, agent)`，按 `cwd → header.cwd → meta.cwd → workspace.path → workspacePath → workspaceDir → agent.cwd → agent.workspace.path` 取第一个非空值；仍取不到则维持 fail-closed（拒绝）。测试 +1（8 种字段位置、空串与 null），`node --test` 80/80。
- 说明：v0.9.7 的 tag 与 Release 已在 `bec2d7a` 发布（不含本修复），按「已发布的 tag 不覆盖」约定改为发 0.9.8；启用 `narrowTool` 的用户请升到 0.9.8。

## 0.9.7（2026-11-19）

### 窄工具授权层：按工作区 / 按会话放行（补 0.9.6 的缺口）

- 0.9.6 的 `ops_run` 只有执行层白名单（路径/参数/解释器/超时），**没有授权维度**：一个会话能调的 id，所有会话都能调。本次补上。
- `narrow.mjs` 每条白名单新增 `workspaces`（必填，`["*"]` 表示全局）与可选的 `sessions`（进一步收窄到指定会话 id）；新增 `callerAllowed(entry, {workspace, sid})`，**默认拒绝**：没写 `workspaces` = 拒，取不到调用方工作区 = 拒。
- `index.mjs` 在 `tools/pre-execute` 里拦 `ops_run`：从 `exec.agent.session` 取 `cwd`/`workspace` 与 `id` 做判定，不匹配直接 `deny` 并记 `gate=narrow-scope` 信号；白名单文件每次调用现读，改授权不用重启。
- 工作区匹配按前缀（含子目录）、忽略大小写与斜杠方向；写错类型/相对路径的条目整条丢弃并报错（宁可“未知 id 被拒”，不静默变成全拒或全放）。
- 测试 +11（授权维度：默认拒绝/`*` 全局/子目录/大小写与斜杠/会话收窄/非法条目丢弃），`node --test` 79/79 通过。
- 兼容：0.9.6 写的白名单没有 `workspaces` 会被全部拒绝——这是有意的 fail-closed，升级时按 `tools-run.example.json` 补 `workspaces`。
- 2026-11-19 补：实测本机会话对象上 `cwd` 不在 `sess.cwd`（首次启用时日志报“拿不到调用方工作区”）。`narrow.mjs` 新增 `resolveCallerWorkspace(sess, agent)`，按 `cwd → header.cwd → meta.cwd → workspace.path → workspacePath → workspaceDir → agent.cwd → agent.workspace.path` 取第一个非空值；取不到仍按默认拒绝。测试 +1（8 种字段位置与空值）。

## 0.9.6（续，2026-11-16 / 11-18，随 v0.9.6 一起发布）

### 窄工具逻辑框架：`narrow.mjs` + `ops_run`（2026-11-18）

- 新增 `narrow.mjs`（纯逻辑 + 单一执行入口）：`parseNarrowConfig`（校验白名单：id 合法/唯一、path 绝对且不含 `..`、必须落在 `rootDir` 内、allowedArgs 逐项过滤、launcher 上限）、`planNarrowRun`（未知 id、未授权参数、参数过多/过长一律拒）、`runNarrow`（`shell:false`、固定 `cwd`、`timeoutMs`、`maxOutputBytes` 截断、审计一行、异常不外抛）。
- `index.mjs` 新增可选工具 `ops_run`（`config.narrowTool: true` 才注册，`narrowConfigFile` 每次调用现读，改白名单不用重启）：只接受 `id` + 白名单参数，不接受任意 path/args/cwd。
- 新增 `tools-run.example.json`（通用示例，无个人路径）、`package.json` 的 `files`/`exports` 同步加 `narrow.mjs` 与示例文件、README 增「窄工具」一节。
- 测试先行：`test/narrow.test.mjs` 8 条（合法/非法条目、rootDir 边界含大小写与斜杠差异、未知 id、未授权/超长/非字符串参数、无 allowedArgs 拒绝一切参数、spawn 不用 shell 且固定 cwd、launcher 前缀、输出截断、超时与非零退出、spawn 抛错不冒泡），`node --test` 71/71 通过。
- 默认关闭、本轮不同步、不改任何 profile：启用需要本人加 `narrowTool`/`narrowConfigFile` 两项并关开插件。

### 校验器白名单：允许无副作用前缀，解结构门死锁（2026-11-16）

- 症状：结构检查器命令带前置语句（`[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); python tools_check.py`）时，`isCheckerCommandSafe` 把前缀当成「串联」→ 不给白名单 → 结构门照旧拒绝，而解锁条件恰恰是跑这个检查器，形成死锁，只能靠人工拆命令绕过。
- 修：新增 `SAFE_PREFIX` 白名单，只剥离三种字面写法——`[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`、`chcp 65001`、`$OutputEncoding = [Console]::OutputEncoding`（可连剥 3 条）；剥离后再套原有规则，因此 `前缀; 检查器; Remove-Item`、`前缀; Write-Host x; 检查器` 仍然拒绝。
- 测试先行：先补 7 条断言（3 条应放行、4 条应拒绝）跑出 RED，再实现，`node --test` 63/63 通过。

### 读 JSON 容忍 UTF-8 BOM

- `rule.mjs` 新增 `readJsonFile()`（`JSON.parse` 前剥掉 `^\uFEFF`），替换 4 处 `JSON.parse(readFileSync(...))`：`bell_state.json`、待办 `todo.json`、插件 `package.json`、状态汇总里的待办读取；`index.mjs` 同步替换 3 处（投影缓存、`ops-checks-last.json`、profile `package.json`）。
- 起因：`D:\software\ToolsUse\_tools\todo\todo.json` 被 PowerShell 的 `Set-Content -Encoding utf8` 写成 UTF-8 BOM（首字节 `EF BB BF`），插件状态行显示 `todo items=parse-error`，而 `todo_check.ps1` 用 PowerShell 读所以正常，出现两处口径不一致。该文件已去 BOM；本改动负责读方容错，类似文件再被写坏时不再表现为 parse-error。
- 测试 +2：BOM 开头的 JSON 可解析；带 BOM 的 `todo.json` 下 `statusSummary`/`liveStatusText` 不再出现 `parse-error`。

### 状态行显示待办判定与采样时间

- `liveStatusText()` 新增读 `todoLastFile`（`todo_last.txt`，由每轮 `-Turbo` 里的 `todo-summary` 执行 `todo_check.ps1` 刷新）：状态行从原来的 `todo items=N (ask N; run todo_check for verdict)` 改为 `todo open=0 done=0 ask=2 wait=0 err=0 @HH:mm`；快照 mtime 超过 10 分钟则显式写 `stale … - run todo_check`，读不到则退回条目数。解决"旧会话只读轮拿旧判定当现状报"的问题。
- `index.mjs` 状态行调用补传 `todoLastFile` 配置（两处调用点只改状态行那处；`statusSummary` 原本就传了）。
- 测试 +3：新鲜快照出判定、超 10 分钟出 stale、无 `todoLastFile` 退回条目数。

## 0.9.6（2026-11-08）

### 总开关 enabled

- 配置 `enabled: false` 时 `apply()` 记一行 `plugin disabled by config.enabled=false (no hooks registered)` 后直接返回：插件保持加载，但零注入、零拦截、零扫描、不注册 `ops_status`。
- 默认 `true`（不配等于开）。改开关需重启（配置在启动时读）。
- 测试先行：先写 `enabled:false` 应注册 0 个钩子（RED：实际 4 个），再实现（GREEN）。

### 常驻检查刷新修复（2026-11-10）

- 背景：会话内自动刷新只记 `checks refresh scheduled`，`last-fast.json` 永不更新；250ms 密轮询 45 秒未见子进程（日志 14:38Z）。
- 修：`spawn` 改用绝对路径 `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`（宿主 PATH 可能不含该目录，原先异步 ENOENT 无人接管），并补 `error` / `exit` 监听，失败原因写进插件日志。
- 二次修（同日）：`detached: true` 的子进程在本机宿主里会被立刻回收（实测 350ms exit 0、脚本不执行）→ 改普通子进程；worker 里 `Start-Process` 在沙箱被拒（`Access is denied`）→ `run.ps1` 加 `-NoExit`、worker 进程内调用；状态文件默认改到会话 `%TEMP%\ops-checks-last.json`（子进程可写），worker 用 `-StateFile` 传入。
- 验证：`node --check` 通过，rule 38/38、guard 8/8；worker 非 detached 实测 3.1s、写出 `pass=8 fail=2`。

## 0.9.5（2026-11-08）

### 捕获选择逻辑按 TDD 重做（先红后绿）

- 新增 `isSummaryLike()` 与 `betterAssistantText()`：摘要不占位、非摘要取更长者；测试先写（RED：模块无导出）再实现（GREEN）。
- index.mjs 捕获逻辑改用这两个纯函数，替代内联判断，便于回归测试。
- 流程补硬：门铃 v91 与 `ops-check` 新增「测试先行与先方案」硬性节；`checks.json` 新增 `plugin-tests`（rule + guard 单测必须全绿）作为机械兜底。

## 0.9.4（2026-11-08）

### 只取回复正文，排除 Thinking

- 0.9.3 日志显示被捕获的是 `head="Key observations:"` / `"Now we see the real bug clearly:"`——那是模型的思考文本，被当成“上一条回复”。
- 新增 `pickAssistantText()`：只拼 `type` 为空或 `text` 的内容块，排除 `reasoning/thinking/tool-*`；捕获与扫描都改用它。
- 单测覆盖：reasoning+text 混合时只取 text；纯 reasoning 返回空。

## 0.9.3（2026-11-08）

### 修复“把真实回复当摘要跳过”

- 0.9.2 的跳过条件包含“正文前 300 字符里出现 `User pushes back` 等”，结果一条正文引用日志原文的真实回复（3304 字符）被当摘要跳过，缓存里只剩工具调用旁白（159 字符），因此扫描永远命中不到。
- 现在只跳过“开头就是 `User / The user / Assistant / Summary / Conversation summary`”的整段摘要，并记录被跳过文本的 `head=`。

## 0.9.2（2026-11-08）

### 回复时间新鲜度检查 + 修复“扫错文本”

- 新增 `replyTimeCheck`：取上一条回复里**最后一个** `@HH:mm`，与本轮时间比较；超过 `maxAgeMinutes`（默认 10）或落在未来（默认 5 分钟）即判违规。
- 修复 0.9.0/0.9.1 的“扫错文本”：日志抓到被扫描文本以 `User pushes back:` 等摘要开头（会话压缩摘要冒充了上一条回复），导致违规永不命中。捕获时跳过摘要类文本并记录 `head=`，便于核对。
- 边界：只校验**最后一处**时间戳；引用历史时间（旧日志）可能误报，可把阈值调大或改成只查“现场状态”段。

## 0.9.1（2026-11-08）

### 回复扫描加诊断日志（定位“违规未触发”）

- 每次扫描都记一行 `reply-scan len=… hits=… ids=… head="前60字符"`，用于确认“被扫描的到底是哪条回复、命中了哪条规则”。
- 背景：0.9.0 上线后，一条故意不带采样时间的回复没有产生 `reply-check`。可能是取错回复文本（缓存/会话 id），也可能是规则未生效；先加证据再改逻辑，不凭猜测改。

## 0.9.0（2026-11-08）

### replyChecks 支持 require 与门禁升级

- 规则新增可选 `require`：`pattern` 命中后，若 `require` 不命中才记为违规。例：说到 `bell=vN` 但全文没有 `@HH:mm` → 违规。
- 新增可选 `replyCheckBlock: true`：上一轮回复违规 → **本轮拒绝写类工具**，直到下一轮扫描确认合规；同一违规连续两轮自动解除（防误报死锁），只读与校验器命令始终放行。
- 边界不变：只能在下一轮发现并惩罚，不能阻止违规回复发出。

## 未发布：ops_status.todo 用判定值；信号提示去个人化；本会话提示（2026-11-08）

- `ops_status.todo` 改为 `{items, declared:{ask,machine}, verdict:{open,done,ask,wait,err}}`：`ask` 不再按条目类型计数（曾出现 `ask:1` 与 `done=1` 并存的矛盾）。
- 信号提示文字去掉个人路径（原写 `_tools\misc\IMPROVEMENTS.md`），改为通用句子；需要自定义时用新配置 `signalsHint`。
- 保留 `signalsFile`/`statusRepoDir` 等均为可选配置，默认关闭，不写死任何机器路径。
## 未发布：ops_status 补 git/标记；拒绝原因具体化；本会话信号提示（2026-11-07）

- ops_status 新增 
epo（读 .git refs：head/originMain/pushed）与 maintMarker，一次调用拿全现场。
- 守卫拒绝的 msg 从 `guard` 细化为 `gate=struct:<id>` / `gate=plan` / `gate=todo`。
- 信号提示新增「本会话」路径：本会话累计 ≥3 条且距上次提示 >20 分钟时提示一次（其他会话仍 ≥2 条、每会话一次）。
- 测试 31 pass / 0 fail（含 statusSummary repo 字段用例）。
## 未发布：事件信号（工具失败 / 守卫拒绝）→ 可观测 + 一次性提示（2026-11-07）

- 新增 `signalsFile` 配置：工具调用失败（`tools/result` 的 `isError`）与守卫拒绝各写一行
  `ISO  kind=fail|deny  sid=…  tool=…  msg=…`；文件超过 256 KB 自动裁到最近 200 行。
- 新增纯函数 `signalSummary(text, excludeSid, opts)` / `signalHintText(summary)`（`rule.mjs`，带单测）。
- 每会话一次：最近 24h 内**其他会话**累计 ≥2 条信号时，注入一行「记入 IMPROVEMENTS.md 或大的直接改」。
- 三个 profile 已加 `signalsFile: D:\software\ToolsDev\tasks\SIGNALS.log`；备份 `_backups\profile-signals-20261107`。
- 测试：`node --test --test-isolation=none` 30 pass / 0 fail。

## 0.8.2（2026-11-01）

### ops_status 注册修复

- 注册失败根因：`defineTool` 要求 `output: { schema, render }`；之前只给 `parameters` + `execute`，宿主在注册时读 `output.render` 抛 `Cannot read properties of undefined (reading 'render')`（日志证据：`status tool skipped: Cannot read properties of undefined (reading 'render')`）。
- 修复：补 `output.schema` 与 `output.render`（JSON 文本渲染）。

## 0.8.1（2026-11-01）

### 结构门支持按工具类型限定（tools）

- `structGates` 每项新增可选 `tools: ["pwsh","cmd",...]`：只有这些工具的调用才判定该门。
- 动机：环境门（`reg add`/`Set-Service` 等关键词）对 `edit`/`write` 也生效，导致**编辑提到这些命令的文档也被拦**；限定为 shell 后，文档编辑不再误拦，真实命令仍拦截。
- `structGatesFor(args, gates, toolName)` 新增第三个参数（不传则维持旧行为，向后兼容）；测试覆盖三种情形（shell 命中、edit 不命中、无 toolName 时命中）。

## 0.8.0（2026-11-01）

### 新增回复合规扫描 replyChecks（输出型约定的事后硬化）

- 新增配置 `replyChecks: [{id, pattern, message}]`：在**下一轮** pre-step 检查上一条助手回复，命中注入一条 `[回复核对]` 警告并写入 `replyWarnFile`（按 session + 命中集合去重，避免刷屏）。
- 与 `versionWarning` 共用“上一轮回复”的取值链路（messages → prevReplyBySid → 缓存），规则本身完全由个人配置提供，插件不含任何具体规则。
- 边界：这是事后扫描，只能发现并提醒，不能阻止已发出的回复；不用于替代清单。
- 测试：`checkReply` 单测覆盖命中、无命中、非法正则、两段式检查与误报防护（全过）。

## 0.7.0（2026-11-01）

### 新增只读状态工具 ops_status

- `config.statusTool: true` 时注册 agent 工具 `ops_status`：一次返回门铃 VERSION、插件包版本、待办条数（items/ask/open）、维护报告 Issues 数、记忆库 `.md` 数量与最近更新时间、最近注入/拦截日志摘要。
- 全部只读、路径来自配置（`statusTodoJson` / `todoLastFile` / `maintReport` / `memoryDir` / `logFile`）；未配置的段直接省略。
- 工具用动态 `import("@deepseek-ai/dsh-tools")` 注册：宿主没提供该模块时只记日志，不影响门铃与守卫。
- 默认关闭；README 补配置说明，`statusSummary()` 有单测（含空配置不抛错）。

## 0.6.2（2026-10-29）

### 个人路径配置化、校验器管道白名单

- **去个人化收尾（2026-10-28）**：`status` 现场状态行与 `versionWarning` 版本核对改为配置驱动、默认关闭；路径全部由 `statusTodoJson` / `hostVersionFile` / `asarCandidates` / `versionWarnFile` / `installedProfileDirs` 传入，运行期文件里已无个人绝对路径；删除两处没人用的工具区专用函数。
- **校验器命令允许显示类管道**：`检查器 | Select-Object -Last 3` 曾因“管道一律拒绝”导致跑检查器被结构门自锁；现允许管道右侧为显示类 cmdlet（Select-Object/Format-*/Out-*/Sort/Measure/ConvertTo-Json/findstr/more），`| iex`、`| Remove-Item` 仍拒绝。
- **门铃绑定按渲染文本**：只改代码注释/重构不再强制升 VERSION；改真正注入文本才要求同批升版。

### 版本核对：改用上一轮完整回复 + 警告文件轮转（2026-10-28）


- **会话 id 不一致的接线修复（同日追加）**：观测到一次 `prevTurn=3414`（说明接线本身可行），但下一次 `turn/start` 又变 0——`session/event` 的 sid 与 `agent/pre-step` 的 sid 可能不同。现改为：`turn/start` 同时搬「事件 sid」与「实际累积的 sid」，并维护 `prevReplyGlobal` 兜底；scan 在 per-sid 为空时用全局值；capture/scan/turn 日志都带 `sid=`，下次能直接看出是否同 id。测试 25 pass，三端 index.mjs 哈希一致（`426864563948`）。

- **修复比对源**：`lastAsstBySid` 在 `turn/start` 被清空，因此 scan 比的其实是当前轮的半截回复（日志长期 `asst=0`）。新增 `prevReplyBySid`：`turn/start` 时先把上一轮累积的最长回复挪过去再清空；scan 顺序改为「messages 里的回复 → prevReplyBySid → 当前累积」，日志增加 `prevTurn=`。
- **VERSION-WARN.md 有界**：新增 `appendRotated()`（保留最近 300 行），不再无限增长。
- 测试 `node --test --test-isolation=none`：25 pass / 0 fail；`sync.cmd` + `update-all.mjs` 已装三端（index.mjs 哈希一致）。

### install.mjs：默认钉本地不可变 tgz（原 0.6.1 草稿）

- **不再默认写成 GitHub latest 固定名 URL**：该地址背后的字节每次发版都会变，而 pnpm 锁记的是当时看到的 integrity —— 一发新版就 `ERR_PNPM_TARBALL_INTEGRITY`（或按旧锁装回旧版本，2026-10-27 实测踩到）。现在默认把本机 `_cache\<name>-<version>.tgz`（或仓库根同名文件）复制到 `<profile>\_local\`，依赖写成 `file:./_local/<name>-<version>.tgz`，字节永久不变。
- 想保留旧行为用 `--pin latest`；`--pin <版本|URL|file:...>` 与 `--no-pin` 不变；本机没有对应 tgz 时退回 latest 并打警告。
- 2026-10-27 三端（desktop/web/test）已按此重装，`pnpm install --frozen-lockfile` 三端均通过。
### v0.6.0（2026-10-26）：回归通用插件（不含个人约定）

- **门铃正文通用化**：只保留「read INDEX.md + 每会话每版本一次 + 收尾按清单自检」，删掉所有作者个人规则（待办校验器、四件套、_tasks、命令式措辞、旧快照等）。
- **个人规则外置**：新增 `bellExtra` / `bellExtraFile` 配置——用户把自己的补充规则写在文件里（每次注入现读，改文件不用重启）。
- **可选功能全部改为配置驱动，默认关闭**：`todoFile`/`todoCheckCmd`（待办门）、`maintReport`（维护摘要）、`structGates`（结构门）。
- **修复结构门被早退跳过的 bug**：之前「已读 INDEX 且无待办」会提前 return，导致结构门永远不生效；现在结构门先判。
- **可选待办门**：只认真的跑过校验器；校验器命令白名单仅放行单条命令（禁 `; && || |` 与文件重定向）。
- **`blockedTools` 真正生效**：此前只写进日志，现在参与判定；建议追加 `pwsh`/`bash`/`cmd` 等。
- 测试重写为通用版：`rule` 16 项、`guard` 6 项全过；README 重写为「怎么用到你自己的约定」。


### v64（2026-10-25 20:17）：报状态必须在本轮内重跑现场命令

- 正文改成：「旧快照/记忆卡只作线索，**报状态必须在本轮内跑现场命令**：更早的数字一律作废，写回复前重跑；**同轮内若发生写/推送/改文件也要重跑**。每条状态附命令与采样时间（例：`git status -sb @20:05`），没带=没查」。
- 为什么 v63 不够（记为归因错误）：v63 只要求"写出命令+时间"，没规定**必须本轮重跑、跨轮作废**，后果是仍可贴一条旧命令的时间戳冒充刚查。真正根因是**执行没做**，不是原句有歧义——原句「报状态先跑现场命令」本来就没歧义，是把"没执行"误判成"规则不清"。
- 正文改动需重启宿主才加载（`rule.mjs` 启动时读一次，`VERSION` 每轮读）；重启前会看到"版本号 v64 + 旧正文"，属预期。
- 同批：`ops-skills\VERSION` 62 → 63 → **64**（v63 未真正生效过，直接覆盖为 v64）；`bell_state.json` 绑定 64（sha256 `10D88F3B…`）；`conventions_registry.json` 12 条 22 处，`conventions_map exit=0`。
- 测试：`node --test --test-isolation=none` **34 pass / 0 fail**。

### 规则与守卫补丁 v56–v61（2026-10-24 ~ 10-25，补记）

- **v56**：正文「状态当场取」→「旧快照/记忆卡只作线索，报状态先跑现场命令」（提交 `8a1a3bd`）。
- **v57**：正文「改配置先备份」→「备份 profile 四件套并备回滚，只改最小项、改后验证能启动」（`177889a`）。
- **v58**：待办门禁改为**必须运行 `todo_check`**，读 `OPEN.md` 不再算数（`eb0323a`）。
- **v59**：汇报格式改为命令式——要本人做的事写「命令 + 全路径参数」，不写「建议」（`7080bc5`）。
- **v60**：守卫修缺陷——校验器命令进白名单、`blockedTools` 真正生效、shell 写入加固（`573c866`）。这是对 v58 引入死锁（要求跑校验器，而 `pwsh` 在拦截名单里）的机制补救。
- **v61**：新增「遇到问题先归因：笔误改掉即可；逻辑错误/考虑不周必须写教训并改机制补救，不能只说下次注意」（`0b500ad`）。
- 已知遗留：`ops-skills\VERSION` 被单独改成 62，正文与 `bell_state.json` 绑定仍是 61，版本号与内容错位；本段补记后应重跑 `sync.cmd` 收口。

### install.mjs：把「钉依赖」收进安装脚本，装插件不再需要手写 PowerShell

- 事故背景（2026-10-24）：桌面端 2:11:54–2:20:27 连崩 7 次，根因是 profile 的 `package.json` 被 `ConvertTo-Json | Set-Content -Encoding utf8` 写成带 UTF-8 BOM；宿主 `readProfileManifest` 是 `readFileSync(utf8)` + 直接 `JSON.parse`，遇 BOM 抛 `DesktopHostFatalError` 后静默退出，现象「双击没反应」。那一步本身属于安装流程（装完门铃把依赖钉到 GitHub tarball），却落到了手写 PowerShell 上——所以把这一步收进脚本。
- 默认行为改为钉 `https://github.com/HeliosTangDev/dsh-ops-conventions/releases/latest/download/dsh-ops-conventions.tgz`；新增 `--pin <版本|URL|file:路径>`（版本号自动展开成版本名资产 URL）、`--pin=` 等号写法、`--no-pin`（保留旧行为：裸版本号）与 `-h/--help`。
- 写盘防炸：写前备份 `package.json.bak-<时间>`；写后读回自检「无 BOM + JSON 可解析 + `dependencies` 与 `bundles` 均已生效」，失败自动回滚并以退出码 1 结束。
- 实测（临时 profile，不碰真实配置）：默认 712 B、`--pin 0.5.10` 720 B、`file:` 674 B、`--no-pin` 617 B —— 全部无 BOM、无 CRLF、2 空格缩进；连跑两次文件哈希一致（幂等）；`dump-config` 退出码 0、1276 行、含 `# == dsh-ops-conventions`；`--uninstall` 后依赖、bundles、`node_modules` 目录均清干净；`--pin` 缺值退出码 1。
- README 安装段同步：用法表格、默认钉 URL 的理由，以及「手改清单别用 PowerShell `Set-Content -Encoding utf8`」的告警。

## 0.5.10 — 2026-10-22

### 改动

- 门铃：加「提到约定（含复述旧约定）先判层再当场落位：跨类的进门铃、某类的进清单、参考的进偏好与实体；只写记忆=没写成，落位后读回」（VERSION 43→44，688 字符）。
- 修复结构门死锁：`tools/pre-execute` 先放行「结构检查器调用」本身（`structCheckIds` 命中即 `next()`）；否则待办镜像未读时，连 `python tools_check.py` 都会被结构门拒掉，永远无法放行。

## 0.5.9 — 2026-10-22

### 结构门改成通用机制（不再只认工具区）

- 教训：汤海峰提的是**通用要求**（"有结构、有整理"适用于所有区域），我却先做了一个只认工具区的专用门 —— 又造特例。规则应当一次做成通用机制。
- 现在：STRUCT_GATES 配置表，每条 = {id, pathRe（区域路径）, checkRe（检查器文件名）, checker（给的命令）}。
  - 	ools：software/(toolsuse|toolsdev) → 	ools_check.py
  - 
otes：log/article/course → 新增的 
otes_check.py（只读检查：BOM/CRLF/全角空格/内联样式/文件命名）
- 加新区域**只加一条配置**，不动运行逻辑。
- 守卫：写某区域时若本会话没跑过该区域检查器 → deny 并给出该检查器的命令；跑一次即放行（避免整理时被自己锁死）。
- 单测：19 → 20 条，含"两个区域同时命中"与"每个门都必须有可执行命令"。
## 0.5.8 — 2026-10-22

### 新增：结构门（第三道硬拦截）

- 背景：约定里写着"工具区不许平铺 / 归档要有 README / events 满 200 跑 GC / _backups 只放日期目录"，但**只有文字没有检查**，结果平铺攒到 21 个文件、两个归档目录缺 README、events 涨到 235 才被发现（2026-10-22 审计）。
- 现在：**写工具区（路径含 software/ToolsUse 或 software/ToolsDev）之前，本会话必须跑过一次** python D:\software\ToolsUse\_tools\misc\tools_check.py，否则守卫拒绝并给出该命令。
- 只对工具区的写操作生效：写笔记、写博客不受影响；跑一次（无论结果）即放行，避免"整理时被自己拦住"的死锁。
- 新函数：isToolsCheck()（识别检查器调用）、	ouchesToolArea()（识别工具区路径）；会话标记 STRUCT_CHECKED。
- 单测新增 1 条（4 正例 + 4 反例）。
## 0.5.7 — 2026-10-21

### 修复：压缩提示从未触发（路径拼错）

- 现象：会话投影缓存里明明有 compaction 事件（本机实测某会话 3 次 / 248 条事件），但插件日志里 compaction baseline / compaction hint **一条都没有**。
- 根因：projectionPath(sid) 用 `session-{sid}.json` 拼路径，而 DSH 传进来的 sid **本身已带 session- 前缀** → 拼成 session-session-*.json，找不到文件，
eadCompactionStats 永远返回 null。
- 修复：新增 
ormalizeSessionId()（剥前缀）与 projectionFileCandidates()（返回候选文件名），projectionPath 先按候选名精确查、再按裸 uuid 前缀扫目录；带/不带前缀都能命中。
- 单测：新增 1 条（带 session-/session_/裸 uuid 三种输入归一 + 候选名 + 空输入）。
## 0.5.6 — 2026-10-21

### 新增：待办校验器也算「已校验」（B 方案，硬拦而非文案）

- 之前硬拦只认两个动作：read `INDEX.md`、read 待办镜像 `tasks\OPEN.md`。而镜像本身是**快照**，会过期——实例：21:12 写"1 个提交未推"，实则在 21:30 前已推，仍被当成待办报了出来。
- 现在新增第三个可观测动作：**在 shell 里运行待办校验器**（`todo_check.ps1` / `todo.cmd`，新函数 `isTodoCheck`）。本会话**读镜像**或**跑过校验器**任一成立即放行；日志分别记 `guard todo-read` / `guard todo-check`。
- 拒绝理由与门铃文案同步改成"read 镜像 **或** 运行 `todo_check.ps1`（二选一；报待办前必须先跑校验，镜像只是快照）"。

### 为什么不是"往门铃文案加一句"

门铃有两层：注入（`reminderText`）与硬拦（`tools/pre-execute` 的 guard）。**只在文案里加句子仍然不是硬拦**——guard 没有对应判定就拦不住。要做成硬拦，必须给 guard 一个可观测动作；待办校验器正好是它。

## 0.5.4 — 2026-10-21

### 改变策略：黑名单 → 白名单（未知即拦）

- 之前是**黑名单**：只拦"已知的写工具"，所以每出现一种新写法（shell、MCP、子代理、无会话…）就漏一次，需要逐个补口——这是"守正门、放后门"。
- 现在改成**白名单**：只有**明确只读**的工具名（
ead/search/find/glob/grep/list/ls/status/get/query/inspect/fetch/health/version/...）才放行；**其余一律要求先读约定**，包括：
  - 内置写工具与 shell 写命令（同前）；
  - MCP 未知工具（如 mcp__newsrv__upload）；
  - dshm_*、schedule_*、gent_teams_* 等会改状态的工具；
  - **将来插件/宿主新增的任何工具**——不需要再改代码，默认就被纳入。
- 新增 isReadOnlyTool() / 
eedsGuard()；单测用**工具矩阵**覆盖：18 个应放行 + 17 个应拦 + 3 个 shell 命令。
## 0.5.3 — 2026-10-21

### 修复

- **无会话上下文不再放行**：子代理 / 其它 agent 上下文没有 session，原先 if (!sess) return next() 直接绕过守卫。现在改用**全局「已读」标记**兜底（任一上下文读过 INDEX.md/OPEN.md 即置位），仍按写类动作拦截；日志写 guard no-session using-global idx=…。
## 0.5.2 — 2026-10-21

### 修复（把守卫的绕过路径全部堵掉）

- **动作优先于文本**：原先只有"本轮用户消息像要动手"（shouldInject）才拦 → 用户说「继续 / 那算了」时写操作**完全不拦**。现在改为：**只要是写类调用就判定**，与用户措辞无关。
- **写类工具按名字识别**：原先只认固定名单（write/edit/multi_edit/apply_patch/notebook_edit）→ **MCP 写工具全部绕过**（mcp__openviking__write/edit/add_resource/add_skill、dshm_install/upgrade/toggle）。现在按名字模式匹配，内置与 MCP 一视同仁。
- **shell 写操作**（0.5.1 已做）：pwsh/bash 命令串含写动词/重定向即拦。
- **shell 读也算已读**：用 Get-Content/cat/	ype/Select-String 读 INDEX.md、OPEN.md 也置"已读"，减少"读了却被拦"的误判。
- **放行原因可观测**：
o-session / enforce-off / 
o-index 三种放行都会写日志（guard skip reason=...），审计能看出守卫是否真在跑。
- 单测 15/15 通过（新增：写类工具名 12 正例 + 7 反例；shell 读识别 5 例）。
## 0.5.1 — 2026-10-21

### 修复

- **硬拦截补口**：原先只拦 write/edit/multi_edit/apply_patch/notebook_edit，**shell 类工具（pwsh/ash）不在名单**，导致"用命令行写文件/跑命令"可以整条绕过守卫（2026-10-21 实测：多轮用 pwsh 写文件未被拦）。
- 新增 isShellWrite()：shell 工具的命令串里出现写类动词（Set-Content/Copy-Item/Remove-Item/
m/mv/> 重定向/git push|tag|commit/ov write|rm|skills add/
pm i|publish/
elease.mjs/schtasks/
eg add）即视为写操作，纳入同一守卫；只读命令（Get-ChildItem/git status/
ode --test）不拦。
- 单测 13/13 通过（新增 8 正例 + 6 反例）。
# Changelog

## 0.5.5 — 2026-10-21

### 修复（守卫 fail-open，v0.5.4 的 Release CI 也卡在这里）

- 无 session 上下文时 `sess.id` 与 `sess[READ_TODO]` 会抛 TypeError，被 catch 吞掉后走 `next()` 放行——0.5.3 声称「无 session 不再放行」实际没生效。改为 `sess?.id` / `sess?.[READ_TODO]`。
- 同步过时单测：0.5.2 起「写类调用即判定、与措辞无关」，测试里「闲聊不拦」与「无 session 放行」两条断言改为 deny。
- 本地验证：rule 16/16、guard 3/3、compaction OK。

## 0.5.0 — 2026-10-20

### 新增

- **待办镜像硬拦**：约定目录上一级的 `tasks\OPEN.md`（如 `D:\software\ToolsDev\tasks\OPEN.md`）存在时，写类工具除了要求 `read INDEX.md`，还要求 `read` 该镜像（`isTodoRead`；日志 `guard deny … needTodo=true` / `guard todo-read`）。
  理由：门铃原来只硬拦「read INDEX」，而「开场先扫 tasks 与 sessions」只是注入文案、无任何检测 —— 2026-10-20 就漏在这里（换会话后只写当前任务待办）。
- 门铃文案与硬拦截的拒绝理由都会指明镜像路径；镜像不存在时自动退化为只拦 INDEX，避免在没放该文件的机器上误拦。

## 0.4.2 — 2026-10-20

### 修复

- 去掉 `rule.mjs` 开头的 UTF-8 BOM：v0.4.1 的 Release CI 在「Reject BOM in release files」步骤失败（`run 39415392296`），因此 0.4.1 只有 tag、没有 Release。全仓库复查后仅此一处 BOM，其余文件干净。

## 0.4.1 — 2026-10-20

> 0.4.0 的提交已进 main 但从未打 tag / 出 Release（`--push-only` 只推了 main），两批改动合并到本版一次发布。

### 新增

- **会话压缩提示**（机械触发，不靠模型自己感觉"会话长了"）：读 DSH 会话投影缓存 `~/.dsh/storages/session_projcache/sessions/session-<id>.json` 的 `contextTimeline.val.events`，数 `kind === "compaction"` 的条目；次数增加时注入一句话，提示「若主线已收尾可考虑换会话」。只读数据、按 `mtime+size` 缓存；从未压缩过则一个字不注入。新增 `compactionStats` / `compactionHintText` 与 `test/compaction.test.mjs`（真实会话样本：2 次压缩）。

### 改动

- 门铃常驻约定把「收尾或进入等待时提一句关会话」改为「换不换会话由本人决定，只有收到『会话压缩提示』时按提示判一次」。
- 首次看到某个会话时只记基线、不提示：旧会话里「以前压缩过」的次数不会被当成刚发生；之后 count 增加才注入。
- 门铃交互规则加入「结尾分两段：待办（要你做/在等）在前、自检（只写已发生的验证）在后，不混写」。

## 0.3.2 — 2026-10-20

### 改动

- 门铃扩充：开场扫描 `tasks`/`sessions` 与工作区 `_tasks` 残留；失败报原文不吞；删除/移动/覆盖前确认路径、先复制再删旧；不问「要不要」；结论带证据、查不到不瞎猜；时间当场取；工作区外写先申请一次放宽权限；交互三件（结论+入口一次列全、直白中文、拍板才给 A/B/C）；harness 操作控制（不手改运行时状态、改配置先备份、凭证只从 `_secrets` 读、不擅自升级/重启）；一会话一主线。

## 0.3.1 — 2026-10-20

### 改动

- 门铃文案加入 6 行跨类常驻约定（不说「待会儿做」、先给结论与入口、备份/回滚、收益＜成本就停、只改工具区、关会话提醒）与收尾三件（自检/记忆归并/`_tasks` 清空），避免依赖会被 OpenViking 抽取模板整份重写、主动删掉「常驻约定」段的 `profile.md`。

## 0.3.0（未发布）

### 新增

- **注入时机调整**：不再等操作轮；`VERSION` 变化后的**下一轮**就注入（闲聊轮也算），同一会话同版本仍只注入一次；新会话首轮也会注入一次。
- **硬拦截（enforce）**：操作类轮次里，本会话还没 `read` 过 `INDEX.md` 时，`tools/pre-execute` 直接拒绝 `write` / `edit` / `apply_patch` 等写类工具，拒绝理由带索引绝对路径；`read` 到 `INDEX.md` 后本会话放行。fail-open：钩子自身异常时放行并记日志；`skillsDir` 里没有 `INDEX.md` 时不拦。
- 配置项：`enforce`（默认 `true`）、`blockedTools`（默认 write/edit/multi_edit/apply_patch/notebook_edit，可自行加 `bash`/`pwsh` 连 shell 一起拦）。
- 日志：每次拒绝记 `guard deny`，每次标记已读记 `guard index-read`，加载时记 `guard loaded enforce=...  blocked=...`。
- 观察：用 `tools/result` 判定「成功的 INDEX 读取」才记已读，读失败不误放行。

## 0.2.2 — 2026-10-19

### 修复

- 发布包 package.json 曾被写到带 UTF-8 BOM，DSH 解析报 Unexpected token，安装被回滚且 node_modules 未重装，连带丢失 dsh-context。0.2.2 的 tgz 已确认无 BOM。
- release.mjs 增加发版前 BOM 拦截：package.json / cordis.patch.yml / index.mjs / rule.mjs / install.mjs 任一文件带 BOM 即中止发版（本地手工 pack 不会走 CI 的检查，所以源头也拦一道）。

## 0.2.1 — 2026-10-18

### 修复

- peerDependencies 里 @deepseek-ai/dsh-llm 的范围改为带**显式预发布分支**（>=0.1.0-rc.6 <0.2.0-0 || >=0.2.0-rc.1 <0.2.1-0 || >=0.2.1-rc.1 <0.2.2-0 || >=0.2.2-rc.1 <0.3.0-0）。原声明看似很宽，但按 node-semver 规则**匹配不到 0.2.1-rc.2 这类预发布宿主**，会让用户遇到 ERESOLVE。已用 semver 机器验证：0.1.0-rc.6 / 0.2.0-rc.2 / 0.2.1-rc.2 通过，0.3.x 被排除。
### 修复（CI）
- CI 的测试步骤原先用 `node --test test/`（传目录）在 GitHub 的 Node 22/24 环境下失败（未取到日志原文，仅知该步失败）；改为直接执行测试文件，
pm test 也改为官方自动发现的 `node --test`。

## 0.2.0 — 2026-10-18

面向第三方使用的第一版。

### 新增

- **包内自带 `skills/`**：6 类示例清单（脚本、笔记、文件、自检、长任务、DSH），装上零配置即可用。
- **跨平台安装脚本 `install.mjs`**：零依赖，自动登记 `dependencies` 与 `dsh.profile.bundles`，支持 `--uninstall`；兼容带 BOM 的 `package.json`。
- **路径自适应**：配置 → 环境变量 → 包内 `skills/` → OpenViking 实际存储 → `~/.dsh/ops-conventions/skills`，逐个检查目录里是否真有 `INDEX.md`。
- **注入日志**：记录选中的约定目录、`INDEX.md` 是否存在、注入的版本与会话，便于核对是否生效。
- **文档**：README 重写（两种安装方式、配置、目录结构、FAQ），说明「市场搜不到」「bundle 声明」「skill unknown」等常见疑问。

### 变更

- 注入措辞改为强制性表述（"跳过=未完成"），并补充"`skill` 工具报 unknown 时直接读文件"的兜底说明。
- 注入文本约 70 token；同一会话同一版本只注入一次。

### 修复

- 发行文件统一去掉 BOM（BOM 会破坏 `#!` 与 YAML frontmatter）。

## 0.1.0 — 2026-10-18

- 首个可用版本：按关键词判断"像不像要动手"，命中则注入极短提醒；同一会话同一版本只注入一次，版本变化自动再注入。





### 未发版（待下次升 0.9.9，2026-11-19）
- 窄工具 ops_run 输出解码加 GBK 回退：子进程（PowerShell 5.1 / Python 在 cp936 下）输出已不是 UTF-8 时，先按 UTF-8 解，出现替换字符再按 GBK 解，避免「健康检查」变乱码导致检查正则误判。defaultSpawn 改为返回 Buffer（encoding: "buffer"），解码集中在 decodeOutput。
- 测试先行：	est/narrow.test.mjs 新增 2 条（GBK 输出解码、UTF-8 不回归），14/14 通过。
