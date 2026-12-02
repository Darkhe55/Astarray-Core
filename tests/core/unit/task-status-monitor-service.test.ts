/**
 * MISSION-WRITE-01 切片 7（2026-11-29）：任务状态监视器服务（反例）。
 */
import { describe, expect, it, vi } from "vitest";

import {
  TaskStatusMonitorService,
  type TaskStatusMonitorPorts,
  type TaskMonitorRecord,
} from "../../../packages/core/src/orchestration/task-status-monitor-service.js";

function buildService(overrides: Partial<TaskStatusMonitorPorts> = {}) {
  const records = new Map<string, TaskMonitorRecord>();
  const intervals: Array<{ callback: () => void; cleared: boolean }> = [];
  const ports: TaskStatusMonitorPorts = {
    pollIntervalMilliseconds: 25,
    isClosed: () => false,
    findTaskRecord: (taskIdentifier) => records.get(taskIdentifier),
    queryMissionStatus: vi.fn(async () => ({ summary: { status: "running" }, taskChain: null })),
    mapMissionStatus: (missionStatus) => {
      const summary = (missionStatus as { summary?: { status?: string } | null }).summary;
      const status = summary?.status ?? "running";
      return status === "done" ? "done" : status === "cancelled" ? "cancelled" : "running";
    },
    isTerminalStatus: (status) => status === "done" || status === "failed" || status === "cancelled",
    captureAuthoritativeResult: vi.fn(async () => undefined),
    emitTaskFinished: vi.fn(),
    emitTaskStatus: vi.fn(),
    releaseInstructionSlot: vi.fn(async () => undefined),
    touchInstructionHeartbeat: vi.fn(),
    createInterval: (callback) => {
      const entry = { callback, cleared: false };
      intervals.push(entry);
      return entry;
    },
    clearInterval: (timer) => {
      const entry = timer as { cleared: boolean };
      entry.cleared = true;
    },
    trackPoll: vi.fn(),
    ...overrides,
  };
  return { service: new TaskStatusMonitorService(ports), ports, records, intervals };
}

function record(overrides: Partial<TaskMonitorRecord> = {}): TaskMonitorRecord {
  return {
    missionIdentifier: "mission-1",
    status: "running",
    revision: 0,
    summaryPreview: null,
    ...overrides,
  };
}

describe("MISSION-WRITE-01：任务状态监视器服务", () => {
  it("① 非终态状态变化 ⇒ 发 task-status；taskChain.revision 更大时更新记录", async () => {
    const { service, ports, records } = buildService({
      queryMissionStatus: async () => ({
        summary: { status: "running" },
        taskChain: { revision: 7, tasks: [] },
      }),
    });
    const item = record({ status: "accepted" });
    records.set("task-1", item);
    await service.pollOnce("task-1");
    expect(item).toMatchObject({ status: "running", revision: 7 });
    expect(ports.emitTaskStatus).toHaveBeenCalledWith({
      taskIdentifier: "task-1",
      status: "running",
      revision: 7,
    });
    expect(ports.emitTaskFinished).not.toHaveBeenCalled();
  });

  it("② 终态 ⇒ 停监视 + 捕获结果 + task-finished + 释放槽位，且不再发 task-status", async () => {
    const { service, ports, records } = buildService({
      queryMissionStatus: async () => ({ summary: { status: "done" }, taskChain: null }),
    });
    const item = record();
    records.set("task-1", item);
    service.start("task-1");
    await service.pollOnce("task-1");
    expect(ports.emitTaskFinished).toHaveBeenCalledWith({
      taskIdentifier: "task-1",
      status: "done",
      revision: 0,
    });
    expect(ports.captureAuthoritativeResult).toHaveBeenCalledTimes(1);
    expect(ports.releaseInstructionSlot).toHaveBeenCalledWith(item, "done");
    expect(ports.touchInstructionHeartbeat).toHaveBeenCalledWith(item);
    expect(ports.emitTaskStatus).not.toHaveBeenCalled();
    expect(service.getActiveTaskIdentifiers()).toEqual([]);
  });

  it("③ 已关闭 ⇒ 不查询、不发事件", async () => {
    const { service, ports, records } = buildService({ isClosed: () => true });
    records.set("task-1", record());
    await service.pollOnce("task-1");
    expect(ports.queryMissionStatus).not.toHaveBeenCalled();
    expect(ports.emitTaskStatus).not.toHaveBeenCalled();
    expect(ports.emitTaskFinished).not.toHaveBeenCalled();
  });

  it("④ 查询失败 ⇒ 按 blocked 上报（不抛出、不产生未处理拒绝）", async () => {
    const { service, ports, records } = buildService({
      queryMissionStatus: async () => {
        throw new Error("mission-not-found");
      },
    });
    records.set("task-1", record());
    await expect(service.pollOnce("task-1")).resolves.toBeUndefined();
    expect(ports.emitTaskStatus).toHaveBeenCalledWith({
      taskIdentifier: "task-1",
      status: "blocked",
      revision: 0,
    });
  });

  it("⑤ 同状态不重复发事件；无 mission 标识直接返回", async () => {
    const { service, ports, records } = buildService();
    records.set("task-1", record({ status: "running" }));
    await service.pollOnce("task-1");
    expect(ports.emitTaskStatus).not.toHaveBeenCalled();

    records.set("task-2", record({ missionIdentifier: null }));
    await service.pollOnce("task-2");
    expect(ports.queryMissionStatus).toHaveBeenCalledTimes(1);
  });

  it("⑥ start 注册计时器并立即轮询一次；重复 start 不重复注册；stop/stopAll 清理", () => {
    const trackPoll = vi.fn();
    const { service, intervals } = buildService({ trackPoll });
    service.start("task-1");
    service.start("task-1");
    expect(intervals).toHaveLength(1);
    expect(trackPoll).toHaveBeenCalledTimes(1);

    service.start("task-2");
    expect(intervals).toHaveLength(2);
    service.stop("task-1");
    expect(intervals[0]?.cleared).toBe(true);
    expect(service.getActiveTaskIdentifiers()).toEqual(["task-2"]);

    service.stopAll();
    expect(intervals[1]?.cleared).toBe(true);
    expect(service.getActiveTaskIdentifiers()).toEqual([]);
  });
  it("③ 结果捕获抛错时仍须释放槽位（防止窗口永久占满）", async () => {
    const { service, ports, records } = buildService({
      queryMissionStatus: async () => ({ summary: { status: "blocked" }, taskChain: null }),
      mapMissionStatus: () => "blocked",
      isTerminalStatus: (status) => status === "blocked",
      captureAuthoritativeResult: vi.fn(async () => {
        throw new Error("失败链不可捕获");
      }),
    });
    const item = record();
    records.set("task-1", item);
    await service.pollOnce("task-1");
    expect(ports.emitTaskFinished).toHaveBeenCalledWith({
      taskIdentifier: "task-1",
      status: "blocked",
      revision: 0,
    });
    expect(ports.releaseInstructionSlot).toHaveBeenCalledWith(item, "blocked");
  });
});