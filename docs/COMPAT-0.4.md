# 适配清单：面向 DSH 0.4.0-rc.1（2026-12-27）

> 目标版本 0.4.0-rc.1（`dsh_upgrade_check.js` 本轮取到的上游最新，发布日期 2026-12-26）为**上游已发布、本机未安装**；本机现场仍是 0.3.0-rc.5（`asar_read.readAsarVersion('D:/software/DSH/resources/app.asar')` 本轮实取）。上一版清单见 `docs/COMPAT-0.3.md`（历史快照）。

## 1. 结论摘要

- 门铃 0.15.3 的 `peerDependencies` 上界是 `<0.4.0-0`，0.4.0-rc.1 被声明层排除 → 不能直接用于 0.4 宿主。
- 源码层 `dsh_source_check.js --target 0.4.0-rc.1` 对 `dsh-ops-conventions@0.15.3` 判 **OK**（`symbols=1 slots=1`）→ 无 source-level break，运行代码不改。
- 本轮改动：两条 peer 区间追加 `|| >=0.4.0-rc.1 <0.5.0-0`；测试同步；版本 0.16.0。
- **未在 0.4.0-rc.1 宿主上实测加载**（本机没装 0.4）：结论只到静态/声明层。

## 2. 源码层核对（2026-12-27）

```
node D:\software\ToolsDev\dsh_upgrade\dsh_source_check.js --target 0.4.0-rc.1
ref=0.3.0-rc.5  target=0.4.0-rc.1
packages compared: 27   changed: 25   host-independent: 1   skipped: 1
   OK  dsh-ops-conventions@0.15.3  symbols=1 slots=1 (unmatched strings 47)
```

- 27 个包对照后，本插件用到的符号与槽位都在 → 判定 OK。
- 顺带观察（不属本插件）：同次检查里 `dsh-thinking-levels@4.17.26` 仍 FAIL —— `slot remote.session not found in 0.4.0-rc.1`，未处理。
- 声明层（`dsh_upgrade_check.js`）只作附注：门铃不在该报告的 9 个已装插件清单里（它是 profile 里的 link 依赖）；判定以源码层为准。

## 3. 本轮改动

| 文件 | 改动 |
|---|---|
| `package.json` | `@deepseek-ai/dsh-tools` 与 `@deepseek-ai/dsh-llm` 两条 peer 区间各追加 `|| >=0.4.0-rc.1 <0.5.0-0`；保留 0.1/0.2/0.3 全部分支 |
| `test/host-contract.test.mjs` | COMPAT 文档改读本文件；目标 0.4.0-rc.1；新增 0.3 兼容保留与 0.4 接受/0.5 拒绝用例 |
| `test/peer-range.test.mjs` | RANGE 常量同步；0.4.0-rc.1 / 0.4.0 接受、0.5 拒绝、0.4.1-rc.1 仍按 npm 规则拒绝 |

红门（先红后绿）：

```
node --test --test-isolation=none test/host-contract.test.mjs --target=0.4.0-rc.1
改前：fail 1 —— peer 区间不接受目标版本 0.4.0-rc.1
改后：fail 0
```

预发布语义不变：`>=0.4.0-rc.1 <0.5.0-0` 只放行 `0.4.0-*` 预发布与 0.4.x 正式版；`0.4.1-rc.1` 这类更高 patch 的预发布仍被 npm 规则挡掉。

## 4. 仍未实测（升级到 0.4 后要看的）

- 0.4.0-rc.1 宿主上实际加载：`~\.dsh\ops-conventions\ops-conventions.log` 里 `status tool registered` / `narrow tool registered` / `write tool registered` 三行齐、`plugin loaded` / `inject vN` 正常。
- 升级宿主由本人决定与执行；本清单只证明门铃本插件的声明与源码层兼容。

## 5. 回滚

- 本轮改动在 git 提交里，改前 HEAD 为 `4e7695ee`。
- 回滚：`git -C D:\software\ToolsDev\dsh-ops-conventions reset --hard 4e7695ee` 并删 tag `v0.16.0`，再 `node update-all.mjs`。
