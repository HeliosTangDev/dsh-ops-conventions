// 集成测试（通用版）：替换 index.mjs 的导入为桩，模拟 ctx 与工具调用，验证注入与硬拦截。
// 纯内存 + 临时目录，不依赖 DSH 运行时。
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const srcDir = fileURLToPath(new URL("..", import.meta.url));

async function loadPlugin(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "opsconv-guard-"));
  const skills = join(dir, "skills");
  mkdirSync(skills, { recursive: true });
  writeFileSync(join(skills, "INDEX.md"), "# index\n", "utf8");
  writeFileSync(join(skills, "VERSION"), "17\n", "utf8");
  // 测试隔离：不要把本机真实维护报告注入进来
  process.env.OPS_MAINT_REPORT = join(dir, "MAINT-NONE.md");
  writeFileSync(join(dir, "stub.mjs"), "export function createUserMessage(p){ return { role: 'user', ...p }; }\n");
  const ruleHref = pathToFileURL(join(srcDir, "rule.mjs")).href;
  const configHref = pathToFileURL(join(srcDir, "config.mjs")).href;
  const code = readFileSync(join(srcDir, "index.mjs"), "utf8")
    .replace('from "./rule.mjs"', `from "${ruleHref}"`)
    .replace('from "./config.mjs"', `from "${configHref}"`)
    .replace('from "@deepseek-ai/dsh-llm"', 'from "./stub.mjs"');
  writeFileSync(join(dir, "index-test.mjs"), code);
  const { apply } = await import(pathToFileURL(join(dir, "index-test.mjs")).href);
  const handlers = new Map();
  apply(
    { logger: { info() {} }, on(name, fn) { handlers.set(name, fn); } },
    { skillsDir: skills, logFile: join(dir, "log.txt"), ...extra },
  );
  return {
    dir,
    handlers,
    indexPath: join(skills, "INDEX.md"),
    versionFile: join(skills, "VERSION"),
  };
}

function session(id) {
  return { id };
}

async function enterTurn(handlers, sess, text, extraMessages = []) {
  const decision = { kind: "enter", messages: [...extraMessages, { role: "user", content: text }] };
  return handlers.get("agent/pre-step")(
    { agent: { session: sess }, messages: decision.messages },
    async () => decision,
  );
}

async function tryTool(handlers, sess, name, args = { file_path: "D:/tmp/x.txt" }) {
  return handlers.get("tools/pre-execute")(
    { name, arguments: args, agent: { session: sess } },
    async () => ({ kind: "allow" }),
  );
}

function markRead(handlers, sess, indexPath, isError = false) {
  handlers.get("tools/result")(
    { name: "read", arguments: { file_path: indexPath }, agent: { session: sess } },
    { isError },
  );
}

test("注入：首轮注入一次，同版本不重复；版本变化下一轮再注入", async () => {
  const { handlers, versionFile } = await loadPlugin();
  const s = session("s1");
  const r1 = await enterTurn(handlers, s, "今天天气怎么样");
  assert.equal(r1.messages.length, 2);
  const injected = JSON.stringify(r1.messages[1]);
  assert.ok(injected.includes("操作约定"));
  assert.ok(injected.includes("INDEX.md"));
  assert.ok(!injected.includes("只提醒一次") === false); // 通用文案包含「只提醒一次」

  const r2 = await enterTurn(handlers, s, "继续聊");
  assert.equal(r2.messages.length, 1);

  writeFileSync(versionFile, "18\n", "utf8");
  const r3 = await enterTurn(handlers, s, "随便聊聊");
  assert.equal(r3.messages.length, 2);
});

test("硬拦截：未读 INDEX 拒写；读过放行；只读命令始终放行", async () => {
  const { handlers, indexPath } = await loadPlugin();
  const s = session("s-guard");
  await enterTurn(handlers, s, "帮我改个脚本");

  const denied = await tryTool(handlers, s, "write");
  assert.equal(denied.kind, "deny");
  assert.ok(denied.reason.includes("INDEX.md"));
  assert.equal((await tryTool(handlers, s, "read")).kind, "allow");

  markRead(handlers, s, indexPath);
  assert.equal((await tryTool(handlers, s, "write")).kind, "allow");

  const s2 = session("s-fail");
  await enterTurn(handlers, s2, "整理目录");
  markRead(handlers, s2, indexPath, true);
  assert.equal((await tryTool(handlers, s2, "edit")).kind, "deny");
});

test("可选待办门（配置 todoFile 才启用）：读镜像不放行，必须跑校验器", async () => {
  const { dir } = await loadPlugin();
  const todoFile = join(dir, "todo", "OPEN.md");
  mkdirSync(join(dir, "todo"), { recursive: true });
  writeFileSync(todoFile, "# todo\n", "utf8");
  const { handlers, indexPath } = await loadPlugin({ todoFile });

  const s = session("s-todo");
  await enterTurn(handlers, s, "帮我改个脚本");
  markRead(handlers, s, indexPath);
  markRead(handlers, s, todoFile);
  const stillDenied = await tryTool(handlers, s, "write");
  assert.equal(stillDenied.kind, "deny");
  assert.ok(stillDenied.reason.includes("todo_check"));

  handlers.get("tools/result")(
    {
      name: "pwsh",
      arguments: { command: "powershell -NoProfile -File D:\\x\\todo_check.ps1" },
      agent: { session: s },
    },
    {},
  );
  assert.equal((await tryTool(handlers, s, "write")).kind, "allow");
});

test("可选待办门：校验器被串联时仍拒绝", async () => {
  const { dir } = await loadPlugin();
  const todoFile = join(dir, "todo", "OPEN.md");
  mkdirSync(join(dir, "todo"), { recursive: true });
  writeFileSync(todoFile, "# t\n", "utf8");
  const { handlers, indexPath } = await loadPlugin({ todoFile });
  const s = session("s-chain");
  await enterTurn(handlers, s, "改脚本");
  markRead(handlers, s, indexPath);
  const chained = await tryTool(handlers, s, "pwsh", {
    command: "powershell -NoProfile -File D:\\x\\todo_check.ps1 ; Remove-Item D:\\x -Force",
  });
  assert.equal(chained.kind, "deny");
});

test("可选结构门：配置后写该区域前必须先跑检查器", async () => {
  const { handlers, indexPath } = await loadPlugin({
    structGates: [
      { id: "docs", pathRe: "docs[/\\\\]", checkRe: "docs_check\\.py", checker: "python docs_check.py" },
    ],
  });
  const s = session("s-struct");
  await enterTurn(handlers, s, "改文档");
  markRead(handlers, s, indexPath);
  const denied = await tryTool(handlers, s, "write", { file_path: "D:/repo/docs/a.md" });
  assert.equal(denied.kind, "deny");
  assert.ok(denied.reason.includes("docs_check.py"));

  handlers.get("tools/result")(
    { name: "pwsh", arguments: { command: "python docs_check.py" }, agent: { session: s } },
    {},
  );
  assert.equal((await tryTool(handlers, s, "write", { file_path: "D:/repo/docs/a.md" })).kind, "allow");
});

test("可选维护报告：配置 maintReport 才注入 Issues 摘要", async () => {
  const { dir } = await loadPlugin();
  const report = join(dir, "MAINT.md");
  writeFileSync(report, "# r\n\n## Issues\n- broken a\n", "utf8");
  const { handlers } = await loadPlugin({ maintReport: report });
  const r = await enterTurn(handlers, session("s-maint"), "你好");
  assert.ok(JSON.stringify(r.messages).includes("维护报告"));
});

test("总开关：enabled=false 时不注册任何钩子（插件加载但零行为）", async () => {
  const { handlers, dir } = await loadPlugin({ enabled: false });
  assert.equal(handlers.size, 0);
  const logText = readFileSync(join(dir, "log.txt"), "utf8");
  assert.ok(logText.includes("disabled by config"));
});

test("回复核对门：上一轮违规拒写，合规后解除，连续两轮自动放行", async () => {
  const replyChecks = [
    { id: "status-needs-time", pattern: "bell=v\\d+", require: "@\\d{1,2}:\\d{2}", message: "报状态要带采样时间" },
  ];
  const { handlers, indexPath } = await loadPlugin({ replyChecks, replyCheckBlock: true });
  const bad = { role: "assistant", content: [{ type: "text", text: "现场 bell=v17" }] };
  const good = { role: "assistant", content: [{ type: "text", text: "bell=v17 @03:50，数据 1 分钟" }] };

  const s = session("s-reply");
  await enterTurn(handlers, s, "你好");
  markRead(handlers, s, indexPath);
  const r2 = await enterTurn(handlers, s, "继续", [bad]);
  assert.ok(JSON.stringify(r2.messages).includes("回复核对"));
  const denied = await tryTool(handlers, s, "write");
  assert.equal(denied.kind, "deny");
  assert.ok(denied.reason.includes("回复核对"));
  assert.equal((await tryTool(handlers, s, "read")).kind, "allow");

  await enterTurn(handlers, s, "继续", [good]);
  assert.equal((await tryTool(handlers, s, "write")).kind, "allow");

  // 连续两轮同一违规：第二轮自动解除，避免误报死锁
  const s2 = session("s-reply2");
  await enterTurn(handlers, s2, "你好");
  markRead(handlers, s2, indexPath);
  await enterTurn(handlers, s2, "继续", [bad]);
  assert.equal((await tryTool(handlers, s2, "write")).kind, "deny");
  await enterTurn(handlers, s2, "继续", [bad]);
  assert.equal((await tryTool(handlers, s2, "write")).kind, "allow");
});

test("回复核对门：中间工具步不触发（只查回合最终回复）", async () => {
  const replyChecks = [
    { id: "status-needs-time", pattern: "bell=v\\d+", require: "@\\d{1,2}:\\d{2}", message: "报状态要带采样时间" },
  ];
  const { handlers, indexPath } = await loadPlugin({ replyChecks, replyCheckBlock: true });
  const toolCall = {
    role: "assistant",
    content: [{ type: "text", text: "现场 bell=v17" }],
    tool_calls: [{ id: "call-1", type: "function", function: { name: "read", arguments: "{}" } }],
  };
  const s = session("s-reply-intermediate");
  await enterTurn(handlers, s, "你好");
  markRead(handlers, s, indexPath);
  const r = await enterTurn(handlers, s, "继续", [toolCall]);
  assert.ok(!JSON.stringify(r.messages).includes("回复核对"));
  assert.equal((await tryTool(handlers, s, "write")).kind, "allow");
});

test("门禁标记落盘：同一会话换上下文对象后不再被拦", async () => {
  const a = await loadPlugin();
  const sess1 = session("session-persist");
  const first = await tryTool(a.handlers, sess1, "write");
  assert.equal(first.kind, "deny");
  markRead(a.handlers, sess1, a.indexPath);
  // 新实例 = 会话上下文被替换后的新对象；同一 session id 应沿用落盘标记
  const b = await loadPlugin({ skillsDir: dirname(a.indexPath), logFile: join(a.dir, "log.txt") });
  const again = await tryTool(b.handlers, session("session-persist"), "write");
  assert.notEqual(again.kind, "deny");
  // 另一个会话仍然要被拦
  const other = await tryTool(b.handlers, session("session-other"), "write");
  assert.equal(other.kind, "deny");
});
test("回复核对门：同一违规只硬拦一次，同轮第二次放行（防一步错误拖整轮）", async () => {
  const replyChecks = [
    { id: "status-needs-time", pattern: "bell=v\\d+", require: "@\\d{1,2}:\\d{2}", message: "报状态要带采样时间" },
  ];
  const { handlers, indexPath } = await loadPlugin({ replyChecks, replyCheckBlock: true });
  const bad = { role: "assistant", content: [{ type: "text", text: "现场 bell=v17" }] };
  const s = session("s-reply-once");
  await enterTurn(handlers, s, "你好");
  markRead(handlers, s, indexPath);
  await enterTurn(handlers, s, "继续", [bad]);
  const first = await tryTool(handlers, s, "write");
  assert.equal(first.kind, "deny", "第一次应硬拦");
  const second = await tryTool(handlers, s, "write");
  assert.equal(second.kind, "allow", "同轮第二次应降级放行");
});

test("回复核对门：同一条旧回复解除后不再被重扫重新拦（2026-12-19）", async () => {
  const replyChecks = [
    { id: "status-needs-time", pattern: "bell=v\\d+", require: "@\\d{1,2}:\\d{2}", message: "报状态要带采样时间" },
  ];
  const { handlers, indexPath } = await loadPlugin({ replyChecks, replyCheckBlock: true });
  const bad = { role: "assistant", content: [{ type: "text", text: "现场 bell=v17" }] };
  const s = session("s-reply-rescan");
  await enterTurn(handlers, s, "你好");
  markRead(handlers, s, indexPath);
  await enterTurn(handlers, s, "继续", [bad]);
  const first = await tryTool(handlers, s, "write");
  assert.equal(first.kind, "deny", "第一次应硬拦");
  const second = await tryTool(handlers, s, "write");
  assert.equal(second.kind, "allow", "同轮第二次应降级放行");
  // 现实中每个 step 都会重扫上一条回复：同一条旧回复解除后不得再被重新武装
  await enterTurn(handlers, s, "继续", [bad]);
  const third = await tryTool(handlers, s, "write");
  assert.equal(third.kind, "allow", "同一条旧回复解除后不得重扫重拦");
});

test("子会话：projcache subagent.identity 的会话跳过面向用户的回复核对（2026-12-20）", async () => {
  const replyChecks = [
    { id: "status-needs-time", pattern: "bell=v\\d+", require: "@\\d{1,2}:\\d{2}", message: "报状态要带采样时间" },
  ];
  const dir = mkdtempSync(join(tmpdir(), "opsconv-sub-"));
  const cacheDir = join(dir, "sessions");
  mkdirSync(cacheDir, { recursive: true });
  const sid = "subchild-1";
  writeFileSync(
    join(cacheDir, `session-${sid}.json`),
    JSON.stringify({ record: { rows: { subagent: { val: { identity: { mode: "continuable", label: "child 1" } } } } } }),
    "utf8",
  );
  const { handlers, indexPath } = await loadPlugin({ replyChecks, replyCheckBlock: true, sessionCacheDir: cacheDir });
  const s = session(sid);
  await enterTurn(handlers, s, "你好");
  markRead(handlers, s, indexPath);
  const bad = { role: "assistant", content: [{ type: "text", text: "现场 bell=v17" }] };
  const r = await enterTurn(handlers, s, "继续", [bad]);
  assert.ok(!JSON.stringify(r.messages).includes("回复核对"), "子会话不该收到面向用户的回复核对");
  assert.equal((await tryTool(handlers, s, "write")).kind, "allow", "子会话不该被回复核对拦");
});

test("子会话：跳过待办段核对门（2026-12-20）", async () => {
  const todoReplyFile = join(tmpdir(), `opsconv-todo-reply-sub-${process.pid}.json`);
  writeFileSync(
    todoReplyFile,
    JSON.stringify({ ts: new Date().toISOString(), reported: [{ id: "verify-x", status: "ASK" }] }),
    "utf8",
  );
  const dir = mkdtempSync(join(tmpdir(), "opsconv-sub-todo-"));
  const cacheDir = join(dir, "sessions");
  mkdirSync(cacheDir, { recursive: true });
  const sid = "subchild-2";
  writeFileSync(
    join(cacheDir, `session-${sid}.json`),
    JSON.stringify({ record: { rows: { subagent: { val: { identity: { mode: "continuable", label: "child 2" } } } } } }),
    "utf8",
  );
  const { handlers, indexPath } = await loadPlugin({
    todoReplyGate: true,
    todoReplyFile,
    todoReplyMaxAgeMs: 30 * 60 * 1000,
    sessionCacheDir: cacheDir,
  });
  const s = session(sid);
  await enterTurn(handlers, s, "你好");
  markRead(handlers, s, indexPath);
  captureAssistant(handlers, s, "上轮回复");
  endTurn(handlers, s);
  await enterTurn(handlers, s, "继续");
  captureAssistant(handlers, s, "本轮回复");
  assert.equal((await tryTool(handlers, s, "write")).kind, "allow", "子会话不查待办段");
  // 对照组：普通会话同样序列应被拦，证明这条用例不是空过
  const c = session("normal-child");
  await enterTurn(handlers, c, "你好");
  markRead(handlers, c, indexPath);
  captureAssistant(handlers, c, "上轮回复");
  endTurn(handlers, c);
  await enterTurn(handlers, c, "继续");
  captureAssistant(handlers, c, "本轮回复");
  assert.equal((await tryTool(handlers, c, "write")).kind, "deny", "普通会话仍要查待办段");
});

// ---- 2026-12-16：新会话不得借用上一个会话的回复 ----
function captureAssistant(handlers, sess, text) {
  handlers.get("session/event")(sess, {
    type: "assistant/message",
    data: { role: "assistant", content: [{ type: "text", text }] },
  });
}
function endTurn(handlers, sess) {
  handlers.get("session/event")(sess, { type: "turn/start", data: {} });
}

test("待办段核对：新会话不拿上一个会话的回复判（2026-12-16）", async () => {
  const todoReplyFile = join(tmpdir(), `opsconv-todo-reply-${process.pid}.json`);
  writeFileSync(
    todoReplyFile,
    JSON.stringify({ ts: new Date().toISOString(), reported: [{ id: "verify-x", status: "ASK" }] }),
    "utf8",
  );
  const { handlers, indexPath } = await loadPlugin({
    todoReplyGate: true,
    todoReplyFile,
    todoReplyMaxAgeMs: 30 * 60 * 1000,
  });
  const oldSess = session("s-old-reply");
  await enterTurn(handlers, oldSess, "收尾");
  captureAssistant(handlers, oldSess, "任务已收尾，17/18 PASS");
  endTurn(handlers, oldSess);

  const fresh = session("s-new-reply");
  await enterTurn(handlers, fresh, "优化新会话");
  markRead(handlers, fresh, indexPath);
  captureAssistant(handlers, fresh, "## 待办\n- verify-x（ASK）");
  const res = await tryTool(handlers, fresh, "write");
  assert.equal(res.kind, "allow", "新会话本轮已写待办段，不该再被上一个会话的回复判缺 id");
});

test("回复核对：新会话不被上一个会话的回复触发（2026-12-16）", async () => {
  const replyChecks = [
    { id: "status-needs-time", pattern: "bell=v\\d+", require: "@\\d{1,2}:\\d{2}", message: "报状态要带采样时间" },
  ];
  const { handlers, indexPath } = await loadPlugin({ replyChecks, replyCheckBlock: true });
  const oldSess = session("s-old-check");
  captureAssistant(handlers, oldSess, "现场 bell=v140");
  endTurn(handlers, oldSess);

  const fresh = session("s-new-check");
  const r = await enterTurn(handlers, fresh, "优化新会话");
  assert.ok(!JSON.stringify(r.messages).includes("回复核对"), "新会话不该被旧会话的回复触发回复核对");
  markRead(handlers, fresh, indexPath);
  assert.equal((await tryTool(handlers, fresh, "write")).kind, "allow");
});

// ---- 改进池 2026-12-16 ----
test("信号：守卫拒绝只记 deny，不再重复记 fail（2026-12-16）", async () => {
  const { dir } = await loadPlugin();
  const signalsFile = join(dir, "signals.log");
  const { handlers } = await loadPlugin({ signalsFile });
  const s = session("s-sig");
  await enterTurn(handlers, s, "改脚本");
  const denied = await tryTool(handlers, s, "write");
  assert.equal(denied.kind, "deny");
  handlers.get("tools/result")(
    { name: "write", arguments: {}, agent: { session: s } },
    { isError: true, error: denied.reason },
  );
  let logText = readFileSync(signalsFile, "utf8");
  assert.ok(logText.includes("kind=deny"));
  assert.ok(!logText.includes("kind=fail"), "守卫拒绝不应再记 fail");
  handlers.get("tools/result")(
    { name: "write", arguments: {}, agent: { session: s } },
    { isError: true, error: "old_string was not found" },
  );
  logText = readFileSync(signalsFile, "utf8");
  assert.ok(logText.includes("kind=fail"), "真实失败仍要记 fail");
});

test("回复核对：同一过期时间只拦一次，后续步骤不再拦（2026-12-16）", async () => {
  const replyChecks = [{ id: "never-hit", pattern: "ZZZ_NEVER", message: "never" }];
  const replyTimeCheck = { id: "status-time-stale", trigger: "bell=v\\d+|现场状态", maxAgeMinutes: 10, maxFutureMinutes: 5 };
  const { handlers, indexPath } = await loadPlugin({
    replyChecks,
    replyCheckBlock: true,
    versionWarning: true,
    replyTimeCheck,
  });
  const stale = { role: "assistant", content: [{ type: "text", text: "现场 bell=v17 @00:01" }] };
  const s = session("s-reply-time");
  // 2026-12-19: 固定时钟，否则在 00:00–00:11 运行这条测试时 @00:01 仍"新鲜"（甚至在 5 分钟内未来），
  // 每夜 00:00 的维护都会误报 guard tests failed（本轮现场 00:00/00:04 两次）。
  const realNow = Date.now;
  Date.now = () => new Date(2026, 11, 16, 0, 20, 0).getTime();
  try {
    await enterTurn(handlers, s, "继续", [stale]);
    markRead(handlers, s, indexPath);
    assert.equal((await tryTool(handlers, s, "write")).kind, "deny", "第一次应硬拦");
    assert.equal((await tryTool(handlers, s, "write")).kind, "allow", "同一步第二次放行");
    await enterTurn(handlers, s, "再继续", [stale]);
    assert.equal((await tryTool(handlers, s, "write")).kind, "allow", "同一过期时间只拦一次");
  } finally {
    Date.now = realNow;
  }
});

test("待办段核对：本轮文本已列出就不看上一轮回复（2026-12-16）", async () => {
  const todoReplyFile = join(tmpdir(), `opsconv-todo-reply-cached-${process.pid}.json`);
  writeFileSync(
    todoReplyFile,
    JSON.stringify({ ts: new Date().toISOString(), reported: [{ id: "verify-x", status: "ASK" }] }),
    "utf8",
  );
  const { handlers, indexPath } = await loadPlugin({
    todoReplyGate: true,
    todoReplyFile,
    todoReplyMaxAgeMs: 30 * 60 * 1000,
  });
  const s = session("s-todo-cached");
  await enterTurn(handlers, s, "上一轮");
  captureAssistant(handlers, s, "## 待办\n- 无");
  endTurn(handlers, s);
  await enterTurn(handlers, s, "继续");
  markRead(handlers, s, indexPath);
  captureAssistant(handlers, s, "## 待办\n- verify-x（ASK）");
  const res = await tryTool(handlers, s, "write");
  assert.equal(res.kind, "allow", "本轮文本已列出待办 id，不该被上一轮回复否决");
});

test("待办段核对：中间工具步不触发（进度句不必带 ## 待办，2026-12-16）", async () => {
  const todoReplyFile = join(tmpdir(), `opsconv-todo-reply-intermediate-${process.pid}.json`);
  writeFileSync(
    todoReplyFile,
    JSON.stringify({ ts: new Date().toISOString(), reported: [{ id: "verify-x", status: "ASK" }] }),
    "utf8",
  );
  const { handlers, indexPath } = await loadPlugin({
    todoReplyGate: true,
    todoReplyFile,
    todoReplyMaxAgeMs: 30 * 60 * 1000,
  });
  const s = session("s-todo-intermediate");
  await enterTurn(handlers, s, "开始");
  markRead(handlers, s, indexPath);
  captureAssistant(handlers, s, "正在处理，稍等");
  const toolCall = {
    role: "assistant",
    content: [{ type: "text", text: "正在处理，稍等" }],
    tool_calls: [{ id: "call-1", type: "function", function: { name: "read", arguments: "{}" } }],
  };
  await enterTurn(handlers, s, "继续", [toolCall]);
  const res = await tryTool(handlers, s, "write");
  assert.equal(res.kind, "allow", "中间工具步不该被待办段核对拦（只有回合最终回复才该带待办段）");
});

test("跨会话 turn/start 不搬运别的会话的本轮文本（2026-12-17）", async () => {
  const { handlers, dir } = await loadPlugin();
  const a = session("s-main-acc");
  const b = session("s-other-acc");
  captureAssistant(handlers, a, "A半截进度");
  handlers.get("session/event")(b, { type: "turn/start", data: {} });
  const log1 = readFileSync(join(dir, "log.txt"), "utf8");
  assert.ok(log1.includes("turn/start cross-session skip"), "别的会话启动应跳过搬运并留日志");
  assert.ok(!log1.includes("turn/start promote sid=s-main-acc"), "别的会话启动时不应提前转正 A 的半截文本");
  handlers.get("session/event")(a, { type: "turn/start", data: {} });
  const log2 = readFileSync(join(dir, "log.txt"), "utf8");
  assert.ok(log2.includes("turn/start promote sid=s-main-acc"), "A 自己的 turn/start 仍要转正 A 的累积文本");
});

test("待办段核对：上一轮回复已列待办，本轮开头句未列也放行（2026-12-17）", async () => {
  const todoReplyFile = join(tmpdir(), `opsconv-todo-reply-prev-${process.pid}.json`);
  writeFileSync(
    todoReplyFile,
    JSON.stringify({ ts: new Date().toISOString(), reported: [{ id: "verify-x", status: "ASK" }] }),
    "utf8",
  );
  const { handlers, indexPath } = await loadPlugin({
    todoReplyGate: true,
    todoReplyFile,
    todoReplyMaxAgeMs: 30 * 60 * 1000,
  });
  const s = session("s-todo-prev-has");
  await enterTurn(handlers, s, "上一轮");
  captureAssistant(handlers, s, "## 待办\n- verify-x（ASK）");
  endTurn(handlers, s);
  await enterTurn(handlers, s, "新回合");
  markRead(handlers, s, indexPath);
  captureAssistant(handlers, s, "先看一下现场");
  const res = await tryTool(handlers, s, "write");
  assert.equal(res.kind, "allow", "上一轮回复已列待办，本轮开头句不必重复待办段");
});

test("待办段核对：生产里中间步的空 messages 视为中间步（2026-12-17）", async () => {
  const todoReplyFile = join(tmpdir(), `opsconv-todo-reply-empty-${process.pid}.json`);
  writeFileSync(
    todoReplyFile,
    JSON.stringify({ ts: new Date().toISOString(), reported: [{ id: "verify-x", status: "ASK" }] }),
    "utf8",
  );
  const { handlers, indexPath } = await loadPlugin({
    todoReplyGate: true,
    todoReplyFile,
    todoReplyMaxAgeMs: 30 * 60 * 1000,
  });
  const s = session("s-todo-empty-step");
  await enterTurn(handlers, s, "开始");
  markRead(handlers, s, indexPath);
  captureAssistant(handlers, s, "中间进度，没写待办段");
  await handlers.get("agent/pre-step")(
    { agent: { session: s }, messages: [] },
    async () => ({ kind: "enter", messages: [] }),
  );
  const res = await tryTool(handlers, s, "write");
  assert.equal(res.kind, "allow", "中间步的空 messages 不该被待办段核对拦");
});

// ---- 预规划门：七段 + planGatePaths + 计数（2026-12-19） ----

test("预规划门：PLAN 必须七段（六段不放行）", async () => {
  const { handlers, indexPath, dir } = await loadPlugin({ planGate: true });
  const ws = join(dir, "ws-plan6");
  mkdirSync(join(ws, "_tasks"), { recursive: true });
  writeFileSync(join(ws, "_tasks", "PLAN.md"), planText(6), "utf8");
  const s = planSession("s-plan6", ws);
  markRead(handlers, s, indexPath);
  for (let i = 0; i < 4; i++) recordWrite(handlers, s, "write", { file_path: join(ws, `f${i}.txt`) });
  const res = await tryTool(handlers, s, "write", { file_path: join(ws, "f9.txt") });
  assert.equal(res.kind, "deny");
  assert.ok(res.reason.includes("七段"), res.reason);
});

test("预规划门：七段 PLAN 放行", async () => {
  const { handlers, indexPath, dir } = await loadPlugin({ planGate: true });
  const ws = join(dir, "ws-plan7");
  mkdirSync(join(ws, "_tasks"), { recursive: true });
  writeFileSync(join(ws, "_tasks", "PLAN.md"), planText(7), "utf8");
  const s = planSession("s-plan7", ws);
  markRead(handlers, s, indexPath);
  for (let i = 0; i < 4; i++) recordWrite(handlers, s, "write", { file_path: join(ws, `f${i}.txt`) });
  const res = await tryTool(handlers, s, "write", { file_path: join(ws, "f9.txt") });
  assert.equal(res.kind, "allow", res.reason);
});

test("预规划门：命中 planGatePaths 时未到阈值也要 PLAN", async () => {
  const { handlers, indexPath, dir } = await loadPlugin({
    planGate: true,
    planGatePaths: ["dsh-ops-conventions/.*\\.mjs"],
  });
  const ws = join(dir, "ws-paths");
  mkdirSync(join(ws, "_tasks"), { recursive: true });
  const s = planSession("s-plan-paths", ws);
  markRead(handlers, s, indexPath);
  const writeRes = await tryTool(handlers, s, "write", { file_path: join(ws, "dsh-ops-conventions", "index.mjs") });
  assert.equal(writeRes.kind, "deny");
  assert.ok(writeRes.reason.includes("预规划"), writeRes.reason);
  const opsRes = await tryTool(handlers, s, "ops_write", { path: join(ws, "dsh-ops-conventions", "rule.mjs") });
  assert.equal(opsRes.kind, "deny");
  const shellRes = await tryTool(handlers, s, "pwsh", {
    command: `Set-Content -Path "${join(ws, "dsh-ops-conventions", "narrow.mjs")}" -Value x`,
  });
  assert.equal(shellRes.kind, "deny");
});

test("预规划门：ops_write 与 shell 写计入写入累计", async () => {
  const { handlers, indexPath, dir } = await loadPlugin({ planGate: true });
  const ws = join(dir, "ws-count");
  mkdirSync(join(ws, "_tasks"), { recursive: true });
  const sOps = planSession("s-plan-opswrite", ws);
  markRead(handlers, sOps, indexPath);
  for (let i = 0; i < 4; i++) recordWrite(handlers, sOps, "ops_write", { path: join(ws, `o${i}.txt`) });
  const resOps = await tryTool(handlers, sOps, "write", { file_path: join(ws, "after-opswrite.txt") });
  assert.equal(resOps.kind, "deny");
  assert.ok(resOps.reason.includes("预规划"), resOps.reason);

  const sShell = planSession("s-plan-shell", ws);
  markRead(handlers, sShell, indexPath);
  for (let i = 0; i < 4; i++) {
    recordWrite(handlers, sShell, "pwsh", {
      command: `Set-Content -Path "${join(ws, `s${i}.txt`)}" -Value x`,
    });
  }
  const resShell = await tryTool(handlers, sShell, "write", { file_path: join(ws, "after-shell.txt") });
  assert.equal(resShell.kind, "deny");
  assert.ok(resShell.reason.includes("预规划"), resShell.reason);
});

test("预规划门：只读命令不触发 planGatePaths；shell 写 PLAN.md 本身放行", async () => {
  const { handlers, indexPath, dir } = await loadPlugin({
    planGate: true,
    planGatePaths: ["dsh-ops-conventions/.*\\.mjs"],
  });
  const ws = join(dir, "ws-paths-readonly");
  mkdirSync(join(ws, "_tasks"), { recursive: true });
  const s = planSession("s-plan-paths-ro", ws);
  markRead(handlers, s, indexPath);
  const readRes = await tryTool(handlers, s, "pwsh", {
    command: `Get-Content "${join(ws, "dsh-ops-conventions", "index.mjs")}"`,
  });
  assert.equal(readRes.kind, "allow", readRes.reason);

  const s2 = planSession("s-plan-shell-plan", ws);
  markRead(handlers, s2, indexPath);
  for (let i = 0; i < 4; i++) {
    recordWrite(handlers, s2, "pwsh", {
      command: `Set-Content -Path "${join(ws, `p${i}.txt`)}" -Value x`,
    });
  }
  const planRes = await tryTool(handlers, s2, "pwsh", {
    command: `Set-Content -Path "${join(ws, "_tasks", "PLAN.md")}" -Value x`,
  });
  assert.equal(planRes.kind, "allow", planRes.reason);
});

function planText(n) {
  let out = "";
  for (let i = 1; i <= n; i++) out += `## ${i}. s${i}\n`;
  return out;
}

function planSession(id, workspace) {
  return { id, cwd: workspace };
}

function recordWrite(handlers, sess, name, args) {
  handlers.get("tools/result")({ name, arguments: args, agent: { session: sess } }, { isError: false });
}

test("模型交互策略：同模型同哈希只注入一次，换模型或改策略文件后重注入", async () => {
  const { dir, handlers } = await loadPlugin();
  const strategyFile = join(dir, "skills", "model-interaction-strategies.md");
  writeFileSync(strategyFile, "## 默认\n默认保守策略\n\n## deepseek-flash\nFlash 交互策略\n", "utf8");
  const s = session("ms1");
  let current = { provider: "deepseek-official", model: "deepseek-flash" };
  const agent = { session: s, model: { current: () => current } };
  const run = async () => {
    const decision = { kind: "enter", messages: [{ role: "user", content: "你好" }] };
    const r = await handlers.get("agent/pre-step")({ agent, messages: decision.messages }, async () => decision);
    return r.messages.filter((m) => JSON.stringify(m).includes("模型交互策略"));
  };
  let got = await run();
  assert.equal(got.length, 1);
  assert.match(JSON.stringify(got[0]), /Flash 交互策略/);
  got = await run();
  assert.equal(got.length, 0, "same model/hash must not inject again");
  current = { provider: "deepseek-official", model: "some-new-model" };
  got = await run();
  assert.equal(got.length, 1);
  assert.match(JSON.stringify(got[0]), /默认保守策略/);
  current = { provider: "deepseek-official", model: "deepseek-flash" };
  got = await run();
  assert.match(JSON.stringify(got[0]), /Flash 交互策略/);
  writeFileSync(strategyFile, "## 默认\n默认保守策略 v2\n\n## deepseek-flash\nFlash 交互策略 v2\n", "utf8");
  got = await run();
  assert.match(JSON.stringify(got[0]), /Flash 交互策略 v2/);
});
