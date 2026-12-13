// semver 区间判定的最小实现（只覆盖本仓用到的子集）。
//
// 为什么不用 semver 包：本仓 `npm test` 在没有 node_modules 的目录里也要能跑；
// 为什么必须机器判定：DSH 适配的结论是「peer 区间接不接受 0.3.0-rc.1」，
// 手工推预发布上界推反过（见 docs/COMPAT-0.3.md），需要能跑出结果的东西。
//
// 支持：`||` 分段；段内空格分隔 `>=` `<=` `>` `<` `=`（或裸版本）。
// 不支持：`~` `^`、`x` 通配、连字符区间 —— 遇到直接抛 RangeError（宁可报错，不猜）。

const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const OPS = new Set([">=", "<=", ">", "<", "="]);

/** 解析版本号；不合语法抛 RangeError。 */
export function parseVersion(version) {
  const text = String(version ?? "").trim();
  const m = VERSION_RE.exec(text);
  if (!m) throw new RangeError(`不是版本号：${JSON.stringify(version)}`);
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split(".") : [],
    raw: text,
  };
}

const numeric = (id) => /^\d+$/.test(id);

function comparePreIds(a, b) {
  // npm 语义：数字 < 字母；数字按数值比；字母按 ASCII 比；前缀相同则短的小
  if (a === b) return 0;
  const an = numeric(a);
  const bn = numeric(b);
  if (an && bn) return Math.sign(Number(a) - Number(b));
  if (an) return -1;
  if (bn) return 1;
  return a < b ? -1 : 1;
}

function comparePre(a, b) {
  if (!a.length && !b.length) return 0;
  if (!a.length) return 1; // 有预发布 < 无预发布
  if (!b.length) return -1;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const d = comparePreIds(a[i], b[i]);
    if (d !== 0) return d;
  }
  return Math.sign(a.length - b.length);
}

/** 比较两个已解析版本（-1 / 0 / 1）。 */
export function compareParsed(a, b) {
  const d = a.major - b.major || a.minor - b.minor || a.patch - b.patch;
  return d !== 0 ? Math.sign(d) : comparePre(a.pre, b.pre);
}

/** 比较两个版本字符串（-1 / 0 / 1）。 */
export function compareVersions(a, b) {
  return compareParsed(parseVersion(a), parseVersion(b));
}

/** 解析区间为比较式数组的数组（`||` 分段）。 */
export function parseRange(range) {
  const text = String(range ?? "").trim();
  if (!text) throw new RangeError("区间为空");
  return text
    .split("||")
    .map((part) => part.trim())
    .map((part) => {
      if (!part) throw new RangeError(`区间里有空段：${JSON.stringify(range)}`);
      return part.split(/\s+/).map((token) => {
        const m = /^(>=|<=|>|<|=)?(.*)$/.exec(token);
        const op = m[1] ?? "=";
        // 未知符号（~ ^ x 等）会在 parseVersion 处抛错，不静默当成 "="
        return { op, version: parseVersion(m[2]) };
      });
    });
}

const sameTriple = (a, b) => a.major === b.major && a.minor === b.minor && a.patch === b.patch;

function testComparator(v, { op, version }) {
  const d = compareParsed(v, version);
  switch (op) {
    case ">=":
      return d >= 0;
    case "<=":
      return d <= 0;
    case ">":
      return d > 0;
    case "<":
      return d < 0;
    default:
      return d === 0;
  }
}

/**
 * 版本是否满足区间（npm 语义，含预发布规则）。
 * 预发布版本只有在该段里存在「同 major.minor.patch 且自带预发布」的比较式时才可能满足。
 */
export function satisfies(version, range) {
  const v = parseVersion(version);
  return parseRange(range).some((set) => {
    if (!set.every((c) => testComparator(v, c))) return false;
    if (v.pre.length === 0) return true;
    return set.some((c) => c.version.pre.length > 0 && sameTriple(c.version, v));
  });
}
