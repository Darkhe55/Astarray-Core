/** 13.2 逐级授权路由（纯逻辑）：覆盖链、逐级上报、用户兜底、环与未知发送者。 */
import { describe, expect, it } from "vitest";

import { resolvePermissionAdjudicationRoute } from "../../../packages/core/src/orchestration/permission-adjudication-router.js";

interface FixtureAgent {
  parent: string | null;
  granted: readonly string[] | null;
}

function buildDeps(agents: Record<string, FixtureAgent>) {
  return {
    resolveParentOf: (agentInstanceId: string): string | null =>
      agents[agentInstanceId]?.parent ?? null,
    resolveGrantedToolNames: (
      agentInstanceId: string,
    ): ReadonlyArray<string> | null => agents[agentInstanceId]?.granted ?? null,
  };
}

describe("13.2 逐级授权路由", () => {
  it("直属上级覆盖 ⇒ 直属上级裁决，链路只含它", () => {
    const route = resolvePermissionAdjudicationRoute(
      { requestingAgentInstanceId: "l3", requestedToolName: "write_file" },
      buildDeps({
        l3: { parent: "l2", granted: ["read_file"] },
        l2: { parent: "l1", granted: ["read_file", "write_file"] },
        l1: { parent: null, granted: ["read_file"] },
      }),
    );
    expect(route).toEqual({
      kind: "agent",
      superiorAgentInstanceId: "l2",
      chain: ["l2"],
    });
  });

  it("直属上级不覆盖 ⇒ 逐级上探到第一个覆盖的上级，链路含途经各级", () => {
    const route = resolvePermissionAdjudicationRoute(
      { requestingAgentInstanceId: "l4", requestedToolName: "run_process" },
      buildDeps({
        l4: { parent: "l3", granted: [] },
        l3: { parent: "l2", granted: ["read_file"] },
        l2: { parent: "l1", granted: ["read_file", "run_process"] },
        l1: { parent: null, granted: ["read_file"] },
      }),
    );
    expect(route).toEqual({
      kind: "agent",
      superiorAgentInstanceId: "l2",
      chain: ["l3", "l2"],
    });
  });

  it("到主层仍无人覆盖 ⇒ 用户通道，链路含全部途经上级", () => {
    const route = resolvePermissionAdjudicationRoute(
      { requestingAgentInstanceId: "l3", requestedToolName: "delete_backup" },
      buildDeps({
        l3: { parent: "l2", granted: [] },
        l2: { parent: "l1", granted: ["read_file"] },
        l1: { parent: null, granted: ["read_file"] },
      }),
    );
    expect(route).toEqual({ kind: "user", chain: ["l2", "l1"] });
  });

  it("上级范围未知（null）按不覆盖处理，继续向上", () => {
    const route = resolvePermissionAdjudicationRoute(
      { requestingAgentInstanceId: "l3", requestedToolName: "write_file" },
      buildDeps({
        l3: { parent: "l2", granted: [] },
        l2: { parent: "l1", granted: null },
        l1: { parent: null, granted: ["write_file"] },
      }),
    );
    expect(route).toEqual({
      kind: "agent",
      superiorAgentInstanceId: "l1",
      chain: ["l2", "l1"],
    });
  });

  it("请求方未登记 ⇒ unknown-sender 拒绝", () => {
    const route = resolvePermissionAdjudicationRoute(
      { requestingAgentInstanceId: "ghost", requestedToolName: "write_file" },
      buildDeps({}),
    );
    expect(route.kind).toBe("refused");
    if (route.kind === "refused") expect(route.code).toBe("unknown-sender");
  });

  it("创建关系成环 ⇒ cycle-detected 拒绝", () => {
    const route = resolvePermissionAdjudicationRoute(
      { requestingAgentInstanceId: "a", requestedToolName: "write_file" },
      buildDeps({
        a: { parent: "b", granted: [] },
        b: { parent: "a", granted: [] },
      }),
    );
    expect(route.kind).toBe("refused");
    if (route.kind === "refused") expect(route.code).toBe("cycle-detected");
  });
});
