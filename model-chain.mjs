// 组件：自动换模型（model-chain）。
// 新会话（启动）选模型优先级链的链首；额度/限流类失败后按链单向前进到下一项。
// 共享核心、跨组件状态与配置解析都在 index.mjs；本文件只声明组件入口。
import z from "@deepseek-ai/schemastery";
import { applyComponent } from "./index.mjs";

export const name = "dsh-ops-conventions/model-chain";
export const inject = ["agents", "tools"];

// 2027-01-01 设置页：dsh-settings 只暴露 volatile 字段。两个字段设为 volatile 后，
// DSH 设置页的配置表单可读写它们（modelChain 由 client.js 的下拉+排序页编辑），
// 插件在事件发生时用 .get() 读最新值，所以保存后无需重启插件即可生效。
export const Config = z
  .object({
    modelChain: z
      .array(
        z.object({
          provider: z.string().required(),
          model: z.string().required(),
          reasoningEffort: z.string(),
        }),
      )
      .default([])
      .volatile(),
    modelChainCodes: z.array(z.string()).default(["QUOTA", "ACCOUNT_QUOTA", "RATE_LIMIT"]).volatile(),
  });

export function apply(ctx, config = {}) {
  return applyComponent(ctx, config, "model-chain");
}
