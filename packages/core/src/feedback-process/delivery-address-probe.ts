/**
 * COMM-01-02（2026-11-30，NEXT60 R29）：**投递地址探测**的真实实现。
 *
 * 缺口：`DeliveryWorker` 早已支持 `isRecipientAddressKnown`（未登记收件人 ⇒
 * `recipient-not-a-known-agent`，不投递），但**生产入口从未提供该钩子** ⇒ 未知地址在真实投递路径上
 * 只会一直"忙碌重试"，不会被判为未知地址。
 *
 * 本模块提供与个体登记表一致的口径：**存在且未被回收**才算已知地址。
 * 读不到登记目录 ⇒ `false`（fail-closed：不把未知当已知投递出去）。
 */
import { AgentCreationRegistry } from "../orchestration/agent-parent-binding-store.js";

export type DeliveryAddressProbe = (recipientId: string) => Promise<boolean>;

export function createDeliveryAddressProbe(input: {
  baseDirectory: string;
}): DeliveryAddressProbe {
  const registry = new AgentCreationRegistry({ stateDirectory: input.baseDirectory });
  return async (recipientId: string): Promise<boolean> => {
    const trimmed = recipientId.trim();
    if (trimmed === "") return false;
    try {
      const record = await registry.getRecord(trimmed);
      return record !== null && record.recycledAtIso === null;
    } catch {
      /** 登记表读不到 ⇒ fail-closed（不把未知地址当成已知）。 */
      return false;
    }
  };
}
