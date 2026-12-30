// 组件：回复门（reply-gates）。
// agent/pre-step 里扫描上一条回复：replyChecks、@HH:mm 时效（replyTimeCheck），
// 命中后注入修正提醒并记录回复违规（供 write-gates 的 replyCheckBlock 使用）。
import { applyComponent } from "./index.mjs";

export const name = "dsh-ops-conventions/reply-gates";
export const inject = ["agents", "tools"];

export function apply(ctx, config = {}) {
  return applyComponent(ctx, config, "reply-gates");
}
