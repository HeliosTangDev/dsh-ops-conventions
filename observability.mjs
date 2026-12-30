// 组件：观测（observability）。
// 现场状态行、维护报告摘要、事件信号提醒、压缩提示/阈值预警、版本引用核对（versionWarning），
// 以及 session/event 里的习惯收件箱采集与常驻检查刷新（延迟刷新、只跑一次）。
import { applyComponent } from "./index.mjs";

export const name = "dsh-ops-conventions/observability";
export const inject = ["agents", "tools"];

export function apply(ctx, config = {}) {
  return applyComponent(ctx, config, "observability");
}
