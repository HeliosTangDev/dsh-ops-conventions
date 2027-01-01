# dsh-ops-conventions（操作约定门铃）

在 AI **动手前**把「你的操作约定清单」确定性地注入一次，并可选地硬拦截写操作，解决「约定记了，但干活时不提就不用」的问题。

> 插件本身**不含任何个人约定**：它只做「提醒 + 拦截 + 配置」。规则内容全部来自你自己的 `INDEX.md`（以及可选的补充文件）。

## 它做什么

- **注入门铃**：每个会话、每个约定版本注入一次，内容 = `read <你的 INDEX.md> 并执行清单` + 可选补充文本；约 1 行，不改 `VERSION` 不会重复刷屏。
- **版本变化再提醒**：改约定目录里的 `VERSION` 文件后，下一轮（任何轮次）会重新注入。
- **可选硬拦截**：本会话还没 `read` 过 `INDEX.md` 时，拒绝写类工具（`write`/`edit`/…，可加 `pwsh`/`bash`/`cmd` 等）；读过后本会话放行。
- **可选待办门**：配置 `todoFile` 后，还要求先跑一次 `todoCheckCmd` 校验器（防止报过时待办）。
- **可选维护报告摘要**：配置 `maintReport` 后，报告里有 Issues 就注入一条摘要。
- **可选结构门**：配置 `structGates` 后，写某个区域前必须先跑该区域的结构检查器。
- **可选预规划门**：配置 `planGate` 后，本会话改满 4 个文件/3 个目录或写入命中 `planGatePaths` 时，要求工作区 `_tasks\PLAN.md` 有七段；`ops_write` 与 shell 写计入累计。
- **注入日志**：每次注入/拦截都写日志，生效与否可核对。

## 安装

### 方式一：安装脚本（推荐）

```bash
git clone https://github.com/HeliosTangDev/dsh-ops-conventions.git
cd dsh-ops-conventions
node install.mjs                                  # 默认装到 ~/.dsh/profiles/desktop
node install.mjs /path/to/profile                 # 指定 profile
node install.mjs /path/to/profile --uninstall     # 卸载
```

### 方式二：自己加依赖

在 profile 的 `package.json` 里加：

```json
"dsh-ops-conventions": "https://github.com/HeliosTangDev/dsh-ops-conventions/releases/latest/download/dsh-ops-conventions.tgz"
```

然后在该 profile 目录执行 `pnpm install`，重启 DSH。

### 方式三：市场

在 dsh-m 市场里搜索 `dsh-ops-conventions` 安装。

### 本机开发（改代码不靠发版）

如果你就在仓库里改这个插件，并且希望重装/更新后改动还在，可以用开发模式：

```bash
node install.mjs /path/to/profile --link
```

- 依赖写成 `link:<仓库路径>`，`node_modules` 是指向仓库的 Junction；改完代码后关开插件一次即可。
- 之后再跑 `install.mjs` / `update-all.mjs` 会保留已有 `link:` 依赖，不会改回本地 tgz。
- 宿主包（如 `@deepseek-ai/dsh-llm`、`@deepseek-ai/dsh-tools`）必须写在 `package.json` 的 `peerDependencies`；`link:` 模式下宿主只按这个声明提供宿主模块，漏写会让对应工具注册被跳过。
- **对外发布/分发仍然使用不可变 tgz**（`file:`/Release）；`link:` 只用于本机开发。它把安装位置绑在源码目录上，所以仓库搬家时要用新路径重跑 `--link`（脚本会报“link 目标不存在”）。

## 配置

所有字段都可选。bundle 会插入 7 个组件行，profile 用相同 `id` 覆盖某一行；推荐把下面这些键放进 `configFile` 指向的 JSON，再给每个组件行只写 `configFile`（完整 7 行示例见「组件开关」）。下面用一个示意行列出字段全集：

```yaml
- id: dsh-ops-conventions-bell        # 示意：覆盖 bell 行；7 行 id 见下文
  name: "dsh-ops-conventions/bell"
  config:
    enabled: true                            # 总开关：false = 保持加载但零行为（不做注入/拦截/扫描），改后重启
    skillsDir: "D:\\my-conventions"          # 你的约定目录（里面放 INDEX.md + VERSION）
    # bellExtra: "额外的提醒文本"              # 直接追加一行文本
    # bellExtraFile: "D:\\my-conventions\\BELL.txt"  # 或指向文件（每次注入现读，改文件不用重启）
    # enforce: false                          # 只提醒、不拦截
    # blockedTools: ["write","edit","multi_edit","apply_patch","notebook_edit","pwsh","bash"]
    # planGate: true                          # 写满阈值或命中 planGatePaths 时，要求七段 _tasks\PLAN.md
    # planGateAfterFiles: 4
    # planGateAfterDirs: 3
    # planGatePaths: ["src/.*\\.js"]          # 路径正则（正斜杠归一）；命中即要求 PLAN
    # todoFile: "D:\\my-work\\tasks\\OPEN.md"
    # todoCheckCmd: "powershell -NoProfile -ExecutionPolicy Bypass -File D:\\tools\\todo_check.ps1"
    # maintReport: "D:\\my-work\\tasks\\MAINT-LATEST.md"
    # structGates:
    #   - id: docs
    #     pathRe: "docs[/\\\\]"               # 命中这些路径时……
    #     checkRe: "docs_check\\.py"          # 这条命令就是该门检查器
    #     checker: "python D:\\tools\\docs_check.py"
    # 可选：现场状态行（宿主版本 / 维护报告 / 待办条数），默认关闭
    # status: true
    # statusTodoJson: "D:\\my-work\\todo.json"       # 读条目数用
    # hostVersionFile: "D:\\tools\\host_version.txt" # 宿主版本缓存（由你自己的脚本写）
    # asarCandidates: ["C:/apps/DSH/resources/app.asar"]
    # 只读状态工具 ops_status 随 ops-run 组件行启用，不再单独配开关
    # memoryDir: "D:\\my-memory\\memories"           # 统计记忆库 .md 数量与最近更新时间
    # todoLastFile: "D:\\my-work\\todo_last.txt"     # 上次校验器输出（可选）
    # 可选：版本引用核对（上一条回复写了非现场版本时警告），默认关闭
    # versionWarning: true
    # versionWarnFile: "D:\\my-work\\VERSION-WARN.md"
    # installedProfileDirs: ["C:/Users/me/.dsh/profiles/desktop"]
    # 可选：回复合规扫描（在下一轮检查上一条回复，命中注入警告并落文件），默认关闭
    # replyWarnFile: "D:\\my-work\\VERSION-WARN.md"
    # replyChecks:
    #   - id: no-next-time
    #     pattern: "下次注意"
    #     message: "不许用「下次注意」结案"
    #   - id: status-needs-time        # pattern 命中后，require 不命中才算违规
    #     pattern: "bell=v\\d+"
    #     require: "@\\d{1,2}:\\d{2}"
    #     message: "报状态要带命令、采样时间与数据年龄"
    # replyCheckBlock: true           # 违规后本轮拒绝写类工具（连续两轮自动解除）
    # 窄工具 ops_run（只跑白名单里的脚本）随 ops-run 组件行启用；这里只需配白名单
    # narrowConfigFile: "D:\\my-work\\tools-run.json"  # 白名单文件，改它不用重启
    # narrowRoot: "D:\\my-work\\tools"                 # 白名单文件没写 rootDir 时的兜底根目录
    # writeWhitelist: ["D:\\my-work\\allowed"]        # ops-write 组件行的受控写白名单
  disabled: false
```

### 功能分区（2026-11-22；2027-01-01 收口）

`features` 仍按“只能减不能加”管理 12 个由配置驱动的子系统，分两组，可用组开关一次关掉一整组：

| 分区 | 成员 | 说明 |
|---|---|---|
| `conventions` | `bell` `indexGate` `todoGate` `structGate` `replyCheck` `planGate` `rawWriteGate` `bareCommandGate` | 约定注入与门禁，跟你的规则一起变 |
| `observability` | `statusLine` `maintHint` `signals` `versionWarn` | 状态行 / 维护摘要 / 信号 / 版本核对 |

```json
{
  "features": {
    "planGate": false
  }
}
```

上面表示单独关掉 `planGate`。组名与单项开关同级、都写在 `features` 里，不嵌套。

执行工具不再进 `features`：`ops_run`/`ops_status` 归 `ops-run` 组件行，`ops_write` 归 `ops-write` 组件行，**只用插件页的组件行开关**。旧的 `narrowTool`、`writeTool`、`statusTool` 以及 `features.opsRun`/`opsWrite`/`statusTool`/`execTools` 都不再控制它们；旧配置里留着这些键不影响。

### 组件开关（2026-12-30；2027-01-01 执行工具拆成两行）

包的 `cordis.patch.yml` 现在插入 7 行组件，而不是旧的单行整包：每行是同一个包的子路径导出，
在 DSH 插件页各有一条独立记录和「运行中」开关（关掉某行 = 该组件的钩子/工具完全不注册）。
另外还有 1 行只承载浏览器端设置页的包根行 `dsh-ops-conventions-ui`（name 为包名 `dsh-ops-conventions`，`config.enabled: false` 让 Host `apply` 直接返回，不会重复注册各组件）。

| 组件 id | 行 name（包子路径） | 负责 | 关键配置 |
|---|---|---|---|
| `dsh-ops-conventions-bell` | `dsh-ops-conventions/bell` | 门铃注入 + 模型交互策略注入 | `features.bell`、`bellExtra`、`bellExtraFile`、`skillsDir` |
| `dsh-ops-conventions-write-gates` | `dsh-ops-conventions/write-gates` | 写入门禁链：INDEX 已读、待办校验器、结构门、预规划门、裸写禁区、裸调用拦截、`replyCheckBlock`、`todoReplyGate`；以及 `tools/result` 的已读/写入计数 | `enforce`、`blockedTools`、`todoFile`、`structGates`、`planGate`、`denyRawWritePaths`、`denyBareCommands`、`replyCheckBlock`、`todoReplyGate` |
| `dsh-ops-conventions-reply-gates` | `dsh-ops-conventions/reply-gates` | 下一轮扫描上一条回复：`replyChecks`、`replyTimeCheck`；记录违规供写入门禁使用 | `replyChecks`、`replyTimeCheck`、`replyWarnFile` |
| `dsh-ops-conventions-ops-run` | `dsh-ops-conventions/ops-run` | 注册 `ops_run`、`ops_status`，以及 `ops_run` 的调用方工作区/会话授权；行开启且配置 `narrowConfigFile` 时才有 `ops_run` | `narrowConfigFile`、`narrowRoot` |
| `dsh-ops-conventions-ops-write` | `dsh-ops-conventions/ops-write` | 注册 `ops_write`；行开启且 `writeWhitelist` 非空时生效 | `writeWhitelist` |
| `dsh-ops-conventions-observability` | `dsh-ops-conventions/observability` | 现场状态行、维护摘要、事件信号、压缩提示/阈值预警、版本引用核对、习惯收件箱采集与常驻检查刷新 | `status`、`maintReport`、`signalsFile`、`versionWarning`、`compactWarnPct` |
| `dsh-ops-conventions-model-chain` | `dsh-ops-conventions/model-chain` | 自动换模型：新会话选链首，额度/限流类失败后按 `modelChain` 单向前进到下一项 | `modelChain`、`modelChainCodes` |
| `dsh-ops-conventions-ui` | `dsh-ops-conventions` | 只承载浏览器端设置页（`client.js`）；Host 侧用 `enabled: false` 关掉，**开着才有 model-chain 的设置页** | （保持 bundle 自带的 `enabled: false`） |

**共享核心**：配置解析/合并、规则函数、`gate-marks` 落盘、会话级标记（`Symbol.for`）、日志/信号写入都在
`index.mjs` 里；7 个入口只是各自调用 `applyComponent(ctx, config, "组件名")`，同进程内按 `logFile` 共享同一份运行时状态
（已注入版本、上一条回复缓存、已读标记、执行计数等）。旧的根入口 `index.mjs`（`apply = 一次全装`）保留给
手工直接挂根入口的场景和既有测试，但 **bundle patch 不再插入旧的单行 id `dsh-ops-conventions`**（否则会重复注册）；
新增的 `dsh-ops-conventions-ui` 只是带 `enabled: false` 的根行，Host 侧不会注册任何组件。

**配置按行给**：每个组件只读自己那一行的 `config`（先读 `configFile` 指向的 JSON 作底，再用该行 YAML 显式键覆盖，浅合并）。
profile 里用 bundle 行的 **相同 id** 覆盖该行；`config` 是**整块替换**，不是深合并。所以从旧版单行升级时，
必须把原来那一行的配置交给每一行，二选一：
例外：`model-chain` 行的 `modelChain` / `modelChainCodes` 是 `.volatile()` 配置字段，由该行的设置页读写（保存在该行 config 里），
不要放进 `configFile` 指向的外置 JSON；其余 6 行不读这两个键。

1. **推荐（不重复配置）**：把原先写在 profile 里 `id: dsh-ops-conventions` 行内的覆盖键（`writeWhitelist`、`blockedTools`、
   `structGates`、`replyChecks`、`planGate`、`features` 等）挪进 `configFile` 指向的 JSON，然后 profile 里只写 7 行
   精简配置：

   ```yaml
   - id: dsh-ops-conventions-bell
     name: "dsh-ops-conventions/bell"
     config:
       configFile: "D:\\my-work\\ops-conventions.json"
   - id: dsh-ops-conventions-write-gates
     name: "dsh-ops-conventions/write-gates"
     config:
       configFile: "D:\\my-work\\ops-conventions.json"
   - id: dsh-ops-conventions-reply-gates
     name: "dsh-ops-conventions/reply-gates"
     config:
       configFile: "D:\\my-work\\ops-conventions.json"
   - id: dsh-ops-conventions-ops-run
     name: "dsh-ops-conventions/ops-run"
     config:
       configFile: "D:\\my-work\\ops-conventions.json"
   - id: dsh-ops-conventions-ops-write
     name: "dsh-ops-conventions/ops-write"
     config:
       configFile: "D:\\my-work\\ops-conventions.json"
   - id: dsh-ops-conventions-observability
     name: "dsh-ops-conventions/observability"
     config:
       configFile: "D:\\my-work\\ops-conventions.json"
   - id: dsh-ops-conventions-model-chain
     name: "dsh-ops-conventions/model-chain"
     config:
       configFile: "D:\\my-work\\ops-conventions.json"
   ```

2. **最少改动**：把旧行的配置整块复制成 7 个 id 对应的行（每行 `config` 与原行相同）。改完删掉旧的
   `- id: dsh-ops-conventions` 行：新 patch 里没有这个 id，旧行既不会生效，也容易误以为还在配置。

7 行的 `config` 应保持一致（同一份配置；`model-chain` 的 volatile 字段由它自己的设置页维护）；执行工具只用对应组件行开关，其余功能用行开关或 `features`；不要只改其中一行的 `config`，
否则各组件对同一开关的理解会不一致。

**组件间依赖按运行时挂载判定**：`write-gates` 的裸写禁区只跟 `ops-write`（需要 `writeWhitelist`）、裸调用拦截只跟 `ops-run`（需要 `narrowConfigFile`），
`replyCheckBlock` 依赖 `reply-gates` 产出违规记录；伙伴组件没挂载时这些门自动闲置（不会把人锁死），
伙伴挂载后自动生效，卸载后再次闲置。`ops_run` 的调用方授权跟着 `ops-run` 走，关掉 `write-gates` 不会削弱它。
三个执行工具只认对应组件行：旧 `narrowTool`/`writeTool`/`statusTool` 与 `features` 里的旧执行工具键都不再是第二套开关。`features` 其余组开关与单项开关语义不变；`features.bell=false` 现在只关门铃本身，不再连带跳过同一轮的状态/维护/回复检查。

### 自动换模型：模型优先级链（`model-chain`，2027-01-01）

组件 `model-chain` 解决「一个模型额度用完（或被限流）后还要手动切模型」：在插件页设置一条有序的模型链，插件负责按链换。

- **配置 `modelChain`**：有序数组，每项 `{ "provider": "...", "model": "...", "reasoningEffort": "high" }`；`reasoningEffort` 可省略（省略 = Auto / 适配器默认）。当前选择按 provider + model + 档位匹配：设置页的 Auto 写成省略档位，而宿主当前选择可能记成 `reasoningEffort: "auto"`，匹配时两者视为同一 Auto；显式基础档位仍严格相等。
- **设置页**：在 DSH 插件页打开 `dsh-ops-conventions`，进入 `model-chain` 那一行点「配置」。下拉列表来自与输入框模型菜单同源的 `ctx.modelDirectories`（已有 provider 分组、模型和推理档位）；可加入链尾、上移/下移、删除、逐项选档位，再保存或放弃修改。`modelChain` / `modelChainCodes` 是 `.volatile()` 字段：保存后插件在事件发生时现读 `.get()`，**无需重启插件即生效**；首次安装/升级后仍需重载一次让新的客户端页加载。设置页由 `dsh-ops-conventions-ui` 行承载，别关它。
- **新会话**：宿主 `agent/created` 的 `source: "startup"` 且不是子代理会话时，选链第一项；恢复会话保留已有选择，子代理不动。在新会话里手动选模型会覆盖它。宿主默认模型（`agent-default-model`）只在本组件关闭/链为空时决定新会话用哪个。
- **失败触发**：默认只认 `QUOTA`、`ACCOUNT_QUOTA`、`RATE_LIMIT`（可用 `modelChainCodes` 覆盖，例如加 `SERVER`、`NO_ADAPTER`）。`AUTH`、`CONTEXT_WINDOW_EXCEEDED` 等默认不触发。
- **生效时机**：`agent.model.select()` 只对下一个尚未准备的步骤生效，**当前失败请求不会重发**；本轮仍报告失败，下一条消息才用新模型。这是当前 DSH 钩子的限制，不是自动重试。
- **单向前进**：从当前完整选择在链中的位置取下一项；已是最后一项或当前不在链中时不换（日志 `model-chain: no next (...)`）。不回头、不轮询。
- **与 `dsh-llm-retry` 的配合**：本组件先 `await next()`，下游决定重试时原样返回；`RATE_LIMIT` 这类可重试错误先由重试插件按策略重试，重试耗尽/不重试后本组件才切下一项；`QUOTA` / `ACCOUNT_QUOTA` 默认不重试，直接切。
- **配置示例**（`modelChain` 存在 `model-chain` 行的 config 里；下面只是该行 config 的字段示意，通常由设置页写）：

  ```json
  {
    "modelChain": [
      { "provider": "provider-a", "model": "model-a", "reasoningEffort": "high" },
      { "provider": "provider-b", "model": "model-b" },
      { "provider": "provider-c", "model": "model-c", "reasoningEffort": "low" }
    ],
    "modelChainCodes": ["QUOTA", "ACCOUNT_QUOTA", "RATE_LIMIT"]
  }
  ```

- 链条目缺 provider/model 会被丢弃；整个链为空时组件不换模型（监听器照常注册，等设置页填入后立即按新链生效）。`modelChainCodes` 默认不在设置页里显示；要改触发码，编辑该行 YAML 后关开组件或重启宿主。手动改 profile 的 YAML 也需要重载才生效。

### 窄工具（`ops_run`，归 `ops-run` 组件行）

只解决一件事：让 agent 在**不放开任意执行**的前提下，跑你指定的那几个脚本。`ops-run` 组件行开启且配置 `narrowConfigFile` 时注册；`ops_status` 同属这一行。

- 调用方只能给 `id` 和参数；**路径、cwd、解释器全部来自白名单文件**，不接受任意 path/args/cwd。
- 参数必须逐项命中该条目的 `allowedArgs`（字面量白名单，不做通配）；未知 id / 未授权参数直接拒。
- **授权按工作区/会话**：每条必须写 `workspaces`（`["*"]` 才是全局，不写=拒绝）；可选 `sessions` 再收窄到具体会话 id。判定在 `tools/pre-execute` 里做，用的是调用方会话的 `cwd`。
- 执行永远 `shell: false`，`cwd` 固定为 `rootDir`，有 `timeoutMs` 与 `maxOutputBytes`，超时/截断如实上报。
- 每次调用写一行审计到插件日志（`narrow run id=… exit=… timeout=… duration=…`）。

白名单文件格式（仓库里 `tools-run.example.json` 可照抄）：

```json
{
  "rootDir": "D:\\my-work\\tools",
  "scripts": [
    {
      "id": "todo-check",
      "path": "D:\\my-work\\tools\\todo_check.ps1",
      "launcher": ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File"],
      "allowedArgs": ["-Json"],
      "workspaces": ["D:\\my-work\\tools", "D:\\my-notes"],
      "sessions": ["session-xxxxxxxx"],
      "timeoutMs": 60000,
      "maxOutputBytes": 20000
    }
  ]
}
```

约束：`path` 必须是绝对路径、不得含 `..`、必须落在 `rootDir` 之内；`workspaces` 里每一项必须是 `"*"` 或绝对路径，调用方工作区等于它或在其子目录下才放行；`sessions` 不写表示不限会话。**不要**把解释器、路径或 `cwd` 做成可传参——那样等于通用执行器，一个提示注入就能当后门。


### 最小约定目录

```
D:\my-conventions\
  INDEX.md     # 你的清单入口（写清“做什么事读哪份清单”）
  VERSION      # 一个数字；改它 = 让门铃重新注入
```

`INDEX.md` 示例：

```md
# 操作约定索引

| 要做的事 | 读这份 |
|---|---|
| 写/改脚本 | ops-scripts/SKILL.md |
| 改完验证 | ops-check/SKILL.md |
```

## 不配置会怎样

- 使用插件包自带的 `skills/` **示例清单**（会提示你去换成自己的目录）；
- 只拦截 `write/edit/multi_edit/apply_patch/notebook_edit`；
- 其余可选功能（待办门/维护摘要/结构门）全部关闭。

## 验证生效

```powershell
Get-Content "$env:USERPROFILE\.dsh\ops-conventions\ops-conventions.log" -Tail 5
```

应看到 `plugin loaded  skillsDir=...`、`inject vN chars=...`；被拦截时应看到 `guard deny ...`。

## 卸载

```bash
node install.mjs --uninstall
```

或从 profile `package.json` 删除依赖、`node_modules/dsh-ops-conventions`，并删掉 `cordis.patch.yml` 里对应条目，然后重启。

## 边界

- 这是「提醒执行器」，不是安全边界：它可以挡住误操作，但不能保证模型一定执行清单。
- 注入/拦截都在本机，不联网、不收集数据。
- 适配 DSH 0.2.x（Node 22 / 24），MIT 许可。

## 测试

```bash
node test/rule.test.mjs   # 逐文件跑；会话沙箱里 node --test 整档会因 spawn EPERM 失败，逐文件等效
```
