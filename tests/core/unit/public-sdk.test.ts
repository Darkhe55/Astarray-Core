/**
 * T07D-08 测试：Public SDK、桥接端口与依赖方向。
 * 验收：SDK 只暴露公共 DTO（无凭据/内部字段）；桥接契约冻结
 * （认证主体/来源/任务信封/工具映射/权限复检）；依赖方向
 * （Core 不依赖 TUI/GUI；消费者不引用 packages/ 源码路径）。
 * T07D-R1-01 起：应用必须从公开 exports 创建，并委托真实控制器。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ASTARRAY_SDK_VERSION,
  AstarrayApplicationFacade,
  AgentCreationRegistry,
} from "../../../packages/core/src/public-sdk.js";
import {
  assertBridgeRequestValid,
  externalHarnessBridgeRequestSchema,
} from "../../../packages/core/src/orchestration/external-harness-bridge-port.js";

let stateDirectory: string;

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-sdk-"));
});

afterEach(async () => {
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 5 });
});

describe("AstarrayApplicationFacade（Public SDK）", () => {
  it("从公开入口创建应用：会话/提交/查询/订阅/关闭（公共 DTO 无内部字段）", async () => {
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
    });
    const receivedEvents: Array<{ eventType: string }> = [];
    const subscription = facade.subscribe((event) => {
      receivedEvents.push(event);
    });
    const session = facade.createSession({ sessionId: "session-1", mode: "assist" });
    expect(session).toEqual({ sessionId: "session-1", mode: "assist", status: "idle" });

    const result = await facade.submitTask({
      sessionId: "session-1",
      taskIdentifier: "task-1",
      prompt: "分析项目",
    });
    expect(result.status).toBe("accepted");
    expect(result.missionIdentifier).not.toBeNull();

    const queried = await facade.queryTask({
      sessionId: "session-1",
      taskIdentifier: "task-1",
    });
    expect(["running", "blocked", "done", "failed", "cancelled"]).toContain(queried.status);
    expect(receivedEvents.length).toBeGreaterThanOrEqual(2);
    subscription.unsubscribe();

    await facade.shutdown();
    expect(facade.isClosed).toBe(true);
    expect(() => facade.createSession({ sessionId: "x", mode: "assist" })).toThrow(
      /已关闭/,
    );
  });

  it("submitTask 执行根：合法绝对目录可用；相对/不存在 ⇒ 拒绝", async () => {
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
    });
    facade.createSession({ sessionId: "session-1", mode: "assist" });
    const projectDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-root-"));
    try {
      const accepted = await facade.submitTask({
        sessionId: "session-1",
        taskIdentifier: "task-root",
        prompt: "在项目根内执行",
        projectIdentifier: "project-root",
        workspaceRootPath: projectDirectory,
      });
      expect(accepted.status).toBe("accepted");
      await expect(
        facade.submitTask({
          sessionId: "session-1",
          taskIdentifier: "task-relative",
          prompt: "相对路径",
          workspaceRootPath: "relative/path",
        }),
      ).rejects.toThrow(/执行根必须是绝对路径/);
      await expect(
        facade.submitTask({
          sessionId: "session-1",
          taskIdentifier: "task-missing",
          prompt: "不存在",
          workspaceRootPath: path.join(projectDirectory, "missing-subdirectory"),
        }),
      ).rejects.toThrow(/执行根不存在或不是目录/);
    } finally {
      await fs.rm(projectDirectory, { recursive: true, force: true, maxRetries: 5 });
      await facade.shutdown();
    }
  });
  it("submitTask 目标 Agent：未登记/已回收 ⇒ 拒绝；已登记 ⇒ 受理", async () => {
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
    });
    facade.createSession({ sessionId: "session-1", mode: "assist" });
    await expect(
      facade.submitTask({
        sessionId: "session-1",
        taskIdentifier: "task-agent-missing",
        prompt: "目标不存在",
        targetAgentInstanceIdentifier: "agent-missing",
      }),
    ).rejects.toThrow(/目标 Agent 不存在或已回收/);

    const registry = new AgentCreationRegistry({ stateDirectory });
    await registry.registerCreatedAgent({
      agentInstanceId: "agent-ok",
      createdByAgentInstanceId: null,
    });
    const accepted = await facade.submitTask({
      sessionId: "session-1",
      taskIdentifier: "task-agent-ok",
      prompt: "目标存在",
      targetAgentInstanceIdentifier: "agent-ok",
    });
    expect(accepted.status).toBe("accepted");
    await facade.shutdown();
  });
  it("澄清请求：facade 可列出并回答（持久化）", async () => {
    const facade = await AstarrayApplicationFacade.create({ stateDirectory, mode: "assist" });
    const { UserClarificationStore } = await import(
      "../../../packages/core/src/orchestration/user-clarification.js"
    );
    const store = new UserClarificationStore({ baseDirectory: stateDirectory });
    const request = await store.register({
      ownerAgentInstanceId: "agent-1",
      taskIdentifier: "T-1",
      projectIdentifier: "p1",
      questionText: "选哪个？",
      candidates: [
        { candidateIdentifier: "a", label: "A", value: "a", isRecommended: true },
      ],
      createdAtIso: "2026-10-25T00:00:00.000Z",
    });
    expect(await facade.listPendingClarifications("p1")).toHaveLength(1);
    const answered = await facade.answerClarification({
      clarificationIdentifier: request.clarificationIdentifier,
      answer: "a",
    });
    expect(answered.status).toBe("answered");
    expect(await facade.listPendingClarifications("p1")).toHaveLength(0);
    await facade.shutdown();
  });
  it("submitTask 可把任务归属到指定项目（GUI 多项目）", async () => {
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
    });
    facade.createSession({ sessionId: "session-1", mode: "assist" });
    const accepted = await facade.submitTask({
      sessionId: "session-1",
      taskIdentifier: "task-project",
      prompt: "归属到项目 A",
      projectIdentifier: "project-alpha",
    });
    expect(accepted.status, `实际 status=${accepted.status}`).toBe("accepted");
    const history = await facade.queryMissionHistory();
    const mission = history.entries.find(
      (entry) => entry.missionIdentifier === accepted.missionIdentifier,
    );
    expect(
      mission?.projectIdentifier,
      `未找到 mission 或字段缺失：entries=${history.entries.length}`,
    ).toBe("project-alpha");
    await facade.shutdown();
  });
  it("SDK 版本与公共 DTO 不携带凭据/内部字段", async () => {
    expect(ASTARRAY_SDK_VERSION).toBe("0.1.0");
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "devolve",
    });
    const session = facade.createSession({ sessionId: "s", mode: "devolve" });
    const serialized = JSON.stringify(session);
    expect(serialized).not.toContain("apiKey");
    expect(serialized).not.toContain("nonce");
    expect(serialized).not.toContain("credential");
    await facade.shutdown();
  });
  it("TOOL-GROUP-01：skill 目录/启用状态往返；未知 skill ⇒ 拒绝；关闭后拒绝", async () => {
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
    });
    const diagnostics = facade.getRuntimeDiagnostics();
    const catalog = await facade.listSkillCatalog();
    expect(Array.isArray(catalog)).toBe(true);
    for (const entry of catalog) {
      expect(typeof entry.skillIdentifier).toBe("string");
      expect(typeof entry.temporaryToolCount).toBe("number");
      expect(typeof entry.hasPromptTrack).toBe("boolean");
    }
    // 默认全部关闭（空集合），与"未启用 skill 的工具不暴露"一致。
    const initial = await facade.listAgentEnabledSkills({
      agentInstanceIdentifier: diagnostics.mainAgentInstanceId,
    });
    expect(initial).toEqual([]);
    const enabledIdentifiers = catalog.map((entry) => entry.skillIdentifier);
    await facade.setAgentEnabledSkills({
      agentInstanceIdentifier: diagnostics.mainAgentInstanceId,
      enabledSkillIdentifiers: enabledIdentifiers,
    });
    const after = await facade.listAgentEnabledSkills({
      agentInstanceIdentifier: diagnostics.mainAgentInstanceId,
    });
    expect([...after].sort()).toEqual([...enabledIdentifiers].sort());
    // 关闭全部 ⇒ 回退默认（后续消息不受 skill 影响）。
    await facade.setAgentEnabledSkills({
      agentInstanceIdentifier: diagnostics.mainAgentInstanceId,
      enabledSkillIdentifiers: [],
    });
    expect(
      await facade.listAgentEnabledSkills({
        agentInstanceIdentifier: diagnostics.mainAgentInstanceId,
      }),
    ).toEqual([]);
    await expect(
      facade.setAgentEnabledSkills({
        agentInstanceIdentifier: diagnostics.mainAgentInstanceId,
        enabledSkillIdentifiers: ["skill-not-registered"],
      }),
    ).rejects.toThrow(/未登记的 skill/);
    await facade.shutdown();
    await expect(facade.listSkillCatalog()).rejects.toThrow();
  });
});

describe("ExternalHarnessBridgePort 契约", () => {
  const request = {
    schemaVersion: 1 as const,
    requestIdentifier: "bridge-1",
    bridgeProtocol: "mcp",
    authenticatedPrincipal: "user:alice",
    sourceKind: "user" as const,
    taskEnvelope: {
      taskIdentifier: "task-1",
      scopeDescription: "分析模块",
      acceptanceCriteria: "摘要完整",
    },
    toolMappings: [
      { externalToolName: "read_file", mappedLocalToolName: "project.read" },
    ],
    createdAtIso: "2026-08-19T00:00:00.000Z",
  };

  it("合法桥接请求通过；认证主体/来源校验", () => {
    expect(externalHarnessBridgeRequestSchema.safeParse(request).success).toBe(true);
    expect(() => assertBridgeRequestValid(request)).not.toThrow();
  });

  it("反例：伪造认证主体/用户来源无 user 前缀 → 拒绝", () => {
    expect(
      externalHarnessBridgeRequestSchema.safeParse({
        ...request,
        authenticatedPrincipal: "",
      }).success,
    ).toBe(false);
    expect(() =>
      assertBridgeRequestValid({
        ...request,
        sourceKind: "user",
        authenticatedPrincipal: "agent:evil",
      } as never),
    ).toThrowError(/用户来源桥接必须绑定认证用户主体/);
  });

  it("反例：任务信封缺字段/工具映射空 → 拒绝", () => {
    expect(
      externalHarnessBridgeRequestSchema.safeParse({
        ...request,
        taskEnvelope: { taskIdentifier: "t" },
      }).success,
    ).toBe(false);
    expect(
      externalHarnessBridgeRequestSchema.safeParse({
        ...request,
        toolMappings: [],
      }).success,
    ).toBe(false);
  });
});

describe("依赖方向", () => {
  it("Core 源码不 import TUI/GUI（依赖方向：core 不反向依赖界面）", async () => {
    const { promises: fileSystem } = await import("node:fs");
    const pathModule = await import("node:path");
    const walk = async (directoryPath: string): Promise<string[]> => {
      const files: string[] = [];
      for (const entry of await fileSystem.readdir(directoryPath, { withFileTypes: true })) {
        const entryPath = pathModule.join(directoryPath, entry.name);
        if (entry.isDirectory()) {
          files.push(...(await walk(entryPath)));
        } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
          files.push(entryPath);
        }
      }
      return files;
    };
    const coreSourceFiles = await walk(
      pathModule.join(process.cwd(), "packages", "core", "src"),
    );
    for (const filePath of coreSourceFiles) {
      const content = await fileSystem.readFile(filePath, "utf8");
      for (const forbiddenFragment of ["packages/tui", "UI 包（已迁出）", "../tui", "../gui"]) {
        expect(
          content.includes(forbiddenFragment),
          filePath + " 不得引用 " + forbiddenFragment,
        ).toBe(false);
      }
    }
  });
});





