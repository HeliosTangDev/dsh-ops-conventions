// 宿主契约：把「peer 声明跟目标版本对不对得上」和「0.3 起破坏性 API 有没有被用上」变成机器判定。
//
// 红门（适配验收用）：
//   node test/host-contract.test.mjs --target=0.4.0-rc.1
// 适配做完（peer 放宽）之前这条**应该红**；日常/CI 不带 --target 也不设 DSH_COMPAT_TARGET 时跳过，避免常红。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { satisfies } from "../peer-range.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const indexSrc = readFileSync(join(root, "index.mjs"), "utf8");
const entrySrc = ["bell.mjs", "write-gates.mjs", "reply-gates.mjs", "ops-run.mjs", "ops-write.mjs", "observability.mjs", "model-chain.mjs"]
  .map((f) => readFileSync(join(root, f), "utf8"))
  .join("\n");
const compatDoc = readFileSync(join(root, "docs", "COMPAT-0.4.md"), "utf8");
const peerRange = pkg.peerDependencies?.["@deepseek-ai/dsh-llm"] ?? "";

function compatTarget() {
  // 取文档里第一处 `DSH <版本>`（标题行就是目标版本；正文里的本机版本靠后，不会抢先）
  const m = /DSH\s+(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(compatDoc);
  return m ? m[1] : "";
}

function requestedTarget() {
  const arg = process.argv.slice(2).find((a) => a.startsWith("--target="));
  const fromArg = arg ? arg.slice("--target=".length).trim() : "";
  const fromEnv = (process.env.DSH_COMPAT_TARGET ?? "").trim();
  return fromArg || fromEnv;
}

test("COMPAT 文档能解析出目标版本（红门的数据来源）", () => {
  assert.equal(compatTarget(), "0.4.0-rc.1");
});

test("peer 区间用的是本实现支持的语法（否则判定会是假绿）", () => {
  assert.doesNotThrow(() => satisfies("0.2.2-rc.5", peerRange));
});

test("兼容旧分支：peer 区间仍接受 0.2.2-rc.5 与 0.2 各分支", () => {
  for (const v of ["0.2.2-rc.5", "0.2.2-rc.1", "0.2.1-rc.1", "0.2.0-rc.1", "0.1.0-rc.6"]) {
    assert.equal(satisfies(v, peerRange), true, `peer 区间丢失了旧分支 ${v}：${peerRange}`);
  }
});

test("link 模式前置：index.mjs 与 7 个组件入口引用的 @deepseek-ai 宿主包都已声明为 peer", () => {
  const used = [...new Set(
    [...`${indexSrc}\n${entrySrc}`.matchAll(/(?:from\s+|import\()\s*["'](@deepseek-ai\/[^"']+)["']/g)].map((m) => m[1]),
  )];
  const declared = new Set(Object.keys(pkg.peerDependencies ?? {}));
  const missing = used.filter((name) => !declared.has(name));
  assert.deepEqual(missing, [], `入口文件引用了未在 peerDependencies 声明的宿主包：${missing.join(", ")}`);
});

test("0.3 兼容保留：peer 区间仍接受 0.3.0 预发布与正式版", () => {
  assert.equal(satisfies("0.3.0-rc.1", peerRange), true, `peer 区间还不接受 0.3.0-rc.1：${peerRange}`);
  assert.equal(satisfies("0.3.0-rc.2", peerRange), true, `peer 区间还不接受 0.3.0-rc.2：${peerRange}`);
  assert.equal(satisfies("0.3.0-rc.5", peerRange), true, `peer 区间还不接受 0.3.0-rc.5：${peerRange}`);
  assert.equal(satisfies("0.3.0", peerRange), true, `peer 区间还不接受 0.3.0：${peerRange}`);
});

test("适配 0.4 后：peer 区间接受 0.4.0-rc.1 与 0.4 稳定版，拒绝 0.5 与 0.4.1 的预发布", () => {
  assert.equal(satisfies("0.4.0-rc.1", peerRange), true, `peer 区间还不接受 0.4.0-rc.1：${peerRange}`);
  assert.equal(satisfies("0.4.0", peerRange), true, `peer 区间还不接受 0.4.0：${peerRange}`);
  assert.equal(satisfies("0.4.1", peerRange), true, `peer 区间还不接受 0.4.1：${peerRange}`);
  assert.equal(satisfies("0.4.1-rc.1", peerRange), false, "npm 预发布规则：0.4.1-rc.1 不同 tuple，不在区间内");
  assert.equal(satisfies("0.5.0-rc.1", peerRange), false);
  assert.equal(satisfies("0.5.0", peerRange), false);
});

test("结构护栏：inject 精确等于 agents/tools", () => {
  const m = /export\s+const\s+inject\s*=\s*(\[[^\]]*\])/.exec(indexSrc);
  assert.ok(m, "index.mjs 里找不到 `export const inject = [...]`");
  assert.deepEqual(JSON.parse(m[1]), ["agents", "tools"]);
});

test("结构护栏：0.3 破坏性 API 一处都没用（用了就说明清单该改了）", () => {
  const risky = {
    "ctx.emit(": /ctx\.emit\s*\(/g,
    "ctx.agents": /ctx\.agents\b/g,
    "Session.create": /Session\.create\b/g,
    "agent-loop": /agent-loop/g,
  };
  for (const [label, re] of Object.entries(risky)) {
    const hits = (indexSrc.match(re) ?? []).length;
    assert.equal(hits, 0, `index.mjs 里出现了 ${label} ×${hits}；0.3 适配清单需要先复核这一处`);
  }
});

test("结构护栏：3 处工具注册都走 defineTool + ctx.tools.register", () => {
  const define = (indexSrc.match(/defineTool\s*\(/g) ?? []).length;
  const register = (indexSrc.match(/ctx\.tools\.register\s*\(/g) ?? []).length;
  assert.equal(define, 3, `defineTool( ×${define}，与 docs/COMPAT-0.4.md 记的 3 处不一致`);
  assert.equal(register, 3, `ctx.tools.register( ×${register}，与 3 处不一致`);
});

test(
  "红门：peer 区间接受 COMPAT 目标版本",
  {
    skip: requestedTarget()
      ? false
      : "未带 --target=<版本>（也没设 DSH_COMPAT_TARGET）；适配验收时再开",
  },
  () => {
    const raw = requestedTarget();
    const target = /^\d+\.\d+\.\d+/.test(raw) ? raw : compatTarget();
    assert.ok(target, "拿不到目标版本");
    assert.equal(
      satisfies(target, peerRange),
      true,
      `peer 区间不接受目标版本 ${target}：${peerRange}\n` +
        "→ 适配验证通过后放宽上界；没验证过不要为了这条用例改 package.json",
    );
  },
);
