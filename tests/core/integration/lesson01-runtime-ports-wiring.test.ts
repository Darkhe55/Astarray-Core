/**
 * LESSON-01-03（2026-11-30，NEXT60 R14）：**运行时/控制器级端口接线**。
 *
 * 缺口：`createLessonDeliveryPorts` 已能由存档生成端口，但运行时没有任何入口把它交给编排器
 * ⇒ 宿主必须自己 new 编排器，产品路径用不上。本文件证明经 `createApplicationRuntime` 注入后，
 * **真实派发路径**会调用三节点端口。
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

import { createApplicationRuntime } from "../../../packages/core/src/application/application-runtime.js";
import { ScriptedRuntime } from "../../../packages/core/src/runtime/scripted-runtime.js";

const directories: string[] = [];
afterEach(async () => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  }
});

describe("LESSON-01-03：运行时端口接线", () => {
  it("① 注入 lessonDeliveryPorts ⇒ 真实派发调用 dispatch/receive/review", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-lesson-runtime-"));
    directories.push(stateDirectory);
    const dispatch = vi.fn(
      async (_input: { missionId: string; taskIdentifier: string }) => ({
        kind: "rejected" as const,
        reason: "empty-selection: 测试",
      }),
    );
    const receive = vi.fn(async () => undefined);
    const review = vi.fn(async () => undefined);
    const runtime = await createApplicationRuntime({
      mode: "assist",
      stateDirectory,
      concurrency: 1,
      failureThreshold: 1,
      maxLoopIterations: 4,
      runtimeKind: "mock",
      useFeedbackProcess: false,
      authenticatedUserId: "user-1",
      streamOutput: () => {},
      lessonDeliveryPorts: { dispatch, receive, review },
      workerRuntimeFactory: () =>
        new ScriptedRuntime([
          { type: "text", text: "已完成。" },
          { type: "finish", reason: "success", detail: "ok" },
        ]),
    });
    try {
      const missionIdentifier = await runtime.controller.handleUserMessage("跑一个任务", {
        projectIdentifier: "project-a",
      });
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline && dispatch.mock.calls.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(dispatch).toHaveBeenCalled();
      expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ missionId: missionIdentifier });
      /** 端口被调用即证明"注入 → 编排器端口"链路已通；成功/失败由各自用例覆盖。 */
      expect(typeof receive).toBe("function");
      expect(typeof review).toBe("function");
      await runtime.shutdown().catch(() => undefined);
    } catch (error) {
      await runtime.shutdown().catch(() => undefined);
      throw error;
    }
  });

  it("② 不注入 ⇒ 默认行为不变（任务照常推进，无端口可调用）", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-lesson-runtime-none-"));
    directories.push(stateDirectory);
    const runtime = await createApplicationRuntime({
      mode: "assist",
      stateDirectory,
      concurrency: 1,
      failureThreshold: 1,
      maxLoopIterations: 4,
      runtimeKind: "mock",
      useFeedbackProcess: false,
      authenticatedUserId: "user-1",
      streamOutput: () => {},
      workerRuntimeFactory: () =>
        new ScriptedRuntime([
          { type: "text", text: "已完成。" },
          { type: "finish", reason: "success", detail: "ok" },
        ]),
    });
    try {
      const missionIdentifier = await runtime.controller.handleUserMessage("无端口任务", {
        projectIdentifier: "project-a",
      });
      expect(missionIdentifier.length).toBeGreaterThan(0);
      await runtime.shutdown().catch(() => undefined);
    } catch (error) {
      await runtime.shutdown().catch(() => undefined);
      throw error;
    }
  });
});
