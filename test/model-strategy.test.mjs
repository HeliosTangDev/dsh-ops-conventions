// 模型交互策略清单：解析与匹配纯逻辑
import test from "node:test";
import assert from "node:assert/strict";
import { parseModelStrategies, pickModelStrategy, habitCandidate } from "../rule.mjs";

const DOC = [
  "# 标题与说明",
  "",
  "改版规则：改文件即新版本。",
  "",
  "## 默认",
  "默认保守档：先问清范围与假设。",
  "",
  "## DeepSeek-Flash",
  "Flash 档：需求不清晰先问清，清晰就直接做。",
  "",
  "## deepseek-official/deepseek-v4-pro",
  "Pro 档：开放业务任务可多依赖规划。",
  "",
].join("\n");

test("parses level-2 sections and ignores preamble", () => {
  const map = parseModelStrategies(DOC);
  assert.equal(map.size, 3);
  assert.match(map.get("默认"), /默认保守档/);
  assert.match(map.get("deepseek-flash"), /Flash 档/);
  assert.match(map.get("deepseek-official/deepseek-v4-pro"), /Pro 档/);
});

test("matches model name case-insensitively", () => {
  const map = parseModelStrategies(DOC);
  assert.match(pickModelStrategy(map, "DeepSeek-Flash", "minimax-cn"), /Flash 档/);
  assert.match(pickModelStrategy(map, "DEEPSEEK-FLASH", "deepseek-official"), /Flash 档/);
});

test("prefers provider/model entry over bare model", () => {
  const doc = "## deepseek-v4-pro\nbare\n\n## deepseek-official/deepseek-v4-pro\nprovider exact\n\n## 默认\ndefault\n";
  const map = parseModelStrategies(doc);
  assert.equal(pickModelStrategy(map, "deepseek-v4-pro", "deepseek-official"), "provider exact");
  assert.equal(pickModelStrategy(map, "deepseek-v4-pro", "other"), "bare");
});

test("unknown or empty model falls back to default", () => {
  const map = parseModelStrategies(DOC);
  assert.match(pickModelStrategy(map, "some-new-model", "x"), /默认保守档/);
  assert.match(pickModelStrategy(map, "", "x"), /默认保守档/);
  assert.equal(pickModelStrategy(parseModelStrategies(""), "x"), "");
});

test("malformed or section-less text is safe", () => {
  assert.equal(parseModelStrategies("").size, 0);
  assert.equal(parseModelStrategies("no headings here").size, 0);
});

test("model strategy injection is not a user habit candidate", () => {
  // 注入块很长，校正词常在后半段；截断前 200 字作 marker 时为空，但 habitCandidate 检查全文
  const injected = "[模型交互策略] 当前模型：minimax-cn/DeepSeek-Flash\n官方定位……" + "内容".repeat(120) + "应该";
  assert.equal(habitCandidate("user", "user/message", injected), "");
});
