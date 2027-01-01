// 组件拆分契约与隔离测试（2026-12-30）：
//  - cordis.patch.yml 恰好 7 行组件（同包子路径 name），package.json exports/files 齐全；
//  - 7 个入口各自可独立导入、只注册自己的钩子，单独加载不会带上别组的注入/门禁/工具；
//  - 跨组件依赖（裸写门→ops-write，裸调用门→ops-run，replyCheckBlock→reply-gates）按运行时是否挂载判定；
//  - 7 个组件分别挂在独立 ctx 上时，合起来与旧的「一次全装」入口行为一致。
import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const COMPONENTS = ["bell", "write-gates", "reply-gates", "ops-run", "ops-write", "observability", "model-chain"];
const COMPONENT_IDS = COMPONENTS.map((c) => `dsh-ops-conventions-${c}`);
const REPLY_VIOLATION = Symbol.for("dsh.opsConventions.replyViolation");
const IS_WIN = process.platform === "win32";

let runtimePromise;
async function loadRuntime() {
  if (runtimePromise) return runtimePromise;
  runtimePromise = (async () => {
    const dir = mkdtempSync(join(tmpdir(), "opsconv-components-"));
    // 宿主包桩：@deepseek-ai/dsh-llm 与 @deepseek-ai/dsh-tools 在仓库里不可解析，按 guard.test 的做法重写到桩。
    writeFileSync(join(dir, "stub-llm.mjs"), "export function createUserMessage(p){ return { role: 'user', ...p }; }\n", "utf8");
    writeFileSync(join(dir, "stub-tools.mjs"), "export function defineTool(t){ return t; }\n", "utf8");
    writeFileSync(
      join(dir, "stub-schemastery.mjs"),
      [
        "const field = (kind) => {",
        "  const f = (v) => v;",
        "  f.kind = kind;",
        "  f.default = (d) => { f.defaultValue = d; return f; };",
        "  f.required = () => { f.requiredFlag = true; return f; };",
        "  f.volatile = () => { f.volatileFlag = true; return f; };",
        "  f.description = () => f;",
        "  return f;",
        "};",
        "export default {",
        "  object: (dict) => ({ kind: 'object', dict }),",
        "  array: (item) => { const f = field('array'); f.item = item; return f; },",
        "  string: () => field('string'),",
        "};",
        "",
      ].join("\n"),
      "utf8",
    );
    const ruleHref = pathToFileURL(join(root, "rule.mjs")).href;
    const configHref = pathToFileURL(join(root, "config.mjs")).href;
    const code = readFileSync(join(root, "index.mjs"), "utf8")
      .replace('from "./rule.mjs"', `from "${ruleHref}"`)
      .replace('from "./config.mjs"', `from "${configHref}"`)
      .replace('from "@deepseek-ai/dsh-llm"', 'from "./stub-llm.mjs"')
      .replaceAll('import("@deepseek-ai/dsh-tools")', 'import("./stub-tools.mjs")');
    writeFileSync(join(dir, "index.mjs"), code, "utf8");
    copyFileSync(join(root, "narrow.mjs"), join(dir, "narrow.mjs"));
    const skills = join(dir, "skills");
    mkdirSync(skills, { recursive: true });
    writeFileSync(join(skills, "INDEX.md"), "# index\n", "utf8");
    writeFileSync(join(skills, "VERSION"), "17\n", "utf8");
    const mods = {};
    for (const c of COMPONENTS) {
      const componentCode = readFileSync(join(root, `${c}.mjs`), "utf8").replace(
        'from "@deepseek-ai/schemastery"',
        'from "./stub-schemastery.mjs"',
      );
      writeFileSync(join(dir, `${c}.mjs`), componentCode, "utf8");
      mods[c] = await import(pathToFileURL(join(dir, `${c}.mjs`)).href);
    }
    return { dir, mods, skills, indexPath: join(skills, "INDEX.md") };
  })();
  return runtimePromise;
}

function makeCtx() {
  const handlers = new Map();
  const tools = new Map();
  const disposers = [];
  return {
    handlers,
    tools,
    ctx: {
      logger: { info() {} },
      on(name, fn, opts) {
        if (!handlers.has(name)) handlers.set(name, []);
        handlers.get(name).push({ fn, opts });
        return () => {};
      },
      effect(fn) {
        const d = fn();
        if (typeof d === "function") disposers.push(d);
      },
      tools: {
        register(tool) {
          tools.set(tool.name, tool);
        },
      },
    },
    dispose() {
      while (disposers.length) disposers.pop()();
    },
  };
}

function mount(rt, component, config) {
  const m = makeCtx();
  rt.mods[component].apply(m.ctx, { skillsDir: rt.skills, ...config });
  return m;
}

// 模拟 Cordis 中间件链：prepend 的处理器排前面；每个处理器调用 next() 进入内层。
function execList(mounts, event) {
  const list = [];
  for (const m of mounts) {
    for (const h of m.handlers.get(event) ?? []) {
      if (h.opts?.prepend) list.unshift(h.fn);
      else list.push(h.fn);
    }
  }
  return list;
}

async function dispatch(list, arg, base) {
  let next = base;
  for (let i = list.length - 1; i >= 0; i--) {
    const fn = list[i];
    const inner = next;
    next = () => fn(arg, inner);
  }
  return next();
}

async function enterTurn(mounts, sess, text, extra = []) {
  const decision = { kind: "enter", messages: [...extra, { role: "user", content: text }] };
  const arg = { agent: { session: sess }, messages: decision.messages };
  return dispatch(execList(mounts, "agent/pre-step"), arg, async () => decision);
}

async function tryTool(mounts, sess, name, args = { file_path: "D:/tmp/x.txt" }) {
  const arg = { name, arguments: args, agent: { session: sess } };
  return dispatch(execList(mounts, "tools/pre-execute"), arg, async () => ({ kind: "allow" }));
}

function fire(mounts, event, ...args) {
  for (const m of mounts) for (const h of m.handlers.get(event) ?? []) h.fn(...args);
}

function markRead(mounts, sess, indexPath) {
  fire(mounts, "tools/result", { name: "read", arguments: { file_path: indexPath }, agent: { session: sess } }, { isError: false });
}

function hasText(result, text) {
  return JSON.stringify(result?.messages ?? []).includes(text);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("组件契约：cordis.patch.yml 恰有 7 个组件行 + 1 个只承载客户端的根行，exports/files 齐全", async () => {
  const patch = readFileSync(join(root, "cordis.patch.yml"), "utf8");
  const ids = [...patch.matchAll(/^\s*-\s*id:\s*(\S+)\s*$/gm)].map((m) => m[1]);
  const names = [...patch.matchAll(/^\s*name:\s*['"]?([^'"\s]+)['"]?\s*$/gm)].map((m) => m[1]);
  const UI_ID = "dsh-ops-conventions-ui";
  assert.deepEqual(ids, [...COMPONENT_IDS, UI_ID]);
  assert.deepEqual(names, [...COMPONENTS.map((c) => `dsh-ops-conventions/${c}`), "dsh-ops-conventions"]);
  assert.ok(!ids.includes("dsh-ops-conventions"), "旧的单行入口不能再出现在 patch 里（否则整包会重复注册）");
  const uiBlock = patch.slice(patch.indexOf(`- id: ${UI_ID}`));
  assert.match(uiBlock, /name:\s*['"]dsh-ops-conventions['"]/);
  assert.match(uiBlock, /config:\s*\n\s*enabled:\s*false/, "UI 承载行默认必须关闭 Host 入口，避免整包重复注册");

  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.exports["."], "./index.mjs");
  assert.equal(pkg.exports["./client"], "./client.js");
  assert.ok(pkg.files.includes("client.js"));
  assert.equal(pkg.dsh?.client?.platform, "web");
  for (const dep of [
    "@deepseek-ai/dsh-client-ui-settings",
    "@deepseek-ai/dsh-client-ui-model-selection",
    "@deepseek-ai/dsh-client-ui-slots",
    "@deepseek-ai/dsh-client-ui-plugin-manager",
  ]) {
    assert.ok(pkg.dsh?.client?.inject?.includes(dep), `dsh.client.inject 缺 ${dep}`);
  }
  assert.ok(pkg.peerDependencies?.["@deepseek-ai/schemastery"], "Host 端 Config schema 使用的 schemastery 需声明为 peer");
  for (const c of COMPONENTS) {
    assert.equal(pkg.exports[`./${c}`], `./${c}.mjs`, `exports 缺 ./${c}`);
    assert.ok(pkg.files.includes(`${c}.mjs`), `files 缺 ${c}.mjs`);
  }
  assert.ok(pkg.files.includes("index.mjs"));
  assert.equal(pkg.dsh?.bundle?.patch, "./cordis.patch.yml");

  const rt = await loadRuntime();
  for (const c of COMPONENTS) {
    const mod = rt.mods[c];
    assert.equal(mod.name, `dsh-ops-conventions/${c}`);
    assert.deepEqual(mod.inject, ["agents", "tools"]);
    assert.equal(typeof mod.apply, "function");
  }
  const mcConfig = rt.mods["model-chain"].Config;
  assert.ok(mcConfig?.dict?.modelChain, "model-chain 应导出含 modelChain 的 Config schema");
  assert.equal(mcConfig.dict.modelChain.volatileFlag, true, "modelChain 必须是 volatile 字段");
  assert.equal(mcConfig.dict.modelChain.defaultValue?.length, 0, "modelChain 默认空数组");
  assert.equal(mcConfig.dict.modelChainCodes.volatileFlag, true, "modelChainCodes 必须是 volatile 字段");
});

test("组件隔离：每个入口只注册自己的钩子，单独加载不会带上别组的注入/门禁/工具", async () => {
  const rt = await loadRuntime();
  const report = join(rt.dir, "MAINT-iso.md");
  writeFileSync(report, "# r\n\n## Issues\n- broken iso\n", "utf8");
  const common = {
    enforce: true,
    planGate: true,
    maintReport: report,
    replyChecks: [{ id: "need-time", pattern: "bell=v\\d+", require: "@\\d{1,2}:\\d{2}", message: "报状态要带采样时间" }],
    replyCheckBlock: true,
  };
  const badReply = { role: "assistant", content: [{ type: "text", text: "现场 bell=v17" }] };

  // 1) bell：只有注入；配置了 replyChecks/maintReport 也不提醒
  {
    const m = mount(rt, "bell", { ...common, logFile: join(rt.dir, "iso-bell.log") });
    assert.equal(m.handlers.has("tools/pre-execute"), false, "bell 不应注册守卫");
    assert.equal(m.handlers.has("tools/result"), false);
    assert.equal(m.tools.size, 0, "bell 不应注册工具");
    const s = { id: "iso-bell-s" };
    const r1 = await enterTurn([m], s, "你好");
    assert.ok(hasText(r1, "操作约定"), "bell 首轮应注入门铃");
    assert.ok(!hasText(r1, "维护报告"), "bell 不注入维护摘要");
    const r2 = await enterTurn([m], s, "继续", [badReply]);
    assert.ok(!hasText(r2, "回复核对"), "bell 不跑 replyChecks");
  }

  // 2) write-gates：有守卫/观察钩子与共享事件采集，不注入、不注册工具
  {
    const m = mount(rt, "write-gates", { ...common, logFile: join(rt.dir, "iso-wg.log") });
    assert.ok(m.handlers.has("tools/pre-execute"));
    assert.ok(m.handlers.has("tools/result"));
    assert.equal(m.tools.size, 0, "write-gates 不应注册工具");
    const s = { id: "iso-wg-s" };
    const r = await enterTurn([m], s, "改文件");
    assert.ok(!hasText(r, "操作约定"), "write-gates 不注入门铃");
    assert.ok(!hasText(r, "维护报告"), "write-gates 不注入维护摘要");
    assert.equal((await tryTool([m], s, "write", { file_path: "D:/tmp/wg.txt" })).kind, "deny");
    markRead([m], s, rt.indexPath);
    assert.equal((await tryTool([m], s, "write", { file_path: "D:/tmp/wg.txt" })).kind, "allow");
  }

  // 3) reply-gates：只提醒回复违规；没有 tools/pre-execute（不拦写），不注入门铃/维护摘要
  {
    const m = mount(rt, "reply-gates", { ...common, logFile: join(rt.dir, "iso-rg.log") });
    assert.equal(m.handlers.has("tools/pre-execute"), false, "reply-gates 不应注册写入门禁");
    assert.equal(m.handlers.has("tools/result"), false);
    assert.equal(m.tools.size, 0);
    const s = { id: "iso-rg-s" };
    const r1 = await enterTurn([m], s, "你好");
    assert.ok(!hasText(r1, "操作约定"), "reply-gates 不注入门铃");
    assert.ok(!hasText(r1, "维护报告"));
    const r2 = await enterTurn([m], s, "继续", [badReply]);
    assert.ok(hasText(r2, "回复核对"), "reply-gates 命中要注入修正提醒");
  }

  // 4a) ops-run：行挂载即注册 ops_run + ops_status，不再看旧 narrowTool/statusTool 子开关；不做 INDEX 写入门禁
  {
    const m = mount(rt, "ops-run", {
      ...common,
      logFile: join(rt.dir, "iso-or.log"),
      statusTool: false,
      narrowTool: false,
      features: { opsRun: false, statusTool: false, execTools: false },
      narrowConfigFile: join(rt.dir, "iso-tools-run-missing.json"),
      narrowRoot: rt.dir,
    });
    for (let i = 0; i < 100 && m.tools.size < 2; i++) await sleep(10);
    assert.deepEqual([...m.tools.keys()].sort(), ["ops_run", "ops_status"]);
    assert.equal(m.handlers.has("tools/result"), false, "ops-run 不注册写入观察钩子");
    const s = { id: "iso-or-s" };
    const r = await enterTurn([m], s, "执行");
    assert.ok(!hasText(r, "操作约定"));
    assert.equal((await tryTool([m], s, "write", { file_path: "D:/tmp/or.txt" })).kind, "allow", "只装 ops-run 不应有 INDEX 门禁");
    assert.equal((await tryTool([m], s, "ops_run", { id: "nope", args: [] })).kind, "allow", "未知 id 交给工具执行路径拒绝");
  }

  // 4b) ops-write：行挂载 + writeWhitelist 即注册 ops_write，不再看旧 writeTool 子开关
  {
    // ops_write 的白名单合同是 Windows 绝对路径。非 Windows 平台用 Windows 样式路径
    // 验证组件注册；真正落盘写入只在 Windows 上验证，避免把 Linux 的 /tmp 当白名单。
    const allow = IS_WIN ? join(rt.dir, "iso-ow.txt") : "D:/tmp/iso-ow.txt";
    const m = mount(rt, "ops-write", {
      ...common,
      logFile: join(rt.dir, "iso-ow.log"),
      writeTool: false,
      features: { opsWrite: false, execTools: false },
      writeWhitelist: [allow],
    });
    for (let i = 0; i < 100 && m.tools.size < 1; i++) await sleep(10);
    assert.deepEqual([...m.tools.keys()].sort(), ["ops_write"]);
    assert.equal(m.handlers.has("tools/pre-execute"), false, "ops-write 不需要前置授权钩子");
    if (IS_WIN) {
      const res = await m.tools.get("ops_write").execute({ path: allow, content: "ok" });
      assert.equal(res.ok, true, res.error);
      assert.equal(readFileSync(allow, "utf8"), "ok");
    }
    assert.equal((await tryTool([m], { id: "iso-ow-s" }, "write", { file_path: "D:/tmp/ow.txt" })).kind, "allow", "只装 ops-write 不应有 INDEX 门禁");
  }

  // 5) observability：只做观测注入；不注入门铃、不跑 replyChecks、不注册守卫/工具
  {
    const m = mount(rt, "observability", { ...common, logFile: join(rt.dir, "iso-obs.log") });
    assert.equal(m.handlers.has("tools/pre-execute"), false, "observability 不应注册守卫");
    assert.equal(m.handlers.has("tools/result"), false);
    assert.equal(m.tools.size, 0);
    const s = { id: "iso-obs-s" };
    const r1 = await enterTurn([m], s, "你好");
    assert.ok(!hasText(r1, "操作约定"), "observability 不注入门铃");
    assert.ok(hasText(r1, "维护报告"), "observability 注入维护摘要");
    const r2 = await enterTurn([m], s, "继续", [badReply]);
    assert.ok(!hasText(r2, "回复核对"), "observability 不跑 replyChecks");
  }
});

test("model-chain 组件：额度失败按链前进、重试优先、链外与末尾不动、新会话启动选首项", async () => {
  const rt = await loadRuntime();
  const chain = [
    { provider: "minimax-cn", model: "DeepSeek-Flash", reasoningEffort: "high" },
    { provider: "deepseek-official", model: "deepseek-flash", reasoningEffort: "high" },
    { provider: "deepseek-official", model: "deepseek-v4-pro" },
  ];
  const m = mount(rt, "model-chain", { logFile: join(rt.dir, "mc.log"), modelChain: chain });
  assert.equal(m.tools.size, 0, "model-chain 不应注册工具");
  assert.ok(m.handlers.has("agent/request-finish"), "model-chain 监听失败结果");
  assert.ok(m.handlers.has("agent/created"), "model-chain 监听新会话");
  assert.ok(!hasText(await enterTurn([m], { id: "mc-plain" }, "你好"), "操作约定"), "model-chain 不注入门铃");

  const makeAgent = (selection, origin) => {
    const picked = [];
    const agent = {
      id: "mc-agent",
      session: { id: "mc-session", header: origin ? { origin } : {} },
      model: {
        current: () => selection,
        select: (next) => {
          picked.push(next);
          selection = next;
        },
      },
    };
    agent.picked = picked;
    return agent;
  };
  const rf = execList([m], "agent/request-finish");
  const call = (agent, code, base = async () => undefined) =>
    dispatch(rf, { agent, reason: { kind: "error", failure: { code } }, turn: 1, step: 1 }, base);

  let a = makeAgent(chain[0]);
  assert.equal(await call(a, "QUOTA"), undefined, "换完仍让本轮以失败结束（返回下游结果）");
  assert.deepEqual(a.picked, [chain[1]], "链首失败切到第二项");
  a = makeAgent(chain[1]);
  await call(a, "ACCOUNT_QUOTA");
  assert.deepEqual(a.picked, [chain[2]], "第二项失败切到第三项");
  a = makeAgent(chain[2]);
  await call(a, "QUOTA");
  assert.deepEqual(a.picked, [], "最后一项失败不再切");
  a = makeAgent({ provider: "other", model: "x" });
  await call(a, "QUOTA");
  assert.deepEqual(a.picked, [], "链外模型不干预");
  a = makeAgent(chain[0]);
  await call(a, "AUTH");
  assert.deepEqual(a.picked, [], "AUTH 不触发切换");

  a = makeAgent(chain[0]);
  const retry = { kind: "retry" };
  const got = await call(a, "RATE_LIMIT", async () => retry);
  assert.equal(got, retry, "下游决定重试时原样返回");
  assert.deepEqual(a.picked, [], "下游重试时不提前换模型");
  a = makeAgent(chain[0]);
  await call(a, "RATE_LIMIT");
  assert.deepEqual(a.picked, [chain[1]], "下游不再重试时限流才切下一项");

  const created = m.handlers.get("agent/created")[0].fn;
  a = makeAgent({ provider: "other", model: "default" });
  await created({ agent: a, source: "startup" });
  assert.deepEqual(a.picked, [chain[0]], "新会话启动选链首");
  a = makeAgent(chain[2]);
  await created({ agent: a, source: "resume" });
  assert.deepEqual(a.picked, [], "恢复会话保留已有选择");
  a = makeAgent({ provider: "other", model: "default" }, "subagent");
  await created({ agent: a, source: "startup" });
  assert.deepEqual(a.picked, [], "子会话不被主对话模型链接管");

  const empty = mount(rt, "model-chain", { logFile: join(rt.dir, "mc-empty.log"), modelChain: [] });
  a = makeAgent(chain[0]);
  await dispatch(
    execList([empty], "agent/request-finish"),
    { agent: a, reason: { kind: "error", failure: { code: "QUOTA" } }, turn: 1, step: 1 },
    async () => undefined,
  );
  assert.deepEqual(a.picked, [], "空链时组件休眠");

  // 设置页编辑的是 volatile 配置字段：插件在 apply 时拿到的 config.modelChain 是带 get() 的引用。
  // 这里用可变的假引用覆盖「初始为空链、之后在设置页新增链项」与「每次失败都读最新链/触发码」。
  let liveChain = [];
  let liveCodes = ["QUOTA"];
  const live = mount(rt, "model-chain", {
    logFile: join(rt.dir, "mc-live.log"),
    modelChain: { get: () => liveChain },
    modelChainCodes: { get: () => liveCodes },
  });
  const liveCall = (agent, code) =>
    dispatch(
      execList([live], "agent/request-finish"),
      { agent, reason: { kind: "error", failure: { code } }, turn: 1, step: 1 },
      async () => undefined,
    );
  a = makeAgent(chain[0]);
  await liveCall(a, "QUOTA");
  assert.deepEqual(a.picked, [], "初始空链不换");
  liveChain = [chain[0], chain[1]];
  a = makeAgent(chain[0]);
  await liveCall(a, "QUOTA");
  assert.deepEqual(a.picked, [chain[1]], "空链起步时也要监听，配置更新后立即生效");
  liveChain = [chain[1], chain[2]];
  a = makeAgent(chain[1]);
  await liveCall(a, "QUOTA");
  assert.deepEqual(a.picked, [chain[2]], "每次失败读取最新链");
  liveCodes = [];
  a = makeAgent(chain[1]);
  await liveCall(a, "QUOTA");
  assert.deepEqual(a.picked, [], "触发码清空后不换");
  liveChain = [chain[2], chain[0]];
  a = makeAgent({ provider: "other", model: "default" });
  await live.handlers.get("agent/created")[0].fn({ agent: a, source: "startup" });
  assert.deepEqual(a.picked, [chain[2]], "新会话读取最新链首");
});

test("依赖隔离：裸写门只跟 ops-write、裸调用门只跟 ops-run；伙伴挂载后生效、卸载后再闲置", async () => {
  const rt = await loadRuntime();
  const cfg = {
    logFile: join(rt.dir, "partner.log"),
    enforce: true,
    blockedTools: ["write", "edit", "multi_edit", "apply_patch", "notebook_edit", "pwsh"],
    narrowTool: false,
    writeTool: false,
    statusTool: false,
    features: { opsRun: false, opsWrite: false, statusTool: false, execTools: false },
    narrowConfigFile: join(rt.dir, "partner-tools-run.json"),
    narrowRoot: rt.dir,
    denyBareCommands: [{ id: "reindex-cli", pattern: "\\bov\\s+reindex\\b", hint: "走 ops_run" }],
    // 白名单只用于验证注册与裸写门，不落盘；用 Windows 样式路径让 Linux runner 也覆盖同一逻辑。
    writeWhitelist: ["D:/tmp/partner-allow.json"],
    replyCheckBlock: true,
    replyChecks: [{ id: "x", pattern: "x", message: "x" }],
  };
  const allow = cfg.writeWhitelist[0];
  const wg = mount(rt, "write-gates", cfg);
  const s = { id: "partner-s" };
  await enterTurn([wg], s, "开始");
  markRead([wg], s, rt.indexPath);
  const bareCall = { command: "ov reindex viking://user/default/memories" };

  // 裸写门候选路径来自 writeWhitelist；ops-write 没挂 → 闲置
  assert.equal((await tryTool([wg], s, "write", { file_path: allow })).kind, "allow", "ops-write 不在时裸写门应闲置");
  assert.equal((await tryTool([wg], s, "pwsh", bareCall)).kind, "allow", "ops-run 不在时裸调用门应闲置");
  // 会话上残留回复违规记录，但 reply-gates 没挂 → replyCheckBlock 不生效
  s[REPLY_VIOLATION] = { key: "need-time", ids: ["need-time"], turns: 1, sig: "sig-x" };
  assert.equal((await tryTool([wg], s, "write", { file_path: "D:/tmp/partner-safe.txt" })).kind, "allow", "reply-gates 不在时回复门应闲置");
  delete s[REPLY_VIOLATION];

  // 挂上 ops-write / ops-run（同一个 logFile = 同一套部署）→ 各自的门立即生效
  const ow = mount(rt, "ops-write", cfg);
  const orun = mount(rt, "ops-run", cfg);
  assert.equal((await tryTool([wg, ow], s, "write", { file_path: allow })).kind, "deny", "ops-write 挂载后裸写门应生效");
  assert.equal((await tryTool([wg, orun], s, "pwsh", bareCall)).kind, "deny", "ops-run 挂载后裸调用门应生效");

  // 挂上 reply-gates 并产生真实违规 → 回复门生效
  const rg = mount(rt, "reply-gates", cfg);
  const s2 = { id: "partner-s2" };
  await enterTurn([wg, rg], s2, "开始");
  markRead([wg], s2, rt.indexPath);
  await enterTurn([wg, rg], s2, "继续", [{ role: "assistant", content: [{ type: "text", text: "x" }] }]);
  const denied = await tryTool([wg, rg, ow, orun], s2, "write", { file_path: "D:/tmp/partner-safe2.txt" });
  assert.equal(denied.kind, "deny");
  assert.ok(denied.reason.includes("回复核对"), denied.reason);

  // 只卸载 ops-write → 裸写门闲置；裸调用门仍跟 ops-run 生效
  ow.dispose();
  assert.equal((await tryTool([wg, orun], s, "write", { file_path: allow })).kind, "allow", "ops-write 卸载后裸写门应闲置");
  assert.equal((await tryTool([wg, orun], s, "pwsh", bareCall)).kind, "deny", "ops-run 仍在时裸调用门继续生效");
  // 再卸载 ops-run → 裸调用门闲置
  orun.dispose();
  assert.equal((await tryTool([wg], s, "pwsh", bareCall)).kind, "allow", "ops-run 卸载后裸调用门应闲置");
});

test("7 个组件分别挂载（独立 ctx）合起来等价于旧的单入口全量行为", async () => {
  const rt = await loadRuntime();
  const report = join(rt.dir, "MAINT-all.md");
  writeFileSync(report, "# r\n\n## Issues\n- broken all\n", "utf8");
  const allow = "D:/tmp/all-allow.json"; // 只验证注册与门禁，不实际写盘
  const cfg = {
    logFile: join(rt.dir, "all.log"),
    enforce: true,
    maintReport: report,
    replyChecks: [{ id: "need-time", pattern: "bell=v\\d+", require: "@\\d{1,2}:\\d{2}", message: "报状态要带采样时间" }],
    replyCheckBlock: true,
    features: { opsRun: false, opsWrite: false, statusTool: false, execTools: false },
    narrowConfigFile: join(rt.dir, "all-tools-run.json"),
    narrowRoot: rt.dir,
    writeWhitelist: [allow],
  };
  const mounts = COMPONENTS.map((c) => mount(rt, c, cfg));
  const orun = mounts[COMPONENTS.indexOf("ops-run")];
  const owrite = mounts[COMPONENTS.indexOf("ops-write")];
  for (let i = 0; i < 100 && orun.tools.size < 2; i++) await sleep(10);
  for (let i = 0; i < 100 && owrite.tools.size < 1; i++) await sleep(10);
  assert.deepEqual([...orun.tools.keys()].sort(), ["ops_run", "ops_status"]);
  assert.deepEqual([...owrite.tools.keys()].sort(), ["ops_write"]);

  const s = { id: "all-s" };
  const r1 = await enterTurn(mounts, s, "你好");
  assert.ok(hasText(r1, "操作约定"), "门铃注入一次");
  assert.ok(hasText(r1, "维护报告"), "维护摘要");
  assert.equal((JSON.stringify(r1.messages).match(/\[操作约定/g) || []).length, 1, "多个 pre-step 监听不能各注入一次门铃");
  const r1b = await enterTurn(mounts, s, "再聊");
  assert.ok(!hasText(r1b, "操作约定"), "同版本第二轮不再重复注入");

  assert.equal((await tryTool(mounts, s, "write", { file_path: "D:/tmp/all.txt" })).kind, "deny", "未读 INDEX 仍拒写");
  markRead(mounts, s, rt.indexPath);
  assert.equal((await tryTool(mounts, s, "write", { file_path: "D:/tmp/all.txt" })).kind, "allow");
  assert.equal((await tryTool(mounts, s, "write", { file_path: allow })).kind, "deny", "裸写门生效");

  const s2 = { id: "all-s2" };
  await enterTurn(mounts, s2, "开始");
  markRead(mounts, s2, rt.indexPath);
  const r2 = await enterTurn(mounts, s2, "继续", [{ role: "assistant", content: [{ type: "text", text: "现场 bell=v17" }] }]);
  assert.ok(hasText(r2, "回复核对"), "回复门生效");
  const blocked = await tryTool(mounts, s2, "write", { file_path: "D:/tmp/all2.txt" });
  assert.equal(blocked.kind, "deny");
  assert.ok(blocked.reason.includes("回复核对"), "replyCheckBlock 在组合挂载下生效");
});

test("配置按行：profile 行只写 configFile 时，各组件从外置 JSON 拿到完整配置", async () => {
  const rt = await loadRuntime();
  const report = join(rt.dir, "MAINT-cfg.md");
  writeFileSync(report, "# r\n\n## Issues\n- broken cfg\n", "utf8");
  const cfgFile = join(rt.dir, "ops-config.json");
  writeFileSync(
    cfgFile,
    JSON.stringify({
      skillsDir: rt.skills,
      logFile: join(rt.dir, "cfgfile.log"),
      enabled: true,
      enforce: true,
      maintReport: report,
      replyChecks: [{ id: "need-time", pattern: "bell=v\\d+", require: "@\\d{1,2}:\\d{2}", message: "报状态要带采样时间" }],
      replyCheckBlock: true,
    }),
    "utf8",
  );
  const row = { configFile: cfgFile };
  const bell = mount(rt, "bell", row);
  const wg = mount(rt, "write-gates", row);
  const obs = mount(rt, "observability", row);
  const mounts = [bell, wg, obs];
  const s = { id: "cfg-s" };
  const r1 = await enterTurn(mounts, s, "你好");
  assert.ok(hasText(r1, "操作约定"), "bell 从 configFile 读到 skillsDir");
  assert.ok(hasText(r1, "维护报告"), "observability 从 configFile 读到 maintReport");
  assert.equal((await tryTool(mounts, s, "write", { file_path: "D:/tmp/cfg.txt" })).kind, "deny", "write-gates 从 configFile 读到 enforce");
  markRead(mounts, s, rt.indexPath);
  assert.equal((await tryTool(mounts, s, "write", { file_path: "D:/tmp/cfg.txt" })).kind, "allow");
});
