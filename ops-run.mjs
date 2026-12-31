// 组件：窄工具 ops_run（+ 只读状态工具 ops_status）。
// 2027-01-01 从 exec-tools 拆出：组件行启停即这两个工具的总开关（不再看 narrowTool / statusTool 子开关）。
// 仍需配置 narrowConfigFile（脚本白名单），以及 ops_run 的调用方工作区/会话授权（tools/pre-execute）。
import { applyComponent } from "./index.mjs";

export const name = "dsh-ops-conventions/ops-run";
export const inject = ["agents", "tools"];

export function apply(ctx, config = {}) {
  return applyComponent(ctx, config, "ops-run");
}
