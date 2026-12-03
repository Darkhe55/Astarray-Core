import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import type { BuiltinToolExecutionContext } from "../../../packages/core/src/tools/builtins.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import { EnvironmentProposalStore } from "../../../packages/core/src/orchestration/environment-proposal-store.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe("proposeEnvironment 工具", () => {
  it("① 只登记 pending 提案，不安装", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-env-tool-"));
    directories.push(base);
    const state = path.join(base, "state");
    const context = {
      workspaceBoundary: new WorkspaceBoundary(base),
      requestingAgentInstanceId: "agent-child",
      projectIdentifier: "project-a",
      missionIdentifier: "mission-a",
      environmentProposalStore: new EnvironmentProposalStore({ stateDirectory: state }),
    } as unknown as BuiltinToolExecutionContext;
    const result = await executeBuiltinTool(
      "proposeEnvironment",
      JSON.stringify({
        capability: "media.video.transcode",
        disclaimer: "Agent 提议，软件未验证版本适用性。",
        recommendedOptionId: "agent-choice",
        options: [
          {
            optionId: "agent-choice",
            summary: "Agent 当前选择",
            whyNow: "来源与理由",
            packageManager: "agent-selected",
            commands: ["install-command"],
            requestedVersion: "agent-selected",
            sourceUrls: ["https://example.com/source"],
            license: "unknown",
            downloadBytes: 0,
            risks: ["需要网络"],
            rollback: "uninstall-command",
          },
        ],
      }),
      context,
    );
    expect(result.outputText).toContain("\"status\":\"pending\"");
    expect(result.outputText).not.toContain("approved");
  });

  it("② runInstalledEnvironmentCommand 走注入端口", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-env-tool-"));
    directories.push(base);
    const context = {
      workspaceBoundary: new WorkspaceBoundary(base),
      requestingAgentInstanceId: "agent-child",
      runInstalledEnvironmentCommand: async (input: {
        proposalIdentifier: string;
        command: string;
      }) => ({
        proposalIdentifier: input.proposalIdentifier,
        command: input.command,
        exitCode: 0,
        stdout: "ran",
        stderr: "",
      }),
    } as unknown as BuiltinToolExecutionContext;
    const result = await executeBuiltinTool(
      "runInstalledEnvironmentCommand",
      JSON.stringify({ proposalIdentifier: "proposal-1", command: "agent command" }),
      context,
    );
    expect(result.outputText).toContain("ran");
  });

  it("③ submitTieredAuthorizationRequest 只提交请求，不执行", async () => {
    let received: Record<string, unknown> | null = null;
    const context = {
      workspaceBoundary: new WorkspaceBoundary(os.tmpdir()),
      requestingAgentInstanceId: "worker-l3",
      projectIdentifier: "project-a",
      submitTieredAuthorizationRequest: async (input: Record<string, unknown>) => {
        received = input;
        return { status: "ready-for-supervisor", summary: { title: "准备工具" } };
      },
    } as unknown as BuiltinToolExecutionContext;
    const result = await executeBuiltinTool(
      "submitTieredAuthorizationRequest",
      JSON.stringify({
        authorizationIdentifier: "auth-1",
        capability: "video.transcode",
        intentSummary: "转换视频",
        commands: ["run tool"],
        sources: ["https://example.com"],
        installRoot: ".astarray/envs/video",
        networkEndpoints: [],
        estimatedBytes: 10,
        estimatedDurationSeconds: 20,
        risk: "low",
        isReversible: true,
        requiresAdministrator: false,
        rollback: "remove",
        evidenceRequirements: ["exit-code"],
      }),
      context,
    );
    expect(result.outputText).toContain("ready-for-supervisor");
    expect(received).not.toBeNull();
    expect((received as { commands?: unknown } | null)?.commands).toEqual(["run tool"]);
  });
});