// 组件：窄工具（exec-tools）。
// 注册宿主侧工具 ops_run / ops_write / ops_status（分别由 narrowTool、writeTool、statusTool 开启），
// 以及 ops_run 的调用方工作区/会话授权（tools/pre-execute）；授权跟着工具走，关掉 write-gates 不影响它。
import { applyComponent } from "./index.mjs";

export const name = "dsh-ops-conventions/exec-tools";
export const inject = ["agents", "tools"];

export function apply(ctx, config = {}) {
  return applyComponent(ctx, config, "exec-tools");
}
