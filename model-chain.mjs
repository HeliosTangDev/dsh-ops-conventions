// 组件：自动换模型（model-chain）。
// 新会话（启动）选模型优先级链的链首；额度/限流类失败后按链单向前进到下一项。
// 共享核心、跨组件状态与配置解析都在 index.mjs；本文件只声明组件入口。
import { applyComponent } from "./index.mjs";

export const name = "dsh-ops-conventions/model-chain";
export const inject = ["agents", "tools"];

export function apply(ctx, config = {}) {
  return applyComponent(ctx, config, "model-chain");
}
