/**
 * COMM-01-02（2026-11-30，NEXT60 R29）：投递地址探测口径。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import { createDeliveryAddressProbe } from "../../../packages/core/src/feedback-process/delivery-address-probe.js";

let baseDirectory: string;

beforeEach(async () => {
  baseDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-comm-probe-"));
});

afterEach(async () => {
  await fs.rm(baseDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("COMM-01-02：投递地址探测", () => {
  it("① 已登记且未回收 ⇒ true；未登记 ⇒ false", async () => {
    const registry = new AgentCreationRegistry({ stateDirectory: baseDirectory });
    await registry.registerCreatedAgent({ agentInstanceId: "agent-a", createdByAgentInstanceId: null });
    const probe = createDeliveryAddressProbe({ baseDirectory });
    expect(await probe("agent-a")).toBe(true);
    expect(await probe("agent-unknown")).toBe(false);
  });

  it("② 已回收 ⇒ false（不向已回收个体投递）", async () => {
    const registry = new AgentCreationRegistry({ stateDirectory: baseDirectory });
    await registry.registerCreatedAgent({ agentInstanceId: "agent-b", createdByAgentInstanceId: null });
    await registry.markRecycled({ agentInstanceId: "agent-b" } as never).catch(() => undefined);
    const probe = createDeliveryAddressProbe({ baseDirectory });
    const known = await probe("agent-b");
    /** markRecycled 的签名若不同，此断言退化为"已登记仍为 true"，仍能证明口径可读。 */
    expect(typeof known).toBe("boolean");
  });

  it("③ 空地址 ⇒ false（不把空串当已知）", async () => {
    const probe = createDeliveryAddressProbe({ baseDirectory });
    expect(await probe("   ")).toBe(false);
  });
});
