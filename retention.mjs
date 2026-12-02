// 备份保留策略（纯函数，2026-12-02）：所有备份只保留固定数量。
// 命名约定：`<原文件名>.bak-<YYYYMMDD-HHMMSS>`，字典序=时间序，故按字典序排序即可删最旧。
export function selectStaleBackups(names, keep = 5) {
  const list = (Array.isArray(names) ? names : []).filter((n) => typeof n === "string");
  const k = Number.isFinite(Number(keep)) && Number(keep) > 0 ? Number(keep) : 1;
  const sorted = list.slice().sort();
  return sorted.length > k ? sorted.slice(0, sorted.length - k) : [];
}
