import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { readExternalConfig, resolveFeatures } from "./config.mjs";
import {
  DEFAULT_BLOCKED_TOOLS,
  compactionHintText,
  compactionWarnText,
  compactionStats,
  denyReason,
  isBlockedTool,
  buildStructGates,
  isCheckerCommandSafe,
  isStructCheckerCarrier,
  isIndexRead,
  isShellWrite,
  isTodoCheck,
  isTodoRead,
  readJsonFile,
  gateMarkPath,
  normalizeGateMarks,
  mergeGateMarks,
  selectGateMarkFilesToDelete,
  structCheckIds,
  structGatesFor,
  isWriteTool,
  isWriteOrExecTool,
  normalizeWriteWhitelist,
  isWritePathAllowed,
  planFileFor,
  buildPlanGatePaths,
  planPathHit,
  commandWritesPlan,
  prepareWriteContent,
  preserveWriteEol,
  normalizeDenyWritePaths,
  rawWritePathsFrom,
  rawWriteHit,
  buildBareDenyRules,
  bareDenyHit,
  needsGuard,
  normalizeSessionId,
  projectionFileCandidates,
  lastUserText,
  pickAssistantText,
  isSummaryLike,
  betterAssistantText,
  todoReplyMisses,
  habitCandidate,
  habitRow,
  correctiveSignal,
  maintHintText,
  signalSummary,
  signalHintText,
  readVersion,
  reminderText,
  liveStatusText,
  statusSummary,
  staleClaimVersions,
  checkReply,
  checkReplyTime,
  trimLogIfBig,
  bellIntegrity,
  resolveLogFile,
  resolveSkillsDir,
  shouldInject,
  skillsDirCandidates,
  pickReviewText,
  pickPrevReply,
  isGuardDenyMessage,
  sameSessionId,
  parseModelStrategies,
  pickModelStrategy,
  normalizeModelChain,
  normalizeModelChainCodes,
  nextModelInChain,
  isModelChainError,
} from "./rule.mjs";

export const name = "dsh-ops-conventions";
export const inject = ["agents", "tools"];

// 组件拆分（2026-12-30，2027-01-01 加 model-chain，同日 exec-tools 拆为 ops-run / ops-write）：
// 同一个包按子路径导出 7 个可独立开关的入口
// （bell / write-gates / reply-gates / ops-run / ops-write / observability / model-chain）；
// 本文件既是共享核心（配置解析、共享状态、全部注册逻辑），也是旧的「一次全装」根入口。
// 根入口 apply() 等价于把 7 个组件同时挂载，供既有测试与手工直接挂根入口的场景继续使用。
export const COMPONENTS = ["bell", "write-gates", "reply-gates", "ops-run", "ops-write", "observability", "model-chain"];

// 跨组件共享的运行时状态：同一套部署（以 logFile 为键）内的多个组件入口
// 会各自调用 applyComponent，但必须看到同一份会话标记/缓存/延迟注入状态。
// 挂在 globalThis 上（Symbol.for），即使包被两处加载也共享；按 logFile 隔离不同部署与测试。
const SHARED_STATE = Symbol.for("dsh.opsConventions.sharedState");
function getSharedState(logFile) {
  const g = globalThis;
  if (!g[SHARED_STATE]) g[SHARED_STATE] = { deployments: new Map() };
  const deployments = g[SHARED_STATE].deployments;
  let s = deployments.get(logFile);
  if (!s) {
    s = {
      components: new Map(), // 组件名 -> 活跃实例数（用同一个 logFile 视为同一套部署）
      gateMarks: { cache: new Map(), pruned: false },
      delivered: new Map(),
      modelStrategyDelivered: new Map(),
      compactionSeen: new Map(),
      compactWarnSeen: new Map(),
      projectionCache: new Map(),
      lastAsstBySid: new Map(),
      prevReplyBySid: new Map(),
      prevReplyGlobal: "",
      lastAccSid: "",
      staleWarnedBySid: new Map(),
      lastReplyIntermediate: new Map(),
      replyViolationGlobal: null,
      replyTimeBlockedGlobal: new Set(),
      replyWarnedBySid: new Map(),
      habitSeen: new Map(), // habitInbox 文件 -> (sid -> 上一条候选文本)
      seenEvents: new WeakSet(), // 同一 session/event 只处理一次（多个组件各注册了一份监听）
      eventShapeCount: 0,
      globalReadIndex: false,
      globalReadTodo: false,
      globalStructChecked: {},
      globalMaintSeen: 0,
      globalStatusSent: false,
      globalTodoChecked: false,
      globalPlanFiles: new Set(),
      globalPlanDirs: new Set(),
      globalPlanShellWrites: 0,
      checks: { dirty: false, timer: null, lastRun: 0 },
      configLogged: false,
      loadedLogged: false,
      selftestDone: false,
    };
    deployments.set(logFile, s);
  }
  return s;
}

function existsSyncSafe(p) {
  try {
    return existsSync(p);
  } catch {
    return false;
  }
}

/**
 * 让"操作约定"在动手前确定性出现（不依赖记忆召回的运气）：
 *  - 每会话每版本注入一次；VERSION 变了，下一轮就注入（不看轮次类型，闲聊轮也算）
 *  - 硬拦截（enforce，默认开）：操作类轮次里，本会话还没 read INDEX.md 时拒绝写类工具
 * 配置（可选，全部有默认值，发行版开箱即用）：
 *  - skillsDir:     约定技能目录（默认 $DSH_OPS_CONVENTIONS_DIR 或包自带 skills/）
 *  - logFile:       注入日志（默认 $DSH_OPS_CONVENTIONS_LOG 或 ~/.dsh/ops-conventions/ops-conventions.log）
 *  - enforce:       是否启用硬拦截（默认 true；false = 只注入门铃）
 *  - blockedTools:  拦截的写类工具名（默认 write/edit/multi_edit/apply_patch/notebook_edit）
 *  - bellExtra:     追加到门铃末尾的自定义文本（默认无）
 *  - bellExtraFile: 可选：个人补充规则文件路径；每次注入现读（改文件不必重启）
 *  - todoFile:      可选：待办镜像文件；配置后写操作还要求先跑 todoCheckCmd（默认关闭）
 *  - todoCheckCmd:  可选：待办校验器命令（用于拒绝时直接给出可执行命令）
 *  - maintReport:   可选：维护报告路径；有 Issues 时自动摘要注入（默认关闭）
 *  - structGates:   可选：结构门数组 [{id, pathRe, checkRe, checker}]（默认关闭）
 */
export function apply(ctx, config = {}) {
  return applyComponent(ctx, config, "all");
}

export function applyComponent(ctx, config = {}, component = "all") {
  const activeComponents = component === "all" ? COMPONENTS : [component];
  const has = (c) => activeComponents.includes(c);
  const runBell = has("bell");
  const runWriteGates = has("write-gates");
  const runReplyGates = has("reply-gates");
  // 2027-01-01：exec-tools 拆为两个组件，组件行开关直接决定对应工具是否注册（不再用行内窄/写开关二次控制）。
  const runOpsRun = has("ops-run");
  const runOpsWrite = has("ops-write");
  const runObservability = has("observability");
  const runModelChain = has("model-chain");
  // B 方案（2026-11-20）：配置外置——路径类键放插件自己的 JSON，YAML 只留开关。
  // YAML 显式键优先；文件读不到/解析失败则完全按 YAML 跑（fail-open，行为不变）。
  const external = readExternalConfig(config, readJsonFile);
  if (external.config) config = external.config;
  // 功能开关表（2026-11-21）：一处看全、一处关；只能减不能加（见 config.mjs 的 resolveFeatures）
  const feat = resolveFeatures(config);
  const skillsDir = resolveSkillsDir(config);
  const logFile = resolveLogFile(config);
  const shared = getSharedState(logFile);
  const componentActive = (c) => (shared.components.get(c) || 0) > 0;
  // 门禁标记落盘（2026-11-20）：勾按 session id 存在 logFile 同级的 gate-marks 目录，
  // 会话上下文被替换后仍能沿用；写失败就只留内存（宁可多拦一次，不误放行）。
  const gateMarksDir = join(dirname(logFile), "gate-marks");
  const gateMarksCache = shared.gateMarks.cache;
  function loadGateMarks(sid) {
    if (gateMarksCache.has(sid)) return gateMarksCache.get(sid);
    let marks = normalizeGateMarks({});
    if (sid && sid !== "default") {
      try {
        marks = normalizeGateMarks(readJsonFile(gateMarkPath(gateMarksDir, sid)));
      } catch {
        marks = normalizeGateMarks({});
      }
    }
    gateMarksCache.set(sid, marks);
    return marks;
  }
  function saveGateMarks(sid, patch) {
    const next = mergeGateMarks(loadGateMarks(sid), patch);
    gateMarksCache.set(sid, next);
    if (!sid || sid === "default") return next;
    try {
      mkdirSync(gateMarksDir, { recursive: true });
      writeFileSync(gateMarkPath(gateMarksDir, sid), JSON.stringify(next), "utf8");
      pruneGateMarksOnce();
    } catch {
      /* 落盘失败：保留内存标记，不改变判定 */
    }
    return next;
  }
  // 清理只在进程内做一次：过期（默认 14 天）与超量（默认保留最新 200 个）都删。
  function pruneGateMarksOnce() {
    if (shared.gateMarks.pruned) return;
    shared.gateMarks.pruned = true;
    try {
      const entries = [];
      for (const name of readdirSync(gateMarksDir)) {
        if (!/^gate-.*\.json$/.test(name)) continue;
        try {
          entries.push({ file: name, mtimeMs: statSync(join(gateMarksDir, name)).mtimeMs });
        } catch {
          /* 单个文件读不到就跳过 */
        }
      }
      const doomed = selectGateMarkFilesToDelete(entries, { maxAgeMs: 14 * 86_400_000, maxFiles: 200 });
      for (const name of doomed) {
        try {
          unlinkSync(join(gateMarksDir, name));
        } catch {
          /* 忽略 */
        }
      }
      if (doomed.length) log(`gate-marks pruned=${doomed.length} total=${entries.length}`);
    } catch {
      /* 目录不存在等：忽略 */
    }
  }
  if (external.file && !shared.configLogged) {
    shared.configLogged = true;
    log(
      external.error
        ? `config file unreadable ${external.file} error=${external.error} (using YAML only)`
        : `config file=${external.file} keys=${Object.keys(external.config ?? {}).length}` +
            ` yamlOverrides=${external.overrides.length ? external.overrides.join(",") : "-"}`,
    );
  }
  const indexPath = join(skillsDir, "INDEX.md");
  const versionFile = join(skillsDir, "VERSION");
  const modelStrategyFile = join(skillsDir, "model-interaction-strategies.md");
  // 可选：待办镜像（默认不启用；配置 todoFile 才参与硬拦截）
  const todoFile = feat.todoGate && typeof config.todoFile === "string" ? config.todoFile : "";
  const maintReport = feat.maintHint && typeof config.maintReport === "string" ? config.maintReport : "";
  const signalsFile = feat.signals && typeof config.signalsFile === "string" ? config.signalsFile : "";
  const signalsHint = typeof config.signalsHint === "string" ? config.signalsHint : "";
  const bellExtra = typeof config.bellExtra === "string" ? config.bellExtra : "";
  // 可选：个人补充规则文件（每次注入时现读，改文件不用重启；文件不存在则回退 bellExtra）
  const bellExtraFile = typeof config.bellExtraFile === "string" ? config.bellExtraFile : "";
  function readBellExtra() {
    if (bellExtraFile) {
      try {
        const t = readFileSync(bellExtraFile, "utf8").trim();
        if (t) return t;
      } catch {
        /* 读不到就回退 */
      }
    }
    return bellExtra;
  }
  const structGates = feat.structGate ? buildStructGates(config) : [];
  const writeWhitelist = normalizeWriteWhitelist(config.writeWhitelist);
  const narrowConfigFile = typeof config.narrowConfigFile === "string" ? config.narrowConfigFile : "";
  // 裸写禁区（2026-11-21，A2）：这几个文件只走 ops_write / ops_run 固定入口。
  // 候选路径只看配置；是否真正生效仍由 ops-write 组件在运行时判定。
  // ops-write 只在 writeWhitelist 非空时注册 ops_write，所以空名单不启用，避免把人锁死。
  const denyRawWritePaths =
    feat.rawWriteGate && writeWhitelist.length > 0 ? rawWritePathsFrom(config) : [];
  const denyRawWriteHint = typeof config.denyRawWriteHint === "string" ? config.denyRawWriteHint.trim() : "";
  // 裸调用拦截（2026-11-21，B）：这些命令只能走 ops_run；实际是否生效由 ops-run 组件在运行时判定。
  // ops-run 只在 narrowConfigFile 非空时注册 ops_run，所以没配白名单文件不启用，避免把人锁死。
  const bareDenyRules = feat.bareCommandGate && narrowConfigFile.trim() ? buildBareDenyRules(config) : [];
  if (runWriteGates && feat.bareCommandGate) {
    log(
      bareDenyRules.length
        ? `bare-deny gate: rules=${bareDenyRules.length}`
        : "bare-deny gate: idle (narrowConfigFile not configured)",
    );
  }
  if (runWriteGates && feat.rawWriteGate) {
    log(
      denyRawWritePaths.length
        ? `raw-write gate: paths=${denyRawWritePaths.length}`
        : "raw-write gate: idle (writeWhitelist empty)",
    );
  }
  // 大任务预规划门（2026-11-04）：累计写入不同文件/目录到阈值后，要求存在六段 PLAN.md
  const planGate = feat.planGate;
  const planGateAfterFiles = Number(config.planGateAfterFiles) > 0 ? Number(config.planGateAfterFiles) : 4;
  const planGateAfterDirs = Number(config.planGateAfterDirs) > 0 ? Number(config.planGateAfterDirs) : 3;
  const planFileCfg = typeof config.planFile === "string" ? config.planFile : "";
  const FILE_EDIT_TOOLS = new Set(["write", "edit", "multi_edit", "apply_patch", "notebook_edit"]);
  const planGatePaths = planGate ? buildPlanGatePaths(config) : [];
  const PLAN_FILES = Symbol.for("dsh.opsConventions.planFiles");
  const PLAN_DIRS = Symbol.for("dsh.opsConventions.planDirs");
  const PLAN_SHELL = Symbol.for("dsh.opsConventions.planShellWrites");
  const normPath = (p) => String(p).replace(/\//g, "\\").toLowerCase();
  // 2026-11-22: resolve the caller workspace locally - index.mjs gets copied to a temp
  // directory by the tests, so importing ./narrow.mjs here would fail to resolve.
  const workspaceOf = (exec) => {
    const pick = (v) => (typeof v === "string" && v.trim() ? v.trim() : "");
    const s = exec?.agent?.session;
    const a = exec?.agent;
    return (
      pick(s?.cwd) ||
      pick(s?.header?.cwd) ||
      pick(s?.meta?.cwd) ||
      pick(s?.workspace?.path) ||
      pick(s?.workspacePath) ||
      pick(s?.workspaceDir) ||
      pick(a?.cwd) ||
      pick(a?.workspace?.path) ||
      ""
    );
  };
  const isPlanTarget = (p, target = planFileCfg) => !!p && !!target && normPath(p) === normPath(target);
  const writeTarget = (exec) => {
    const a = exec?.arguments || {};
    const p = a.path ?? a.file_path ?? a.filePath ?? a.notebook_path ?? a.target_file;
    if (typeof p === "string") return p;
    if (Array.isArray(a.paths) && typeof a.paths[0] === "string") return a.paths[0];
    if (Array.isArray(a.edits)) {
      const e = a.edits.find((x) => x && (x.path || x.file_path));
      if (e) return e.path || e.file_path;
    }
    return "";
  };
  const planSectionsOk = (target = planFileCfg) => {
    try {
      const txt = readFileSync(target, "utf8");
      return (txt.match(/^##\s*[1-7]\./gm) || []).length >= 7;
    } catch {
      return false;
    }
  };
  // 可选：现场状态行 / 版本引用核对（默认关闭；需要的文件路径一律由配置传入）
  const statusEnabled = feat.statusLine;
  const statusTodoJson = typeof config.statusTodoJson === "string" ? config.statusTodoJson : "";
  const hostVersionFile = typeof config.hostVersionFile === "string" ? config.hostVersionFile : "";
  const asarCandidates = Array.isArray(config.asarCandidates) ? config.asarCandidates : [];
  const versionWarning = feat.versionWarn;
  const versionWarnFile = typeof config.versionWarnFile === "string" ? config.versionWarnFile : "";
  const installedProfileDirs = Array.isArray(config.installedProfileDirs) ? config.installedProfileDirs : [];
  const narrowRoot = typeof config.narrowRoot === "string" ? config.narrowRoot : "";
  let narrowMod = null;
  async function getNarrow() {
    if (narrowMod) return narrowMod;
    try {
      narrowMod = await import("./narrow.mjs");
    } catch (err) {
      log(`narrow module unavailable: ${err?.message ?? String(err)}`);
      narrowMod = null;
    }
    return narrowMod;
  }
  // 每次调用现读白名单：改 tools-run.json 不用重启（配合守卫做会话/工作区授权）
  function loadNarrowScripts(mod) {
    let raw;
    try {
      raw = readJsonFile(narrowConfigFile);
    } catch (err) {
      return { scripts: new Map(), errors: [`读取 ${narrowConfigFile} 失败: ${err?.message ?? String(err)}`] };
    }
    return mod.parseNarrowConfig(raw, { rootDir: narrowRoot });
  }
  const todoLastFile = typeof config.todoLastFile === "string" ? config.todoLastFile : "";
  const memoryDir = typeof config.memoryDir === "string" ? config.memoryDir : "";
  // 可选：回复合规扫描（规则由个人配置提供；命中在下一轮注入警告 + 落文件）
  const replyChecks = feat.replyCheck && Array.isArray(config.replyChecks) ? config.replyChecks : [];
  const replyWarnFile =
    typeof config.replyWarnFile === "string" && config.replyWarnFile ? config.replyWarnFile : versionWarnFile;
  // 可选：把回复违规升级为门禁（只拦写类工具，最多罚 1 轮，避免死锁）
  const replyCheckBlock = config.replyCheckBlock === true;
  // 可选：待办段核对门（2026-11-21）——todo_check.ps1 落 todo_last.json；
  // 上一条回复的「## 待办」段漏了其中的 OPEN/ASK 条目 → 拒绝本次写类工具。
  // 只认新鲜快照（默认 30 分钟），避免拿旧清单判人；未配置 todoReplyFile 则不启用。
  const todoReplyGate = config.todoReplyGate === true;
  const todoReplyFile = typeof config.todoReplyFile === "string" ? config.todoReplyFile : "";
  const todoReplyMaxAgeMs = Number.isFinite(Number(config.todoReplyMaxAgeMs))
    ? Number(config.todoReplyMaxAgeMs)
    : 30 * 60 * 1000;
  // 可选：检查回复里最后一个 @HH:mm 是否本轮（超时/未来即违规）
  const replyTimeCheck =
    config.replyTimeCheck && typeof config.replyTimeCheck === "object" ? config.replyTimeCheck : null;
  const projectionDir =
    config.sessionCacheDir ??
    process.env.DSH_SESSION_CACHE_DIR ??
    join(homedir(), ".dsh", "storages", "session_projcache", "sessions");

  /** 找到本会话的投影缓存文件（session-<uuid>.json；sid 可能自带 session- 前缀） */
  function projectionPath(sid) {
    if (!sid || sid === "default") return null;
    const base = normalizeSessionId(sid);
    if (!base) return null;
    for (const name of projectionFileCandidates(sid)) {
      const p = join(projectionDir, name);
      if (existsSyncSafe(p)) return p;
    }
    try {
      const hit = readdirSync(projectionDir).find(
        (f) =>
          f.endsWith(".json") &&
          (f.startsWith(`session-${base}`) || f.startsWith(base)),
      );
      if (hit) return join(projectionDir, hit);
    } catch {
      /* 目录不存在或读不了：安静降级 */
    }
    return null;
  }

  /** 读压缩统计（按 mtime+size 缓存，避免每轮都解析大 JSON） */
  function readCompactionStats(sid) {
    try {
      const path = projectionPath(sid);
      if (!path) return null;
      const st = statSync(path);
      const cached = shared.projectionCache.get(path);
      if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) return cached.stats;
      const stats = compactionStats(readJsonFile(path));
      shared.projectionCache.set(path, { mtimeMs: st.mtimeMs, size: st.size, stats });
      return stats;
    } catch (err) {
      log(`compaction read error: ${err?.message ?? String(err)}`);
      return null;
    }
  }

  const enforce = feat.indexGate;
  const blockedTools =
    Array.isArray(config.blockedTools) && config.blockedTools.length > 0
      ? config.blockedTools
      : DEFAULT_BLOCKED_TOOLS;
  const todoCheckCmd = typeof config.todoCheckCmd === "string" ? config.todoCheckCmd : "";

  // Append one line to an evidence file, keeping at most 300 lines.
  function appendRotated(file, line, keep = 300) {
    try {
      const prev = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
      const next = [...prev, line].slice(-keep);
      writeFileSync(file, next.join("\n") + "\n", "utf8");
    } catch (e) {
      log(`rotate warn file failed: ${e?.message ?? String(e)}`);
    }
  }

  const SIGNAL_SEEN = Symbol.for("dsh.opsConventions.signalSeen");
  const SIGNAL_SEEN_AT = Symbol.for("dsh.opsConventions.signalSeenAt");
  function fmtSignalMsg(v) {
    if (v === null || v === undefined) return "";
    if (typeof v === "string") return v;
    if (typeof v.message === "string" && v.message) return v.message;
    try { return JSON.stringify(v); } catch { return String(v); }
  }

  function appendSignal(kind, sid, tool, msg) {
    if (!signalsFile) return;
    try {
      appendFileSync(signalsFile, `${new Date().toISOString()}  kind=${kind}  sid=${sid || ""}  tool=${tool || ""}  msg=${String(msg || "").replace(/\s+/g, " ").slice(0, 160)}\n`, "utf8");
      // keep the file small: trim to the last 200 lines once it passes 256 KB
      try {
        if (statSync(signalsFile).size > 262144) {
          const keep = readFileSync(signalsFile, "utf8").split("\n").filter(Boolean).slice(-200);
          writeFileSync(signalsFile, keep.join("\n") + "\n", "utf8");
        }
      } catch {}
    } catch {}
  }

  function log(line) {
    try {
      mkdirSync(dirname(logFile), { recursive: true });
      appendFileSync(logFile, `${new Date().toISOString()}  ${line}\n`, "utf8");
      // 2026-12-19：日志超 10MB 就自动裁到最近 2000 行（以前只报警不轮转，要手动处理）
      trimLogIfBig(logFile);
    } catch {
      /* 日志失败不影响主流程 */
    }
  }

  // 常驻检查刷新（2026-11-11）：每轮开始跑一次 -Turbo（<1s）；写/执行后 10 秒 debounce 加速。
  const checksRunner = typeof config.checksRunner === "string" ? config.checksRunner : "D:\\software\\ToolsUse\\_tools\\checks\\run_turbo.ps1";
  // 2026-11-10：状态文件默认放会话 %TEMP%（宿主与子进程共用同一 TEMP），避免子进程写工具区被沙箱拒绝；
  // 需要回工具区可用 profile 配置 checksState 覆盖。
  const checksState = typeof config.checksState === "string" ? config.checksState : join(process.env.TEMP || homedir(), "ops-checks-last.json");
  // 异步刷新：起 run_turbo.ps1 后立即返回，不阻塞轮次；状态行读它写的 JSON。
  // 2026-11-10 修复：宿主（打包应用）的 PATH 可能不含 WindowsPowerShell 目录，
  // 只写 "powershell.exe" 会异步 ENOENT，而旧代码没有 error 监听 → 刷新永远不落盘且日志只留 scheduled。
  const checksShell = process.env.SystemRoot
    ? join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    : "powershell.exe";
  function runChecksFast(reason) {
    shared.checks.dirty = false;
    if (shared.checks.timer) { clearTimeout(shared.checks.timer); shared.checks.timer = null; }
    shared.checks.lastRun = Date.now();
    try {
      // detached:true 的子进程在本机宿主环境里会被立刻回收（实测 350ms exit 0、脚本不执行），
      // 改成普通子进程 + unref，让它跑完（约 3 秒）。
      const child = spawn(checksShell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", checksRunner, "-StateFile", checksState], { stdio: "ignore" });
      child.on("error", (e) => log(`checks refresh error: ${e?.message ?? String(e)} shell=${checksShell} runner=${checksRunner}`));
      child.on("exit", (code, sig) => log(`checks refresh exit: code=${code} sig=${sig ?? ""} runner=${checksRunner}`));
      if (child.unref) child.unref();
      log(`checks refresh scheduled: ${reason}`);
    } catch (e) {
      log(`checks refresh error: ${e?.message ?? String(e)}`);
    }
  }
  function markChecksDirty(tool) {
    shared.checks.dirty = true;
    if (shared.checks.timer) clearTimeout(shared.checks.timer);
    shared.checks.timer = setTimeout(() => runChecksFast("debounce:" + String(tool || "")), 10000);
    if (shared.checks.timer.unref) shared.checks.timer.unref();
  }
  // 习惯收件箱（2026-11-11）：用户消息含纠正/追问信号时，自动落一条待处理记录。
  // 触发点：session/event 的 user/message（日志已实证存在）；处理点：收尾 habit_inbox.ps1 -Check。
  const habitInbox = join(dirname(logFile), "habit_inbox.jsonl");
  function captureHabit(sid, role, type, text) {
    try {
      const userish = /user/i.test(String(role || "")) || /user\/message/i.test(String(type || ""));
      if (userish) {
        log(`habit see: role=${role} type=${type} len=${String(text || "").length} marker=${correctiveSignal(text)}`);
      }
      const cand = habitCandidate(role, type, text);
      if (!cand) return;
      let habitSeen = shared.habitSeen.get(habitInbox);
      if (!habitSeen) {
        habitSeen = new Map();
        shared.habitSeen.set(habitInbox, habitSeen);
      }
      const last = habitSeen.get(sid);
      if (last === cand) return;
      habitSeen.set(sid, cand);
      const row = {
        ts: new Date().toISOString(),
        session: String(sid || ""),
        role: String(role || ""),
        type: String(type || ""),
        marker: correctiveSignal(cand),
        text: cand,
      };
      mkdirSync(dirname(habitInbox), { recursive: true });
      appendFileSync(habitInbox, JSON.stringify(row) + "\n", "utf8");
      log(`habit inbox: marker=${row.marker} session=${row.session} head=${JSON.stringify(cand.slice(0, 40))}`);
    } catch (e) {
      log(`habit inbox error: ${e?.message ?? String(e)}`);
    }
  }

  // 加载自检（2026-11-11）：不依赖用户发消息，起进程就能证明“判据→落行”链路是否通。
  const habitSelftestFile = join(dirname(logFile), "habit_selftest.jsonl");
  if (config.habitSelfTest !== false && !shared.selftestDone) {
    shared.selftestDone = true;
    try {
      const row = habitRow("selftest", "user", "user/message", "为什么自检触发？");
      if (!row) {
        log("habit selftest: fail (no row)");
      } else {
        mkdirSync(dirname(habitSelftestFile), { recursive: true });
        appendFileSync(habitSelftestFile, JSON.stringify(row) + "\n", "utf8");
        log(`habit selftest: ok marker=${row.marker} file=${habitSelftestFile}`);
      }
    } catch (e) {
      log(`habit selftest: error ${e?.message ?? String(e)}`);
    }
  }

  // 总开关：enabled=false 时保持加载但不注册任何钩子（零注入、零拦截、零扫描）
  if (config.enabled === false) {
    log("plugin disabled by config.enabled=false (no hooks registered)");
    return;
  }

  // 组件活跃登记：同一套部署（同 logFile）内，依赖其它组件的门禁（裸写/裸调用门依赖
  // ops-run / ops-write 提供 ops_run / ops_status / ops_write；replyCheckBlock 依赖 reply-gates 产出违规记录）
  // 在运行时按实际挂载情况判定；组件被关掉时通过 ctx.effect 的清理函数注销。
  for (const c of activeComponents) shared.components.set(c, (shared.components.get(c) || 0) + 1);
  try {
    if (typeof ctx.effect === "function") {
      ctx.effect(() => () => {
        for (const c of activeComponents) {
          const n = (shared.components.get(c) || 0) - 1;
          if (n > 0) shared.components.set(c, n);
          else shared.components.delete(c);
        }
      });
    }
  } catch {
    /* 测试桩等没有 effect 时忽略 */
  }
  if (!shared.loadedLogged) {
    shared.loadedLogged = true;
    try {
      ctx.logger?.info?.("[ops-conventions] loaded");
    } catch {
      /* ignore */
    }
    log(`plugin loaded  skillsDir=${skillsDir}  indexExists=${existsSyncSafe(indexPath)}`);
    log(`skillsDir candidates: ${skillsDirCandidates(config).join(" | ")}`);
  }
  if (runWriteGates) log(`guard loaded  enforce=${enforce}  blocked=${blockedTools.join(",")}`);

  const GATE = Symbol.for("dsh.opsConventions.injectedVersion");
  const MODEL_STRATEGY = Symbol.for("dsh.opsConventions.modelStrategy");
  const READ_INDEX = Symbol.for("dsh.opsConventions.indexRead");
  const READ_TODO = Symbol.for("dsh.opsConventions.todoMirrorRead");
  const TODO_CHECKED = Symbol.for("dsh.opsConventions.todoChecked");
  const STRUCT_CHECKED = Symbol.for("dsh.opsConventions.structChecked");
  const LAST_TEXT = Symbol.for("dsh.opsConventions.lastUserText");
  const LAST_ASST = Symbol.for("dsh.opsConventions.lastAssistantText");
  // 2026-12-16: 每个会话最近一次 pre-step 是不是「中间工具步」（上一条 assistant 带 tool_calls / 最后是 tool 结果）。
  // 待办段核对只查回合最终回复，中间进度句不必带 ## 待办（否则每条进度都被硬拦、被迫重复两段）。
  const REPLY_VIOLATION = Symbol.for("dsh.opsConventions.replyViolation");
  const REPLY_TIME_BLOCKED = Symbol.for("dsh.opsConventions.replyTimeBlocked");

  // 自动换模型（model-chain，2027-01-01）：模型优先级链在配置 modelChain（provider/model/reasoningEffort）。
  // - 新会话（agent/created 的 source=startup，且非子会话）选链首，手动再选会覆盖它；恢复会话不动。
  // - 失败后先 await next() 让 dsh-llm-retry 等下游先决策；下游不重试且是额度/限流错误时才切下一项。
  // - agent.model.select() 从下一个尚未准备的步骤生效，本轮仍以失败结束，不假装能热重发。
  if (runModelChain) {
    // 2027-01-01 设置页：modelChain / modelChainCodes 在 Config schema 里是 .volatile() 字段，
    // Cordis 传给 apply 的是带 get() 的引用；每次事件现读最新值，设置页保存后不用重启插件。
    // 纯数组配置（旧 profile / 单测直接传对象）也兼容。
    const cfgValue = (v) => (v && typeof v === "object" && typeof v.get === "function" ? v.get() : v);
    const readChain = () => normalizeModelChain(cfgValue(config.modelChain));
    const readCodes = () => normalizeModelChainCodes(cfgValue(config.modelChainCodes));
    const selLabel = (s) =>
      `${s.provider}/${s.model}${s.reasoningEffort ? "@" + s.reasoningEffort : ""}`;
    const isSubagentAgent = (agent) => String(agent?.session?.header?.origin ?? "") === "subagent";
    const initialChain = readChain();
    if (!initialChain.length) {
      log("model-chain: chain empty or invalid (listeners active for settings)");
    } else {
      log(
        `model-chain: loaded entries=${initialChain.length} codes=${readCodes().join(",") || "-"} first=${selLabel(initialChain[0])}`,
      );
    }
    // 即使初始链为空也要注册监听：设置页首次填入链后，后续会话/失败立即按新链处理。
    ctx.on("agent/created", (payload = {}) => {
      try {
        const { agent, source } = payload;
        if (source !== "startup") return;
        if (isSubagentAgent(agent)) return;
        if (typeof agent?.model?.select !== "function") return;
        const first = readChain()[0];
        if (!first) return;
        agent.model.select({ ...first });
        log(`model-chain: new session select ${selLabel(first)} session=${agent?.id ?? "?"}`);
      } catch (e) {
        log(`model-chain: new session select error: ${e?.message ?? String(e)}`);
      }
    });
    ctx.on("agent/request-finish", async (payload, next) => {
      const action = await next();
      try {
        if (action?.kind === "retry") return action;
        if (!payload || !isModelChainError(payload.reason, readCodes())) return action;
        const agent = payload.agent;
        if (isSubagentAgent(agent)) return action;
        const cur = typeof agent?.model?.current === "function" ? agent.model.current() : null;
        const nextSel = nextModelInChain(readChain(), cur);
        if (!cur || !nextSel) {
          if (cur) log(`model-chain: no next (${selLabel(cur)})`);
          return action;
        }
        agent.model.select({ ...nextSel });
        log(
          `model-chain: switch ${payload.reason?.failure?.code ?? "?"} session=${agent?.id ?? "?"} ${selLabel(cur)} -> ${selLabel(nextSel)}`,
        );
        return action;
      } catch (e) {
        log(`model-chain: switch error: ${e?.message ?? String(e)}`);
        return action;
      }
    });
  }

  // 在回复产生时缓存最后一条 assistant 文本（pre-step 的 messages 里看不到 assistant，
  // 这里用 session/event 抓，供下一轮版本核对使用）。
  ctx.on("session/event", (session, event) => {
    try {
      // 5 个组件会各自注册这一份监听；同一事件对象只让最先到的处理一次（事件广播同引用）。
      if (event && typeof event === "object") {
        if (shared.seenEvents.has(event)) return;
        shared.seenEvents.add(event);
      }
      const d = event?.data ?? {};
      const sid0 = session?.id ?? "default";
      const pickText = (o) => pickAssistantText(o);
      const role = String(d.role ?? d.message?.role ?? event?.role ?? "");
      const type = String(event?.type ?? "");
      if (shared.eventShapeCount < 5) {
        shared.eventShapeCount++;
        log(`session event: type=${type} role=${role} sid=${sid0} dataKeys=${Object.keys(d).join(",")}`);
      }
      const txt = pickText(d) || pickText(event);
      captureHabit(sid0, role, type, txt);
      if (type === "tool/result") {
        const tool = String(d.tool ?? d.name ?? d.toolName ?? d.call?.tool ?? d.toolName ?? "");
        if (!tool || isWriteOrExecTool(tool)) markChecksDirty(tool || "unknown");
      } else if (type === "turn/end") {
        if (shared.checks.dirty) runChecksFast("turn-end");
      }
      if (type === "turn/start") {
        const done = String(shared.lastAsstBySid.get(sid0) || "");
        if (done.trim()) {
          shared.prevReplyBySid.set(sid0, done);
          shared.prevReplyGlobal = done;
          log(`turn/start promote sid=${sid0} chars=${done.length}`);
        }
        // 2026-12-17: 只有同一会话（容忍 session- 前缀写法差异）才把累积文本转正；
        // 别的会话（并发子代理子会话等）turn/start 不能把本会话正在写的半截文本
        // 当成「上一轮回复」、也不能删本会话的本轮缓存（2026-12-16 实际踩到）。
        if (shared.lastAccSid && shared.lastAccSid !== sid0) {
          if (sameSessionId(shared.lastAccSid, sid0)) {
            const acc = String(shared.lastAsstBySid.get(shared.lastAccSid) || "");
            if (acc.trim()) {
              shared.prevReplyBySid.set(shared.lastAccSid, acc);
              shared.prevReplyGlobal = acc;
              log(`turn/start promote same-session sid=${shared.lastAccSid} from=${sid0} chars=${acc.length}`);
            }
            shared.lastAsstBySid.delete(shared.lastAccSid);
          } else {
            log(`turn/start cross-session skip sid=${sid0} lastAcc=${shared.lastAccSid}`);
          }
        }
        shared.lastAsstBySid.delete(sid0);
      }
      if (txt && (/assistant|agent|model/i.test(role) || /assistant|agent|model|response/i.test(type))) {
        const cur = String(shared.lastAsstBySid.get(sid0) || "");
        const chosen = betterAssistantText(cur, txt);
        if (chosen !== cur) { shared.lastAsstBySid.set(sid0, chosen); shared.lastAccSid = sid0; }
        log(`asst capture: type=${type} role=${role} sid=${sid0} len=${txt.length} kept=${chosen.length} head=${JSON.stringify(txt.slice(0, 40))}${isSummaryLike(txt) ? " (summary-skip)" : ""}`);
      }
    } catch (e) {
      log(`session event capture error: ${e?.message ?? String(e)}`);
    }
  });
  const COMPACT_SEEN = Symbol.for("dsh.opsConventions.shared.compactionSeen");
  const COMPACT_WARN_SEEN = Symbol.for("dsh.opsConventions.shared.compactWarnSeen");
  const MAINT_SEEN = Symbol.for("dsh.opsConventions.maintSeen");
  const STATUS_SENT = Symbol.for("dsh.opsConventions.statusSent");

  ctx.on(
    "agent/pre-step",
    async ({ agent, messages, signal }, next) => {
      const inMessages = messages;
      const decision = await next();
      try {
        if (!decision || decision.kind !== "enter") return decision;
        if (signal?.aborted) return decision;
        const text = lastUserText(decision.messages ?? messages);
        const sess = agent?.session;
        if (sess) sess[LAST_TEXT] = text;

        const version = readVersion(versionFile);
        const sid = agent?.session?.id ?? agent?.id ?? "default";
        const gateHit = sess ? sess[GATE] === version : shared.delivered.get(sid) === version;
        let messages = decision.messages;

        // 2026-12-16: 中间工具步判定（与回复核对同一口径），待办段核对据此跳过中间进度句。
        try {
          const im = inMessages || [];
          const dm = decision.messages || [];
          const isA = (m) => m && (m.role === "assistant" || m.role === "model" || m.type === "assistant");
          const pickA = (arr) => {
            const a = arr.filter(isA);
            return a.length ? a[a.length - 1] : null;
          };
          const prevA = pickA(dm) || pickA(im);
          const lastM = im.length ? im[im.length - 1] : dm.length ? dm[dm.length - 1] : null;
          const lr = String(lastM?.role ?? lastM?.type ?? "");
          const lastIsToolMsg =
            /^(tool|function|tool_result|tool-result)$/i.test(lr) ||
            !!(lastM && (lastM.tool_call_id || lastM.toolCallId));
          const prevToolCalls = !!(
            prevA &&
            ((Array.isArray(prevA.tool_calls) && prevA.tool_calls.length) ||
              (Array.isArray(prevA.toolCalls) && prevA.toolCalls.length) ||
              (Array.isArray(prevA.content) &&
                prevA.content.some((x) => x && ["tool_use", "tool-call", "tool_call"].includes(x.type))))
          );
          // 2026-12-17: 生产里中间步的 pre-step 收到的 messages 是空的（日志 dec=0 in=0），
          // 单看 lastIsToolMsg/prevToolCalls 会判 false；空 messages 直接视为中间步。
          const noNewMessages = im.length === 0 && dm.length === 0;
          shared.lastReplyIntermediate.set(sid, noNewMessages || lastIsToolMsg || prevToolCalls);
        } catch (e) {
          log(`intermediate detect error: ${e?.message ?? String(e)}`);
        }

        if (runBell && !gateHit) {
          if (sess) sess[GATE] = version;
          shared.delivered.set(sid, version);
          // features.bell=false：只关门铃本身（此前会顺手跳过同一 handler 里后面的注入；
          // 拆分后各组独立，不再有这种连带跳过）。
          if (feat.bell) {
            const text2 = reminderText(version, indexPath, { extra: readBellExtra() });
            let injectText = text2;
            const integ = bellIntegrity(fileURLToPath(new URL("./rule.mjs", import.meta.url)), join(skillsDir, "bell_state.json"));
            if (!integ.ok) {
              log(`bell integrity FAIL installed=${String(integ.actual).slice(0, 12)} bound=${String(integ.expected).slice(0, 12)}`);
              injectText = "[门铃完整性告警] 已装 rule.mjs 与版本绑定不一致（被手改、未走 sync.cmd），请跑 sync.cmd 后重启。\n" + text2;
            }
            log(`inject v${version} session=${sid} chars=${injectText.length}`);
            messages = [
              ...messages,
              createUserMessage({
                content: [{ type: "text", text: injectText }],
                source: {
                  kind: "plugin:dsh-ops-conventions",
                  plugin: "dsh-ops-conventions",
                  form: "instructions",
                },
              }),
            ];
          }
        }

        // 模型交互策略：本地比较当前 provider/model 与策略文件哈希，模型变化或清单改版后只注入对应一节一次。
        if (runBell) try {
          if (existsSync(modelStrategyFile)) {
            const cur = typeof agent?.model?.current === "function" ? agent.model.current() : null;
            if (cur && typeof cur.model === "string" && cur.model) {
              const raw = readFileSync(modelStrategyFile, "utf8");
              const hash = createHash("sha256").update(raw).digest("hex").slice(0, 12);
              const mkey = `${String(cur.provider ?? "")}/${cur.model}@${hash}`;
              const mprev = sess ? sess[MODEL_STRATEGY] : shared.modelStrategyDelivered.get(sid);
              if (mprev !== mkey) {
                const body = pickModelStrategy(parseModelStrategies(raw), cur.model, cur.provider);
                if (body) {
                  if (sess) sess[MODEL_STRATEGY] = mkey;
                  shared.modelStrategyDelivered.set(sid, mkey);
                  const strategyText =
                    `[模型交互策略] 当前模型：${String(cur.provider ?? "?")}/${cur.model}（策略文件 sha ${hash}）\n` + body;
                  log(`model strategy inject ${mkey} session=${sid} chars=${strategyText.length}`);
                  messages = [
                    ...messages,
                    createUserMessage({
                      content: [{ type: "text", text: strategyText }],
                      source: {
                        kind: "plugin:dsh-ops-conventions",
                        plugin: "dsh-ops-conventions",
                        form: "instructions",
                      },
                    }),
                  ];
                }
              }
            }
          }
        } catch (e) {
          log(`model strategy error: ${e?.message ?? String(e)}`);
        }

        // 压缩统计只读一次：observability 的压缩提示与 reply-gates 的子会话识别共用。
        const stats = readCompactionStats(sid);
        if (runObservability) {
        // 现场状态：每会话注入一次，数字直接读文件（仅在配置 status: true 时启用）
        try {
          // 每轮开始刷新一次（10 秒内已跑过则复用），保证状态最多滞后一轮。
          try {
            if (statusEnabled && Date.now() - shared.checks.lastRun > 5 * 60 * 1000) runChecksFast("turn");
          } catch {}
          if (statusEnabled && !(sess ? sess[STATUS_SENT] : shared.globalStatusSent)) {
            if (sess) sess[STATUS_SENT] = true; else shared.globalStatusSent = true;
            const st = liveStatusText({
              asar: process.env.DSH_ASAR,
              versionFile,
              maintReport: maintReport || process.env.OPS_MAINT_REPORT || "",
              todoFile: statusTodoJson,
              todoLastFile,
              hostVersionFile,
              asarCandidates,
            });
            let st2 = st;
            try {
              if (st && existsSync(checksState)) {
                const c = readJsonFile(checksState);
                const d2 = new Date(c.ts);
                const hh = String(d2.getHours()).padStart(2, "0");
                const mm = String(d2.getMinutes()).padStart(2, "0");
                const age = (Date.now() - d2.getTime()) / 60000;
                if (Number(c.pass) >= 0) st2 = st + ` | checks=${c.pass}/${Number(c.pass) + Number(c.fail)} @${hh}:${mm}` + (age > 5 ? "(old)" : "");
              }
            } catch {}
            if (st2) {
              if (st.includes("host=?")) log("status host unresolved (asar read failed in all candidates)");
              log(`inject status chars=${st.length}`);
              messages = [
                ...messages,
                createUserMessage({
                  content: [{ type: "text", text: st2 }],
                  source: { kind: "plugin:dsh-ops-conventions", plugin: "dsh-ops-conventions", form: "instructions" },
                }),
              ];
            }
          }
        } catch (err) {
          log(`status inject error: ${err?.message ?? String(err)}`);
        }

        // 维护报告有 Issues → 自动把摘要带进来（仅在配置 maintReport 时启用；每份报告只带一次）
        try {
          const rp = maintReport || process.env.OPS_MAINT_REPORT || "";
          if (rp && existsSyncSafe(rp)) {
            const mt = statSync(rp).mtimeMs;
            const seen = sess ? sess[MAINT_SEEN] : shared.globalMaintSeen;
            if (seen !== mt) {
              const hint = maintHintText(readFileSync(rp, "utf8"), rp);
              if (sess) sess[MAINT_SEEN] = mt; else shared.globalMaintSeen = mt;
              if (hint) {
                log(`inject maint-issues session=${sid} chars=${hint.length}`);
                messages = [
                  ...messages,
                  createUserMessage({
                    content: [{ type: "text", text: hint }],
                    source: { kind: "plugin:dsh-ops-conventions", plugin: "dsh-ops-conventions", form: "instructions" },
                  }),
                ];
              }
            }
          }
        } catch (err) {
          log(`maint hint error: ${err?.message ?? String(err)}`);
        }

        // event signals: other sessions (>=2) once, and this session (>=3) at most once per 20 min
        try {
          if (signalsFile && existsSyncSafe(signalsFile)) {
            const text = readFileSync(signalsFile, "utf8");
            const other = signalSummary(text, sid, {});
            const mine = signalSummary(text, "", {});
            const own = { failures: mine.failures - other.failures, denied: mine.denied - other.denied };
            const lastAt = (sess && sess[SIGNAL_SEEN_AT]) || 0;
            const cooldown = 20 * 60 * 1000;
            let hint = "";
            if (other.failures + other.denied >= 2 && !(sess && sess[SIGNAL_SEEN])) {
              hint = signalsHint || signalHintText(other);
              if (sess) sess[SIGNAL_SEEN] = true;
            } else if (own.failures + own.denied >= 3 && Date.now() - lastAt > cooldown) {
              hint = signalsHint || signalHintText(own, { scope: "session" });
              if (sess) sess[SIGNAL_SEEN_AT] = Date.now();
            }
            if (hint) {
              log(`inject signals session=${sid} other=${other.failures + other.denied} own=${own.failures + own.denied}`);
              messages = [
                ...messages,
                createUserMessage({
                  content: [{ type: "text", text: hint }],
                  source: { kind: "plugin:dsh-ops-conventions", plugin: "dsh-ops-conventions", form: "instructions" },
                }),
              ];
            }
          }
        } catch (err) {
          log(`signal hint error: ${err?.message ?? String(err)}`);
        }


        // 会话被自动压缩过 → 次数增加时注入一次提示。
        // 这是机械触发器：不依赖模型自己感知"会话长了"，压缩事件是 DSH 自己记的。
        // 首次看到某个会话时只记基线、不提示：旧会话里的历史压缩不是"刚发生"。
        if (stats) {
          const seen = sess ? sess[COMPACT_SEEN] : shared.compactionSeen.get(sid);
          if (seen === undefined) {
            if (sess) sess[COMPACT_SEEN] = stats.count;
            else shared.compactionSeen.set(sid, stats.count);
            if (stats.count > 0) log(`compaction baseline session=${sid} count=${stats.count}`);
          } else if (stats.count > seen) {
            if (sess) sess[COMPACT_SEEN] = stats.count;
            else shared.compactionSeen.set(sid, stats.count);
            const hint = compactionHintText(stats);
            if (hint) {
              log(`compaction hint session=${sid} count=${stats.count}`);
              messages = [
                ...messages,
                createUserMessage({
                  content: [{ type: "text", text: hint }],
                  source: {
                    kind: "plugin:dsh-ops-conventions",
                    plugin: "dsh-ops-conventions",
                    form: "instructions",
                  },
                }),
              ];
            }
          }
        }

        // 阈值预警（2026-11-11 A 案）：达到 compactWarnPct 时每会话提醒一次，不等压缩发生。
        const compactWarnPct = Number(config.compactWarnPct ?? 0);
        if (stats && compactWarnPct > 0) {
          const warned = sess ? sess[COMPACT_WARN_SEEN] : shared.compactWarnSeen.get(sid);
          if (!warned) {
            const warnText = compactionWarnText(stats, compactWarnPct);
            if (warnText) {
              if (sess) sess[COMPACT_WARN_SEEN] = true;
              else shared.compactWarnSeen.set(sid, true);
              log(`compaction warn session=${sid} percent=${stats.percent} threshold=${compactWarnPct}`);
              messages = [
                ...messages,
                createUserMessage({
                  content: [{ type: "text", text: warnText }],
                  source: { kind: "plugin:dsh-ops-conventions", plugin: "dsh-ops-conventions", form: "instructions" },
                }),
              ];
            }
          }
        }
        }
        // 版本引用核对 + 回复合规扫描：都在下一轮 pre-step 里检查上一条回复
        //   - versionWarning: 现状句写了非现场版本 → 警告
        //   - replyChecks:   个人配置的回复规则（两段式/禁词等）→ 警告
        if ((runObservability && versionWarning) || (runReplyGates && replyChecks.length > 0)) {
        try {
          const isAssistant = (m) => m && (m.role === "assistant" || m.role === "model" || m.type === "assistant");
          const extractText = (m) => {
            const c = m && (m.content ?? m.parts ?? m.text);
            if (typeof c === "string") return c;
            if (Array.isArray(c)) {
              return c
                .map((x) => (typeof x === "string" ? x : x && typeof x.text === "string" ? x.text : ""))
                .join("\n");
            }
            if (c && typeof c === "object" && typeof c.text === "string") return c.text;
            return "";
          };
          const decMsgs = decision.messages || [];
          const inMsgs = inMessages || [];
          const pick = (arr) => {
            const a = arr.filter(isAssistant);
            return a.length ? a[a.length - 1] : null;
          };
          const prev = pick(decMsgs) || pick(inMsgs);
          const asstCount = decMsgs.filter(isAssistant).length + inMsgs.filter(isAssistant).length;
          // 2026-11-26 A: 中间工具步不跑回复核对；只有回合最后一条可见回复才查。
          const lastMsg = inMsgs.length ? inMsgs[inMsgs.length - 1] : (decMsgs.length ? decMsgs[decMsgs.length - 1] : null);
          const lastRole = String(lastMsg?.role ?? lastMsg?.type ?? "");
          const lastIsTool = /^(tool|function|tool_result|tool-result)$/i.test(lastRole) || !!(lastMsg && (lastMsg.tool_call_id || lastMsg.toolCallId));
          const prevHasToolCalls = !!(prev && (
            (Array.isArray(prev.tool_calls) && prev.tool_calls.length) ||
            (Array.isArray(prev.toolCalls) && prev.toolCalls.length) ||
            (Array.isArray(prev.content) && prev.content.some((x) => x && ["tool_use", "tool-call", "tool_call"].includes(x.type)))
          ));
          const intermediate = lastIsTool || prevHasToolCalls;
          if (intermediate) log(`reply scan skipped: intermediate last=${lastRole} prevTool=${prevHasToolCalls}`);
          const cachedText = String(shared.lastAsstBySid.get(sid) || "");
          const prevTurn = pickPrevReply({ own: shared.prevReplyBySid.get(sid), global: shared.prevReplyGlobal, hasSession: !!sess });
          // 2026-11-20: reply-check must scan the stitched reply, not the last streamed chunk
          // (a final chunk starting after "## 待办" made reply-sections-no-todo fire falsely).
          const txt = pickReviewText({ prevTurn, prev: prev ? extractText(prev) : "", cached: cachedText });
          log(`version scan: dec=${decMsgs.length} in=${inMsgs.length} asst=${asstCount} sid=${sid} prevTurn=${prevTurn.length} cached=${cachedText.length} textLen=${txt ? txt.length : -1}`);
          // 2026-12-20：子会话（projcache subagent.identity）的回复是给父代理的，不是给用户的；
          // 跳过面向用户的回复门（replyChecks / @HH:mm 时效）。安全门（INDEX/todo/PLAN/裸写）照旧。
          const subagentSession = !!(stats && stats.subagent);
          if (subagentSession) log(`reply scan skipped: subagent session=${sid}`);
          if (txt && !intermediate && !subagentSession) {
            if (runObservability && versionWarning) {
            const installed = new Set();
            try {
              for (const prof of installedProfileDirs) {
                const pj = readJsonFile(join(prof, "package.json"));
                for (const v of Object.values(pj.dependencies || {})) {
                  const m = String(v).match(/\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?/);
                  if (m) installed.add(m[0]);
                }
              }
            } catch {}
            let host = "";
            try { if (hostVersionFile) host = readFileSync(hostVersionFile, "utf8").trim(); } catch {}
            const stale = staleClaimVersions(txt, { bellVersion: version, host, installed });
            const warnKey = stale.slice().sort().join(",");
            if (stale.length && shared.staleWarnedBySid.get(sid) !== warnKey) {
              shared.staleWarnedBySid.set(sid, warnKey);
              log(`stale version claim: ${stale.join(",")}`);
              // 也落成文件：模型上下文之外，用户和维护报告都能看到这条记录
              try {
                if (versionWarnFile) {
                  appendRotated(
                    versionWarnFile,
                    `- ${new Date().toISOString()} session=${sid} stale=${stale.join(",")} (live: host=${host || "see status.cmd"}, bell=v${version})`,
                  );
                }
              } catch {}
              messages = [
                ...messages,
                createUserMessage({
                  content: [{ type: "text", text: `[版本核对] 上一条回复在现状句里写了 ${stale.slice(0, 3).join("、")}，与现场不一致（host=${host || "see status.cmd"}，bell=v${version}）；以 status.cmd 输出为准。` }],
                  source: { kind: "plugin:dsh-ops-conventions", plugin: "dsh-ops-conventions", form: "instructions" },
                }),
              ];
            }
            }
            if (runReplyGates && replyChecks.length) {
              let hits = checkReply(txt, replyChecks);
              let timeHits = [];
              if (replyTimeCheck) {
                timeHits = checkReplyTime(txt, { ...replyTimeCheck, nowMs: Date.now() });
                hits = hits.concat(timeHits);
              }
              const key = hits.map((h) => h.id).sort().join(",");
              // 2026-12-16: 「上一条回复的时间已过期」这类违规会被每个 step 重扫；同一条旧回复
              // 只硬拦一次（签名 = 规则 id + 命中的时间文本），避免后续每个步骤/回合首个写都被拦。
              const timeOnly = timeHits.length > 0 && hits.length === timeHits.length;
              // 2026-12-19：不只是时间类违规——任何违规都带「规则 id + 回复文本哈希」签名；
              // 同一条旧回复被每个 step 重扫时，被拦过一次后不再重新武装（以前非时间类 sig 为空，
              // 解除后又重扫重拦，写操作隔一次被拦一次）。
              const replySig = `${key}|${createHash("sha256").update(txt).digest("hex").slice(0, 16)}`;
              const sig = timeOnly
                ? timeHits.map((h) => `${h.id}:${h.match || ""}`).sort().join("&")
                : replySig;
              const blocked = sess
                ? sess[REPLY_TIME_BLOCKED] || (sess[REPLY_TIME_BLOCKED] = new Set())
                : shared.replyTimeBlockedGlobal;
              const alreadyBlocked = !!sig && blocked.has(sig);
              log(`reply-scan len=${txt.length} hits=${hits.length} ids=${key || "-"} head=${JSON.stringify(txt.slice(0, 60))}`);
              if (hits.length && !alreadyBlocked) {
                // 记录违规（供门禁使用）；同一 key 连续出现则 turns+1
                const prev = sess ? sess[REPLY_VIOLATION] : shared.replyViolationGlobal;
                const turns = prev && prev.key === key ? (prev.turns || 1) + 1 : 1;
                const rec = { key, ids: hits.map((h) => h.id), turns, sig };
                if (sess) sess[REPLY_VIOLATION] = rec; else shared.replyViolationGlobal = rec;
                if (shared.replyWarnedBySid.get(sid) !== key) {
                  shared.replyWarnedBySid.set(sid, key);
                  log(`reply-check: ${hits.map((h) => h.id).join(",")} turns=${turns}`);
                  try {
                    if (replyWarnFile) {
                      appendRotated(
                        replyWarnFile,
                        `- ${new Date().toISOString()} session=${sid} reply=${hits.map((h) => h.id).join(",")} turns=${turns}`,
                      );
                    }
                  } catch {}
                  messages = [
                    ...messages,
                    createUserMessage({
                      content: [
                        {
                          type: "text",
                          text: `[回复核对] 上一条回复命中：${hits.map((h) => `${h.id}（${h.message}）`).join("；")}；按清单修正。`,
                        },
                      ],
                      source: { kind: "plugin:dsh-ops-conventions", plugin: "dsh-ops-conventions", form: "instructions" },
                    }),
                  ];
                }
              } else if (hits.length && alreadyBlocked) {
                if (sess) delete sess[REPLY_VIOLATION]; else shared.replyViolationGlobal = null;
                log(`reply-check already blocked (same stale time) session=${sid} sig=${sig}`);
              } else if (sess ? sess[REPLY_VIOLATION] : shared.replyViolationGlobal) {
                if (sess) delete sess[REPLY_VIOLATION]; else shared.replyViolationGlobal = null;
                shared.replyWarnedBySid.delete(sid);
                if (sess) delete sess[REPLY_TIME_BLOCKED]; else shared.replyTimeBlockedGlobal = new Set();
                log(`reply-check cleared session=${sid}`);
              }
            }
          }
        } catch (err) {
          log(`stale version check error: ${err?.message ?? String(err)}`);
        }
        }

        if (messages === decision.messages) return decision;
        return { kind: "enter", messages };
      } catch (err) {
        log(`error: ${err?.message ?? String(err)}`);
        return decision; // 任何意外都不影响正常对话
      }
    },
    { prepend: true },
  );

  // 硬拦截：只要这次调用是"写类动作"，本会话未读 INDEX.md（+ 待办镜像）就拒绝（fail-open：异常放行并记日志）
  // write-gates 注册完整守卫链；ops-run 只注册 ops_run 的调用方授权（工具在哪个组件，授权就跟着哪个组件）。
  if (runWriteGates || runOpsRun) ctx.on(
    "tools/pre-execute",
    async (exec, next) => {
      try {
        if (runWriteGates) {
          // 校验器白名单：待办/结构检查器是「解锁动作」，必须先放行，否则会死锁。
          // 严格：检查器命令可带只读显示管道（`| Select-String`）与分号串联到只读显示命令；
          // 仍禁止 `&`/`&&`、未知段、以及任何 `>` 文件重定向。
          if (isCheckerCommandSafe(exec.name, exec.arguments, structGates)) return next();
          // 2026-12-10：检查器前后带无害前缀（赋值/echo/管道显示）时，严格白名单不认，
          // 会先撞结构门再撞裸写禁区 → 检查器永远跑不起来。这里按「无写动作」宽判一次。
          if (isStructCheckerCarrier(exec.name, exec.arguments, structGates)) {
            log(`guard checker-carrier session=${exec?.agent?.session?.id ?? "none"} tool=${exec.name}`);
            return next();
          }
        }
        // 窄工具授权层（2026-11-19）：宿主工具绕开会话沙箱，所以“按工作区/按会话授权”必须在这里判。
        if (runOpsRun && exec.name === "ops_run") {
          const mod = await getNarrow();
          if (mod) {
            const { scripts } = loadNarrowScripts(mod);
            const id = String(exec?.arguments?.id ?? "");
            const entry = scripts.get(id);
            const sid = exec?.agent?.session?.id ?? "";
            if (entry) {
              const workspace = mod.resolveCallerWorkspace(exec?.agent?.session, exec?.agent);
              const verdict = mod.callerAllowed(entry, { workspace, sid });
              if (!verdict.ok) {
                log(`narrow deny id=${id} session=${sid} workspace=${workspace || "(unknown)"} reason=${verdict.reason}`);
                appendSignal("deny", sid, "ops_run", "gate=narrow-scope");
                return { kind: "deny", reason: `ops_run 被拒：${verdict.reason}` };
              }
            }
            // 未知 id 不在这里判：交给工具执行路径按“不在白名单”拒绝
          }
        }
        if (!runWriteGates) return next();
        const writeAttempt = needsGuard(exec.name, exec.arguments, blockedTools);
        if (!writeAttempt) return next();
        const sess = exec?.agent?.session;
        // 回复合规门（可选，2026-11-08）：上一轮回复违规 → 本轮拒绝写类工具；
        // 同一违规连续两轮则自动解除（防误报死锁）。
        if (replyCheckBlock && componentActive("reply-gates")) {
          const rv = sess ? sess[REPLY_VIOLATION] : shared.replyViolationGlobal;
          if (rv) {
            if (rv.turns >= 2 || (rv.denied || 0) >= 1) {
              // 2026-11-29：同一违规只硬拦一次；第二次起降级放行，避免一个措辞错误把整轮工具全锁死。
              if ((rv.denied || 0) >= 1 && rv.turns < 2) log(`guard reply-check downgraded ids=${rv.key} session=${sess ? (sess.id ?? "default") : "none"} tool=${exec.name}`);
              if (sess) delete sess[REPLY_VIOLATION]; else shared.replyViolationGlobal = null;
              log(`guard reply-check auto-clear ids=${rv.key} session=${sess ? (sess.id ?? "default") : "none"}`);
            } else {
              rv.denied = (rv.denied || 0) + 1;
              log(`guard deny-reply-check ids=${rv.key} session=${sess ? (sess.id ?? "default") : "none"} tool=${exec.name}`);
              appendSignal("deny", sess ? (sess.id ?? "default") : "default", exec.name, "gate=reply-check:" + rv.key);
              if (rv.sig) {
                const blocked = sess
                  ? sess[REPLY_TIME_BLOCKED] || (sess[REPLY_TIME_BLOCKED] = new Set())
                  : shared.replyTimeBlockedGlobal;
                blocked.add(rv.sig);
              }
              return {
                kind: "deny",
                reason:
                  `「操作约定｜回复核对」上一条回复命中 ${rv.key}。` +
                  "本轮只拦这一次：按约定补上缺失内容（例如报状态要带命令、采样时间与数据年龄），" +
                  "改完直接重试同一操作即可继续，不必等下一轮。",
              };
            }
          }
        }
        // 待办段核对门（2026-11-21，可配置）：上一条回复的「## 待办」段必须包含
        // todo_last.json 里所有仍待处理（OPEN/ASK）的条目 id；漏报就拦这次写操作。
        // 只认 30 分钟内的快照，且没有待处理项时不拦（不做无内容强制）。
        if (todoReplyGate && todoReplyFile) {
          try {
            const sidR = sess ? (sess.id ?? "default") : "default";
            if (readCompactionStats(sidR)?.subagent) {
              // 2026-12-20：子会话的回复给父代理、不是给用户的，不查面向用户的待办段。
              log(`todo-reply gate skipped: subagent session=${sidR}`);
            } else if (shared.lastReplyIntermediate.get(sidR)) {
              // 2026-12-16: 中间工具步不查（进度句不必带 ## 待办；只查回合最终回复）。
              log(`todo-reply gate skipped: intermediate session=${sidR}`);
            } else {
              const curText = String(shared.lastAsstBySid.get(sidR) || "");
              // 2026-12-17: 上一条回复与「本轮文本」任一列出待办就放行（只报两边都缺的 id）；
              // 这样中间/开场句不必重复待办段（旧版取最长文本判，逼出重复输出）。
              const prevText = pickPrevReply({ own: shared.prevReplyBySid.get(sidR), global: shared.prevReplyGlobal, hasSession: !!sess });
              const rep = readJsonFile(todoReplyFile);
              const missOf = (text) => todoReplyMisses({
                replyText: text,
                todoLast: rep,
                maxAgeMs: todoReplyMaxAgeMs,
                nowMs: Date.now(),
              });
              const missesPrev = missOf(prevText);
              const missesCur = missOf(curText);
              const misses = missesPrev.filter((id) => missesCur.includes(id));
              if (misses.length) {
                log(`guard deny-todo-reply ids=${misses.join(",")} session=${sidR} tool=${exec.name}`);
                appendSignal("deny", sidR, exec.name, "gate=todo-reply");
                return {
                  kind: "deny",
                  reason:
                    "「操作约定｜待办段核对」上一条回复的「## 待办」段漏了本轮待办：" +
                    misses.join("、") +
                    "。按 todo_check 输出补齐（含 ASK 逐条列出）后，再重试本次写操作。",
                };
              }
            }
          } catch (err) {
            log(`todo-reply gate skipped: ${err?.message ?? String(err)}`);
          }
        }
        // 有会话用会话标记（内存 + 落盘），无会话（子代理等）用全局标记，不能直接放行
        const sidForMarks = sess ? (sess.id ?? "default") : "default";
        const diskMarks = sess ? loadGateMarks(sidForMarks) : normalizeGateMarks({});
        const idxRead = sess ? !!sess[READ_INDEX] || diskMarks.index : shared.globalReadIndex;
        // 待办门只认「真的跑过校验器」：读 OPEN.md 只是读规则，不再算数
        const todoDone = sess ? !!sess[TODO_CHECKED] || diskMarks.todo : shared.globalTodoChecked;
        const needTodo = existsSyncSafe(todoFile) && !todoDone;
        // 结构门（可选）：先判，避免被「已读 INDEX」的早退跳过（曾经的 bug）
        const gateIds = structGatesFor(exec.arguments, structGates, exec.name);
        if (gateIds.length) {
          const checked = sess ? { ...diskMarks.struct, ...(sess[STRUCT_CHECKED] || {}) } : shared.globalStructChecked;
          const missing = gateIds.filter((id) => !checked[id]);
          if (missing.length) {
            const g = missing[0];
            const gate = structGates.find((x) => x.id === g);
            log(`guard deny-struct gate=${g} session=${sess ? (sess.id ?? "default") : "none"} tool=${exec.name}`);
          appendSignal("deny", sess ? (sess.id ?? "default") : "default", exec.name, "gate=struct:" + g);
            return {
              kind: "deny",
              reason:
                `「操作约定｜结构门:${g}」本会话还没跑过该区域的结构检查。先执行：` +
                (gate ? gate.checker : "该区域的结构检查器") +
                "（它会列出结构与规范问题；跑一次即放行，发现问题先修），然后重试本次写操作。",
            };
          }
        }
        // 裸写禁区（2026-11-21，A2）：命中即拒，把路指回受控通道，不给裸写留口子
        if (componentActive("ops-write") && denyRawWritePaths.length) {
          const hit = rawWriteHit(exec.name, exec.arguments, denyRawWritePaths);
          if (hit) {
            const sidRaw = sess ? (sess.id ?? "default") : "default";
            log(`guard deny-raw-write path=${hit} session=${sidRaw} tool=${exec.name}`);
            appendSignal("deny", sidRaw, exec.name, "gate=raw-write");
            return {
              kind: "deny",
              reason:
                `「操作约定｜裸写禁区」${hit} 不走直接写或命令行写。` +
                (denyRawWriteHint ||
                  "改用 ops_write（有白名单、带审计）或 ops_run 的固定入口（improve / decisions / todo-write 等），它们免审批。"),
            };
          }
        }
        // 裸调用拦截（2026-11-21，B）：这三种形态已有免审批入口，直连一律拒
        if (componentActive("ops-run") && bareDenyRules.length) {
          const hit = bareDenyHit(exec.name, exec.arguments, bareDenyRules);
          if (hit) {
            const sidRaw2 = sess ? (sess.id ?? "default") : "default";
            log(`guard deny-bare-call id=${hit.id} session=${sidRaw2} tool=${exec.name}`);
            appendSignal("deny", sidRaw2, exec.name, "gate=bare:" + hit.id);
            return {
              kind: "deny",
              reason:
                `「操作约定｜裸调用拦截」这条命令（${hit.id}）已有免审批入口，不要直连。` +
                (hit.hint || "改用 ops_run 的对应条目。"),
            };
          }
        }
        // 大任务预规划门（2026-11-04 / 2026-12-19）：写满阈值或命中 planGatePaths 时，没有七段 PLAN.md 就拒绝
        const planFile = planFileFor(planFileCfg, workspaceOf(exec));
        if (planGate && planFile) {
          const planTarget = isPlanTarget(writeTarget(exec), planFile) ||
            commandWritesPlan(exec.name, exec.arguments, planFile);
          const countedCall =
            FILE_EDIT_TOOLS.has(exec.name) || exec.name === "ops_write" || isShellWrite(exec.name, exec.arguments);
          if (!planTarget && countedCall && !planSectionsOk(planFile)) {
            const files = sess ? (sess[PLAN_FILES] || new Set()) : shared.globalPlanFiles;
            const dirs = sess ? (sess[PLAN_DIRS] || new Set()) : shared.globalPlanDirs;
            const shellWrites = sess ? (sess[PLAN_SHELL] || 0) : shared.globalPlanShellWrites;
            const pathHit = planGatePaths.length ? planPathHit(exec.name, exec.arguments, planGatePaths) : "";
            const overThreshold =
              files.size >= planGateAfterFiles ||
              dirs.size >= planGateAfterDirs ||
              shellWrites >= planGateAfterFiles;
            if (pathHit || overThreshold) {
              const why = pathHit
                ? `本次写入命中需要预规划的路径（${pathHit}）`
                : `本会话已改 ${files.size} 个文件 / ${dirs.size} 个目录 / ${shellWrites} 次 shell 写，超过阈值（${planGateAfterFiles} 文件 / ${planGateAfterDirs} 目录）`;
              log(`guard deny-plan session=${sess ? (sess.id ?? "default") : "none"} files=${files.size} dirs=${dirs.size} shell=${shellWrites} tool=${exec.name}`);
              appendSignal("deny", sess ? (sess.id ?? "default") : "default", exec.name, "gate=plan");
              return {
                kind: "deny",
                reason:
                  `「操作约定｜大任务预规划」${why}。` +
                  `先写 ${planFile}（七段：目标/边界/步骤/风险/验收/回滚/反前提检查；模板 ops-skills\\PLAN-TEMPLATE.md），再继续；写 PLAN.md 本身不受拦。`,
              };
            }
          }
        }
        if (idxRead && !needTodo) return next();
        if (!sess) log(`guard no-session using-global idx=${idxRead} todo=${todoDone} tool=${exec.name}`);
        if (!enforce) {
          log(`guard skip reason=enforce-off tool=${exec.name}`);
          return next();
        }
        if (!existsSyncSafe(indexPath)) {
          log(`guard skip reason=no-index path=${indexPath}`);
          return next();
        }

        const version = readVersion(versionFile);
        const sid = sess?.id ?? "default";
        log(`guard deny session=${sid} tool=${exec.name} v${version} needTodo=${needTodo}`);
            appendSignal("deny", sid, exec.name, "gate=todo");
        return {
          kind: "deny",
          reason: denyReason(indexPath, version, existsSyncSafe(todoFile) ? todoFile : null, todoCheckCmd, {
            indexRead: idxRead,
            todoChecked: todoDone,
          }),
        };
      } catch (err) {
        log(`guard error: ${err?.message ?? String(err)}`);
        return next();
      }
    },
    { prepend: true },
  );

  // 观察成功的 read INDEX.md / tasks\OPEN.md，给本会话记「已读」
  if (runWriteGates) ctx.on("tools/result", (exec, result) => {
    try {
      if (result?.isError) {
        const msg = fmtSignalMsg(result?.error ?? result?.message ?? "isError");
        // 2026-12-16: 门禁拒绝本身已经记了 kind=deny，宿主又把它报成失败的 tool result，
        // 同一件事不能再记一次 kind=fail（信号数字要反映真实故障）。
        if (!isGuardDenyMessage(msg)) appendSignal("fail", exec?.agent?.session?.id ?? "default", exec?.name, msg);
        return;
      }
      const sess = exec?.agent?.session;
      // 大任务预规划：累计成功写入的不同文件/目录（PLAN.md 本身不计）；
      // 2026-12-19：ops_write 计入文件/目录；shell 写按次数计入（无法可靠解析目标文件）。
      const planFile = planFileFor(planFileCfg, workspaceOf(exec));
      if (planGate && planFile) {
        const t = writeTarget(exec);
        const fileWrite = FILE_EDIT_TOOLS.has(exec?.name) || exec?.name === "ops_write";
        if (fileWrite && t && !isPlanTarget(t, planFile)) {
          const files = sess ? (sess[PLAN_FILES] || (sess[PLAN_FILES] = new Set())) : shared.globalPlanFiles;
          const dirs = sess ? (sess[PLAN_DIRS] || (sess[PLAN_DIRS] = new Set())) : shared.globalPlanDirs;
          files.add(normPath(t));
          dirs.add(normPath(dirname(t)));
        } else if (isShellWrite(exec?.name, exec?.arguments) && !commandWritesPlan(exec?.name, exec?.arguments, planFile)) {
          if (sess) sess[PLAN_SHELL] = (sess[PLAN_SHELL] || 0) + 1;
          else shared.globalPlanShellWrites += 1;
        }
      }
      if (!sess) {
        if (isIndexRead(exec?.name, exec?.arguments, indexPath)) shared.globalReadIndex = true;
        if (isTodoRead(exec?.name, exec?.arguments, todoFile)) shared.globalReadTodo = true;
        for (const id of structCheckIds(exec?.name, exec?.arguments, structGates)) {
          shared.globalStructChecked[id] = true;
          log(`guard struct-check id=${id} session=none`);
        }
        if (isTodoCheck(exec?.name, exec?.arguments)) {
          shared.globalTodoChecked = true;
          log("guard todo-check (no-session)");
        }
        return;
      }
      const sid = sess.id ?? "default";
      if (isIndexRead(exec?.name, exec?.arguments, indexPath)) {
        sess[READ_INDEX] = true;
        saveGateMarks(sid, { index: true });
        log(`guard index-read session=${sid}`);
      }
      if (isTodoRead(exec?.name, exec?.arguments, todoFile)) {
        sess[READ_TODO] = true;
        log(`guard todo-read session=${sid}`);
      }
      if (isTodoCheck(exec?.name, exec?.arguments)) {
        sess[TODO_CHECKED] = true;
        saveGateMarks(sid, { todo: true });
        log(`guard todo-check session=${sid}`);
      }
      for (const id of structCheckIds(exec?.name, exec?.arguments, structGates)) {
        sess[STRUCT_CHECKED] = sess[STRUCT_CHECKED] || {};
        sess[STRUCT_CHECKED][id] = true;
        saveGateMarks(sid, { struct: { [id]: true } });
        shared.globalStructChecked[id] = true;
        log(`guard struct-check id=${id} session=${sid}`);
      }
    } catch (err) {
      log(`guard observe error: ${err?.message ?? String(err)}`);
    }
  });

  // ---- 只读状态工具 ops_status（2026-11-01；归 ops-run 组件，行启停即生效） ----
  // 动态 import：宿主没提供 @deepseek-ai/dsh-tools 时只记日志，不影响门铃/守卫。
  if (runOpsRun) {
    const pluginPkg = fileURLToPath(new URL("./package.json", import.meta.url));
    import("@deepseek-ai/dsh-tools")
      .then(({ defineTool }) => {
        if (!ctx.tools || typeof ctx.tools.register !== "function") {
          log("status tool skipped: ctx.tools unavailable");
          return;
        }
        ctx.tools.register(
          defineTool({
            name: "ops_status",
            description:
              "Read-only status of the ops-conventions setup: bell VERSION, plugin package version, todo counts, maintenance-report issues, memory-library file count, and recent inject/guard log. Sections whose paths are not configured are omitted.",
            parameters: {
              detail: { type: "string", description: 'brief (default) or "full"' },
            },
            // defineTool 需要 output.schema + output.render（否则注册时读 render 报错）
            output: {
              schema: { type: "object", additionalProperties: true },
              render: (_args, value) => [{ type: "text", text: JSON.stringify(value, null, 2) }],
            },
            async execute(args) {
              return statusSummary({
                versionFile,
                packageFile: pluginPkg,
                todoFile: statusTodoJson,
                todoLastFile,
                maintReport,
                memoryDir,
                logFile,
                repoDir: typeof config.statusRepoDir === "string" ? config.statusRepoDir : "",
                markerFile: maintReport ? join(dirname(maintReport), "MAINT-OPEN.md") : "",
              });
            },
          }),
        );
        log(`status tool registered: ops_status repo=${config.statusRepoDir ? "yes" : "no"}`);
      })
      .catch((err) => log(`status tool skipped: ${err?.message ?? String(err)}`));
  }

  // ---- 窄工具 ops_run（2026-11-18；归 ops-run 组件，行启停即生效；配置需 narrowConfigFile） ----
  // 只暴露「脚本 id + 白名单里的参数」：路径、cwd、解释器全部来自配置文件，
  // 不接受任意 path/args/cwd，spawn 不用 shell。逻辑在 narrow.mjs，这里只做注册与审计。
  if (runOpsRun) {
    if (!narrowConfigFile) {
      log("narrow tool skipped: config.narrowConfigFile not set");
    } else {
      getNarrow()
        .then((mod) => {
          if (!mod) return;
          if (!ctx.tools || typeof ctx.tools.register !== "function") {
            log("narrow tool skipped: ctx.tools unavailable");
            return;
          }
          const loadNarrow = () => loadNarrowScripts(mod);
          return import("@deepseek-ai/dsh-tools").then(({ defineTool }) => {
            ctx.tools.register(
              defineTool({
                name: "ops_run",
                description:
                  "Run ONE whitelisted local script by id with whitelisted arguments. Not a general executor: the path comes from the config whitelist, arguments must appear verbatim in that entry's allowedArgs, cwd is fixed, no shell, output capped. Unknown id or argument is rejected.",
                parameters: {
                  id: { type: "string", description: "Whitelisted script id (see config narrowConfigFile)" },
                  args: {
                    type: "array",
                    items: { type: "string" },
                    description: "Arguments; each must be listed verbatim in the entry's allowedArgs",
                  },
                },
                output: {
                  schema: { type: "object", additionalProperties: true },
                  render: (_args, value) => [{ type: "text", text: JSON.stringify(value, null, 2) }],
                },
                async execute(args) {
                  const { scripts, errors } = loadNarrow();
                  const wanted = args?.args ?? [];
                  const plan = mod.planNarrowRun(scripts, args?.id, wanted);
                  if (!plan.ok) {
                    log(`narrow run rejected id=${args?.id} reason=${plan.reason}`);
                    return { ok: false, id: String(args?.id ?? ""), error: plan.reason, configErrors: errors };
                  }
                  const res = await mod.runNarrow(plan.entry, wanted, { audit: (line) => log(line) });
                  // 宿主要求返回值是 lossless JSON：undefined 字段会让校验失败，先过一遍 JSON 归一化
                  const payload = {
                    id: plan.entry.id,
                    exitCode: res.code,
                    timedOut: res.timedOut,
                    truncated: res.truncated,
                    durationMs: res.durationMs,
                    stdout: res.stdout,
                    stderr: res.stderr,
                    error: res.error || "",
                    configErrors: errors.length ? errors : null,
                  };
                  return JSON.parse(JSON.stringify(payload));
                },
              }),
            );
            log(`narrow tool registered: ops_run config=${narrowConfigFile}`);
          });
        })
        .catch((err) => log(`narrow tool skipped: ${err?.message ?? String(err)}`));
    }
  }

  // ---- 宿主侧受控写文件 ops_write（2026-11-21；归 ops-write 组件，行启停即生效；配置需 writeWhitelist）----
  // 绕开会话沙箱，所以授权必须放在这里：绝对路径 + 白名单（精确文件或目录前缀）、拒 ..
  // 与 .dsh/profiles/node_modules、512KB 上限、.json 必须可解析、.ps1 自动补 BOM、每次审计。
  if (runOpsWrite) {
    if (!writeWhitelist.length) {
      log("write tool skipped: config.writeWhitelist empty");
    } else {
      import("@deepseek-ai/dsh-tools")
        .then(({ defineTool }) => {
          if (!ctx.tools || typeof ctx.tools.register !== "function") {
            log("write tool skipped: ctx.tools unavailable");
            return;
          }
          ctx.tools.register(
            defineTool({
              name: "ops_write",
              description:
                "Write ONE file inside a configured path whitelist (host-side, bypasses the session sandbox). Not a general file writer: the path must be absolute and match config.writeWhitelist; traversal and .dsh/profiles/node_modules are refused; content is size-capped; .json must parse; .ps1 gets a UTF-8 BOM; every call is audited.",
              parameters: {
                path: { type: "string", description: "Absolute file path; must be inside the configured writeWhitelist" },
                content: { type: "string", description: "Full new file content" },
                encoding: { type: "string", description: 'optional: "utf8" (no BOM) or "utf8bom" (default for .ps1/.cmd)' },
              },
              output: {
                schema: { type: "object", additionalProperties: true },
                render: (_args, value) => [{ type: "text", text: JSON.stringify(value, null, 2) }],
              },
              async execute(args) {
                const file = String(args?.path ?? "");
                const verdict = isWritePathAllowed(file, writeWhitelist);
                if (!verdict.ok) {
                  log(`ops_write deny path=${file} reason=${verdict.reason}`);
                  return { ok: false, path: file, error: verdict.reason };
                }
                const prep = prepareWriteContent(file, args?.content, { encoding: args?.encoding });
                if (!prep.ok) {
                  log(`ops_write deny path=${file} reason=${prep.reason}`);
                  return { ok: false, path: file, error: prep.reason };
                }
                let oldHash = "";
                let prevText = "";
                try {
                  const prevBuf = readFileSync(file);
                  oldHash = createHash("sha256").update(prevBuf).digest("hex");
                  prevText = prevBuf.toString("utf8");
                } catch { oldHash = ""; }
                // 2026-12-11: 保留原文件行尾（CRLF 笔记不再被写成 LF）
                const body = preserveWriteEol(prep.content, prevText);
                try {
                  writeFileSync(file, body, { encoding: "utf8" });
                } catch (e) {
                  log(`ops_write fail path=${file} error=${e?.message ?? String(e)}`);
                  return { ok: false, path: file, error: e?.message ?? String(e) };
                }
                let newHash = "";
                try { newHash = createHash("sha256").update(readFileSync(file)).digest("hex"); } catch {}
                const bytes = Buffer.byteLength(body, "utf8");
                log(`ops_write ok path=${file} bytes=${bytes} old=${oldHash.slice(0, 12) || "-"} new=${newHash.slice(0, 12)}`);
                return { ok: true, path: file, bytes, oldHash, newHash };
              },
            }),
          );
          log(`write tool registered: ops_write whitelist=${writeWhitelist.length}`);
        })
        .catch((err) => log(`write tool skipped: ${err?.message ?? String(err)}`));
    }
  }
}
