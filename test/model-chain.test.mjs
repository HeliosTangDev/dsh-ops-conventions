// 自动换模型（模型优先级链）纯函数用例（2027-01-01）。
// 先 RED 后 GREEN：覆盖链清洗、按完整选择取下一项、触发失败码与边界。
import test from "node:test";
import assert from "node:assert/strict";
import {
  MODEL_CHAIN_DEFAULT_CODES,
  normalizeModelChain,
  normalizeModelChainCodes,
  nextModelInChain,
  isModelChainError,
} from "../rule.mjs";

const chain = [
  { provider: "p1", model: "m1", reasoningEffort: "high" },
  { provider: "p1", model: "m1", reasoningEffort: "low" },
  { provider: "p2", model: "m2" },
];

test("model-chain 纯函数：链条目只保留有效 provider/model/effort 并去空白", () => {
  assert.deepEqual(normalizeModelChain(null), []);
  assert.deepEqual(normalizeModelChain("bad"), []);
  assert.deepEqual(normalizeModelChain(chain), chain);
  assert.deepEqual(
    normalizeModelChain([
      null,
      "x",
      { provider: " ", model: "m2" },
      { provider: "p2", model: " " },
      { provider: " p1 ", model: " m1 ", reasoningEffort: " high " },
      { provider: "p2", model: "m2", reasoningEffort: "" },
      { provider: "p3", model: "m3", reasoningEffort: 5 },
    ]),
    [
      { provider: "p1", model: "m1", reasoningEffort: "high" },
      { provider: "p2", model: "m2" },
      { provider: "p3", model: "m3" },
    ],
  );
});

test("model-chain 纯函数：按 provider/model/effort 完整匹配取下一项；末尾、链外、缺省不匹配返回 null", () => {
  assert.deepEqual(nextModelInChain(chain, { provider: "p1", model: "m1", reasoningEffort: "high" }), chain[1]);
  assert.deepEqual(nextModelInChain(chain, { provider: "p1", model: "m1", reasoningEffort: "low" }), chain[2]);
  assert.equal(nextModelInChain(chain, { provider: "p2", model: "m2" }), null, "最后一项不换");
  assert.equal(nextModelInChain(chain, { provider: "p1", model: "m1" }), null, "缺省 effort 不等于显式 high/low");
  assert.equal(nextModelInChain(chain, { provider: "p2", model: "m2", reasoningEffort: "high" }), null, "effort 不同视为链外");
  assert.equal(nextModelInChain(chain, { provider: "p9", model: "x" }), null, "链外模型不干预");
  assert.equal(nextModelInChain([], chain[0]), null, "空链不换");
  assert.equal(nextModelInChain(chain, null), null);
  const got = nextModelInChain(chain, { provider: "p1", model: "m1", reasoningEffort: "high" });
  assert.notEqual(got, chain[1], "返回副本，避免调用方改到配置");
});

test("model-chain 纯函数：只对 error 的额度/限流失败码触发，可配置 codes", () => {
  assert.deepEqual(MODEL_CHAIN_DEFAULT_CODES, ["QUOTA", "ACCOUNT_QUOTA", "RATE_LIMIT"]);
  assert.equal(isModelChainError({ kind: "error", failure: { code: "QUOTA" } }), true);
  assert.equal(isModelChainError({ kind: "error", failure: { code: " account_quota " } }), true);
  assert.equal(isModelChainError({ kind: "error", failure: { code: "RATE_LIMIT" } }), true);
  assert.equal(isModelChainError({ kind: "error", failure: { code: "AUTH" } }), false);
  assert.equal(isModelChainError({ kind: "error", failure: { code: "CONTEXT_WINDOW_EXCEEDED" } }), false);
  assert.equal(isModelChainError({ kind: "error", failure: { code: "ABORTED" } }), false);
  assert.equal(isModelChainError({ kind: "error", failure: {} }), false);
  assert.equal(isModelChainError({ kind: "aborted", failure: { code: "QUOTA" } }), false, "用户取消不算");
  assert.equal(isModelChainError(null), false);
  assert.equal(isModelChainError({ kind: "error", failure: { code: "SERVER" } }, ["SERVER"]), true);
  assert.equal(isModelChainError({ kind: "error", failure: { code: "QUOTA" } }, ["SERVER"]), false);
  assert.deepEqual(normalizeModelChainCodes(undefined), ["QUOTA", "ACCOUNT_QUOTA", "RATE_LIMIT"]);
  assert.deepEqual(normalizeModelChainCodes(["quota", " RATE_LIMIT ", "quota", "", 5]), ["QUOTA", "RATE_LIMIT"]);
  assert.deepEqual(normalizeModelChainCodes([]), []);
  assert.deepEqual(normalizeModelChainCodes("bad"), ["QUOTA", "ACCOUNT_QUOTA", "RATE_LIMIT"]);
});

test("model-chain 纯函数：Auto 的省略档位与显式 auto 互相匹配；显式 high/low 不混配", () => {
  const autoOmitted = [
    { provider: "p1", model: "m1" },
    { provider: "p2", model: "m2" },
  ];
  assert.deepEqual(
    nextModelInChain(autoOmitted, { provider: "p1", model: "m1", reasoningEffort: "auto" }),
    autoOmitted[1],
    "设置页写出的省略档位要匹配当前 auto",
  );
  assert.deepEqual(
    nextModelInChain(autoOmitted, { provider: "p1", model: "m1", reasoningEffort: "" }),
    autoOmitted[1],
    "空串等价于省略档位",
  );
  const autoExplicit = [
    { provider: "p1", model: "m1", reasoningEffort: "auto" },
    { provider: "p2", model: "m2" },
  ];
  assert.deepEqual(
    nextModelInChain(autoExplicit, { provider: "p1", model: "m1" }),
    autoExplicit[1],
    "链项显式 auto 要匹配当前省略档位",
  );
  assert.equal(
    nextModelInChain(
      [
        { provider: "p1", model: "m1", reasoningEffort: "high" },
        { provider: "p2", model: "m2" },
      ],
      { provider: "p1", model: "m1", reasoningEffort: "auto" },
    ),
    null,
    "auto 不能匹配显式 high",
  );
  assert.equal(
    nextModelInChain(autoOmitted, { provider: "p1", model: "m1", reasoningEffort: "high" }),
    null,
    "显式 high 不能匹配省略档位",
  );
});
