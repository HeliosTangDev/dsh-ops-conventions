// checker-carrier.test.mjs — 「跑结构检查器」这类调用的放行判定（2026-12-10 死锁修复）
// 背景：结构门要求先跑检查器才放行写工具区；裸写禁区又把 writeWhitelist 里的
// tools_check.py 当成禁区路径，于是 shell 里跑检查器（命令带 2>&1 就算“写”）被拒 → 死锁。
// 口径：只放行「含检查器、且不含任何写动词/文件重定向/命令串联」的 shell 调用。
import assert from "node:assert";
import test from "node:test";

import { buildStructGates, isStructCheckerCarrier } from "../rule.mjs";

const gates = buildStructGates({
  structGates: [
    {
      id: "tools",
      pathRe: "software[\\\\/](toolsuse|toolsdev)",
      checkRe: "tools_check\\.py",
      checker: "python D:\\software\\ToolsUse\\_tools\\misc\\tools_check.py",
      writeOnly: true,
    },
  ],
});

test("carrier：前置赋值/echo + 检查器 + 管道显示 → 放行", () => {
  const args = {
    command: '"sampled=" + (Get-Date -Format "HH:mm:ss"); python .\\tools_check.py 2>&1 | Select-Object -Last 12',
    workdir: "D:\\software\\ToolsUse\\_tools\\misc",
  };
  assert.equal(isStructCheckerCarrier("pwsh", args, gates), true);
});

test("carrier：全路径检查器 + 2>&1 管道 → 放行", () => {
  const args = { command: 'python "D:\\software\\ToolsUse\\_tools\\misc\\tools_check.py" 2>&1 | Select-Object -Last 15' };
  assert.equal(isStructCheckerCarrier("pwsh", args, gates), true);
});

test("carrier：检查器前先删文件 → 拒绝", () => {
  const args = { command: "Remove-Item C:\\tmp\\x; python .\\tools_check.py" };
  assert.equal(isStructCheckerCarrier("pwsh", args, gates), false);
});

test("carrier：检查器写入文件 → 拒绝", () => {
  const args = { command: "python .\\tools_check.py > out.txt" };
  assert.equal(isStructCheckerCarrier("pwsh", args, gates), false);
});

test("carrier：命令串联 && → 拒绝", () => {
  const args = { command: "python .\\tools_check.py && echo ok" };
  assert.equal(isStructCheckerCarrier("pwsh", args, gates), false);
});

test("carrier：不含检查器 → 拒绝", () => {
  const args = { command: "python .\\other.py" };
  assert.equal(isStructCheckerCarrier("pwsh", args, gates), false);
});

test("carrier：非 shell 工具 → 拒绝", () => {
  const args = { path: "D:\\software\\ToolsUse\\_tools\\misc\\tools_check.py" };
  assert.equal(isStructCheckerCarrier("read", args, gates), false);
});
