// 组件：门铃注入（bell）。
// 每会话每版本注入一次「读清单」提醒（features.bell 可关），以及模型交互策略注入。
// 共享核心、跨组件状态与配置解析都在 index.mjs；本文件只声明组件入口。
import { applyComponent } from "./index.mjs";

export const name = "dsh-ops-conventions/bell";
export const inject = ["agents", "tools"];

export function apply(ctx, config = {}) {
  return applyComponent(ctx, config, "bell");
}
