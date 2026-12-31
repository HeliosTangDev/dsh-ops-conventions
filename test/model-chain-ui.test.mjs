// model-chain 设置页（client.js）契约与纯函数用例（2027-01-01）。
// client.js 是 DSH 的浏览器端脚本（window.__ModuleLoader__.load），这里用 vm 加载并只测不依赖 DOM 的部分。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("..", import.meta.url));

function loadClient() {
  let def;
  const window = {
    __ModuleLoader__: {
      load(d) {
        def = d;
      },
    },
  };
  // 用本 realm 执行：client.js 返回的数组/对象要和测试里的 deepEqual 原型一致。
  const previousWindow = globalThis.window;
  globalThis.window = window;
  try {
    vm.runInThisContext(readFileSync(join(root, "client.js"), "utf8"), { filename: "client.js" });
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
  assert.ok(def, "client.js 应调用 window.__ModuleLoader__.load");
  const ReactStub = {
    createElement: (...args) => args,
    useState: (v) => [typeof v === "function" ? v() : v, () => {}],
    useEffect: () => {},
    useMemo: (f) => f(),
    useCallback: (f) => f,
  };
  const req = (name) => {
    if (name === "react") return ReactStub;
    throw new Error(`unexpected require ${name}`);
  };
  const plugin = def.factory(req);
  return { def, plugin };
}

test("客户端契约：模块 id=包名、声明服务注入、注册 model-chain 行配置 slot", () => {
  const { def, plugin } = loadClient();
  assert.equal(def.id, "dsh-ops-conventions", "DSH 客户端半区只挂在包名行上");
  for (const s of ["slots", "configForms", "modelDirectories"]) {
    assert.ok(plugin.inject.includes(s), `client plugin 缺少 inject: ${s}`);
  }
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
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

  let registered;
  const handle = {
    getSnapshot: () => ({ status: "ready", value: { modelChain: [] }, revision: 1, writable: true }),
    subscribe: () => () => {},
  };
  const ctx = {
    slots: {
      inject(name, cb) {
        assert.equal(name, "plugins.row.config");
        const off = cb();
        return typeof off === "function" ? off : () => {};
      },
      register(options, component) {
        registered = { options, component };
        return () => {};
      },
    },
    configForms: {
      get(id) {
        assert.equal(id, "dsh-ops-conventions-model-chain");
        return handle;
      },
    },
    modelDirectories: {
      catalogState: {
        getSnapshot: () => ({ status: "idle", value: null, error: null }),
        subscribe: () => () => {},
      },
      pickerGroups: (g) => g,
      readCatalog: () => Promise.resolve(),
      refreshCatalog: () => Promise.resolve(),
    },
  };
  plugin.apply(ctx);
  assert.ok(registered, "应注册 plugins.row.config");
  assert.equal(registered.options.name, "plugins.row.config");
  assert.equal(registered.options.key, "dsh-ops-conventions#dsh-ops-conventions-model-chain");
  assert.equal(registered.component({ view: "summary" }), null, "summary 视图不能把整页渲染进描述行");
});

test("客户端纯函数：链清洗与校验、添加去重", () => {
  const { plugin } = loadClient();
  const p = plugin.__pure;
  assert.ok(p, "factory 返回值应挂 __pure 供测试使用");
  assert.deepEqual(p.normalizeChain(null), []);
  assert.deepEqual(
    p.normalizeChain([
      null,
      { provider: " ", model: "m" },
      { provider: "p1", model: " m1 ", reasoningEffort: " high " },
      { provider: "p2", model: "m2", reasoningEffort: "" },
    ]),
    [
      { provider: "p1", model: "m1", reasoningEffort: "high" },
      { provider: "p2", model: "m2" },
    ],
  );
  assert.equal(p.validateChain("bad").ok, false);
  assert.equal(p.validateChain([{ provider: "p1" }]).ok, false);
  assert.deepEqual(p.validateChain([{ provider: "p1", model: "m1" }]), {
    ok: true,
    chain: [{ provider: "p1", model: "m1" }],
  });

  let r = p.addChainItem([], { provider: "p1", model: "m1" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.chain, [{ provider: "p1", model: "m1" }]);
  r = p.addChainItem(r.chain, { provider: "p1", model: "m1" });
  assert.equal(r.ok, false, "同一 provider/model/缺省档位不应重复添加");
  assert.equal(r.chain.length, 1);
  r = p.addChainItem(r.chain, { provider: "p1", model: "m1", reasoningEffort: "high" });
  assert.equal(r.ok, true, "同模型不同档位是链上的不同选择");
  assert.deepEqual(r.chain[1], { provider: "p1", model: "m1", reasoningEffort: "high" });
});

test("客户端纯函数：上移/下移/删除/改档位都不改原数组", () => {
  const { plugin } = loadClient();
  const p = plugin.__pure;
  const a = { provider: "p1", model: "a" };
  const b = { provider: "p2", model: "b" };
  const c = { provider: "p3", model: "c" };
  const chain = [a, b, c];
  assert.deepEqual(p.moveChainItem(chain, 0, 1).map((x) => x.model), ["b", "a", "c"]);
  assert.deepEqual(p.moveChainItem(chain, 2, 1).map((x) => x.model), ["a", "b", "c"], "越界不动");
  assert.deepEqual(p.moveChainItem(chain, 0, -1).map((x) => x.model), ["a", "b", "c"], "越界不动");
  assert.deepEqual(chain.map((x) => x.model), ["a", "b", "c"], "原数组不变");
  assert.deepEqual(p.removeChainItem(chain, 1).map((x) => x.model), ["a", "c"]);
  assert.deepEqual(chain.map((x) => x.model), ["a", "b", "c"], "原数组不变");
  assert.deepEqual(p.setChainEffort(chain, 0, "high")[0], { provider: "p1", model: "a", reasoningEffort: "high" });
  assert.deepEqual(p.setChainEffort([{ ...a, reasoningEffort: "high" }, b], 0, "")[0], a, "空档位 = Auto，写回时省略字段");
  assert.equal(chain[1].reasoningEffort, undefined, "原数组不变");
});
