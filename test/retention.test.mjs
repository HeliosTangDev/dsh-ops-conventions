import test from "node:test";
import assert from "node:assert/strict";
import { selectStaleBackups } from "../retention.mjs";

test("备份保留：只删最旧，保留最新 keep 个", () => {
  const names = [
    "package.json.bak-20261101-000000",
    "package.json.bak-20261102-000000",
    "package.json.bak-20261103-000000",
    "package.json.bak-20261104-000000",
    "package.json.bak-20261105-000000",
    "package.json.bak-20261106-000000",
  ];
  assert.deepEqual(selectStaleBackups(names, 5), ["package.json.bak-20261101-000000"]);
  assert.deepEqual(selectStaleBackups(names, 6), []);
});

test("备份保留：少于上限不删；keep 非法按 1 处理", () => {
  assert.deepEqual(selectStaleBackups(["a.bak-1", "a.bak-2"], 5), []);
  assert.deepEqual(selectStaleBackups(["a.bak-1", "a.bak-2", "a.bak-3"], 0), ["a.bak-1", "a.bak-2"]);
  assert.deepEqual(selectStaleBackups([], 5), []);
  assert.deepEqual(selectStaleBackups(null, 5), []);
});
