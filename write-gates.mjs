// 组件：写入门禁（write-gates）。
// tools/pre-execute 守卫链（INDEX 已读、待办校验器、结构门、预规划门、裸写禁区、
// 裸调用拦截、回复合规门、待办段核对门）与 tools/result 的会话已读/写入计数。
// 依赖 exec-tools 的裸写/裸调用门与 reply-gates 的回复违规记录在运行时按组件是否挂载判定。
import { applyComponent } from "./index.mjs";

export const name = "dsh-ops-conventions/write-gates";
export const inject = ["agents", "tools"];

export function apply(ctx, config = {}) {
  return applyComponent(ctx, config, "write-gates");
}
