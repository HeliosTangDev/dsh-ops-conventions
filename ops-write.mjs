// 组件：宿主侧受控写文件 ops_write。
// 2027-01-01 从 exec-tools 拆出：组件行启停即 ops_write 的总开关（不再看 writeTool 子开关）。
// 仍需配置 writeWhitelist（允许写入的路径白名单）；权限校验与审计在工具本身。
import { applyComponent } from "./index.mjs";

export const name = "dsh-ops-conventions/ops-write";
export const inject = ["agents", "tools"];

export function apply(ctx, config = {}) {
  return applyComponent(ctx, config, "ops-write");
}
