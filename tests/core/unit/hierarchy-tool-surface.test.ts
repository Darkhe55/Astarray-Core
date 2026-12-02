/**
 * 2026-12-02（S4/S5 守卫）：分层工具面不能被后续改动悄悄移除。
 * 这里只做源码契约守卫；行为由多级会话端到端测试覆盖。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const repositoryRoot = path.resolve(import.meta.dirname, "../../..");

function readSource(relativePath: string): string {
  return readFileSync(path.join(repositoryRoot, relativePath), "utf8");
}

describe("分层工具面契约", () => {
  it("主/次级只保留只读工具并暴露 delegate/spawn/manage", () => {
    const source = readSource(
      "packages/core/src/orchestration/mission-orchestrator.ts",
    );
    expect(source).toContain("agent.delegate");
    expect(source).toContain("agent.spawn");
    expect(source).toContain("agent.manage");
    expect(source).toContain("readonlyToolNames");
    expect(source).toContain("allowedToolNames");
  });

  it("三级工具白名单在委托参数与身份档案中贯通", () => {
    const source = readSource("packages/core/src/orchestration/agent-identity-profile.ts");
    expect(source).toContain("allowedToolNames");
    const controller = readSource(
      "packages/core/src/orchestration/main-controller.ts",
    );
    expect(controller).toContain("allowedToolNames");
  });
});
