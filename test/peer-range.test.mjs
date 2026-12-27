// peer-range.mjs 的语义用例：npm 预发布规则是本仓最容易推错的一段。
import test from "node:test";
import assert from "node:assert/strict";

import { compareVersions, parseRange, parseVersion, satisfies } from "../peer-range.mjs";

// 本仓当前真实声明（package.json peerDependencies 的原文，改那边这里同步）
const RANGE =
  ">=0.1.0-rc.6 <0.2.0-0 || >=0.2.0-rc.1 <0.2.1-0 || >=0.2.1-rc.1 <0.2.2-0 || >=0.2.2-rc.1 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0";

test("版本比较：预发布小于同号正式版", () => {
  assert.equal(compareVersions("1.0.0-rc.1", "1.0.0"), -1);
  assert.equal(compareVersions("1.0.0", "1.0.0-rc.1"), 1);
  assert.equal(compareVersions("1.0.0-rc.1", "1.0.0-rc.1"), 0);
});

test("版本比较：数字标识符小于字母标识符，前缀短的小", () => {
  assert.equal(compareVersions("1.0.0-0", "1.0.0-rc.1"), -1);
  assert.equal(compareVersions("1.0.0-alpha", "1.0.0-alpha.1"), -1);
  assert.equal(compareVersions("1.0.0-alpha.1", "1.0.0-alpha.beta"), -1);
  assert.equal(compareVersions("1.0.0-rc.2", "1.0.0-rc.10"), -1);
});

test("旧分支仍被当前区间接受（0.1 / 0.2 / 0.3）", () => {
  assert.equal(satisfies("0.2.2-rc.5", RANGE), true);
  assert.equal(satisfies("0.3.0-rc.5", RANGE), true);
  assert.equal(satisfies("0.1.5", RANGE), true);
  assert.equal(satisfies("0.2.0", RANGE), true);
});

test("适配 0.4 后：0.3 仍被接受，0.4.0 预发布与正式版被接受，0.5 不被接受", () => {
  assert.equal(satisfies("0.3.0-rc.1", RANGE), true);
  assert.equal(satisfies("0.3.0-rc.2", RANGE), true);
  assert.equal(satisfies("0.3.0", RANGE), true);
  assert.equal(satisfies("0.4.0-rc.1", RANGE), true);
  assert.equal(satisfies("0.4.0", RANGE), true);
  assert.equal(satisfies("0.5.0-rc.1", RANGE), false);
  assert.equal(satisfies("0.5.0", RANGE), false);
});

test("更高 patch 的预发布默认也不在区间内（npm 规则，容易误以为放行）", () => {
  assert.equal(satisfies("0.2.3-rc.1", RANGE), false);
  // 下界写了 rc，不等于同线其它预发布也放行
  assert.equal(satisfies("0.3.1-rc.1", RANGE), false);
  assert.equal(satisfies("0.3.1", RANGE), true);
  assert.equal(satisfies("0.4.1-rc.1", RANGE), false);
  assert.equal(satisfies("0.4.1", RANGE), true);
});

test("不支持的区间语法直接抛错，不静默当成等号", () => {
  assert.throws(() => satisfies("1.0.0", "^1.0.0"), RangeError);
  assert.throws(() => satisfies("1.0.0", "~1.2.3"), RangeError);
  assert.throws(() => satisfies("1.0.0", "1.x"), RangeError);
  assert.throws(() => parseRange(""), RangeError);
  assert.throws(() => parseRange(">=1.0.0 ||"), RangeError);
});

test("解析：比较式逐条拆开，裸版本当等号", () => {
  const [set] = parseRange(">=1.2.3 <2.0.0-0");
  assert.deepEqual(
    set.map((c) => [c.op, c.version.raw]),
    [
      [">=", "1.2.3"],
      ["<", "2.0.0-0"],
    ],
  );
  assert.deepEqual(parseRange("1.2.3")[0][0].op, "=");
  assert.equal(parseVersion("v1.2.3-rc.1").pre[0], "rc");
});
