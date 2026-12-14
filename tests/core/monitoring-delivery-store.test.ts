/**
 * 监控投递存储（2026-12-14 P2/P3）：
 * - MonitoringMessageStore：面向用户的监控消息（→ 会话气泡），按项目过滤、幂等追加；
 * - MonitoringAlertStore：软件端告警（→ 待处理中心），只许「标记已处理」一种写操作；
 * - 两个文件损坏都 fail-closed（不静默当空表）。
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  MonitoringAlertStore,
  MonitoringMessageStore,
} from "../../packages/core/src/tools/monitoring-delivery-store.js";

const directories: string[] = [];
afterEach(async () => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  }
});

async function makeStateDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "astarray-monitoring-store-"));
  directories.push(directory);
  return directory;
}

const messageEntry = {
  messageIdentifier: "monitoring:tool-a:on-schedule:target:2026-12-14T00:00:00.000Z",
  projectIdentifier: "p-1",
  sourceToolIdentifier: "tool-a",
  triggerEvent: "on-schedule" as const,
  label: "每日天气",
  text: "今日晴，气温 12-20℃。",
  occurredAtIso: "2026-12-14T00:00:00.000Z",
};

describe("MonitoringMessageStore", () => {
  it("追加/按项目过滤/幂等（同标识不重复）", async () => {
    const stateDirectory = await makeStateDirectory();
    const store = new MonitoringMessageStore({ stateDirectory });
    await store.append(messageEntry);
    await store.append(messageEntry);
    await store.append({
      ...messageEntry,
      messageIdentifier: "monitoring:tool-a:on-schedule:target:2026-12-14T01:00:00.000Z",
      projectIdentifier: "p-2",
      occurredAtIso: "2026-12-14T01:00:00.000Z",
    });
    const forP1 = await store.listForProject("p-1");
    expect(forP1).toHaveLength(1);
    expect(forP1[0]?.label).toBe("每日天气");
    expect(forP1[0]?.text).toContain("今日晴");
    expect(await store.listForProject("p-2")).toHaveLength(1);
    expect(await store.listForProject("p-none")).toHaveLength(0);
  });

  it("文件损坏 fail-closed（不静默当空表）", async () => {
    const stateDirectory = await makeStateDirectory();
    await writeFile(path.join(stateDirectory, "monitoring-messages.json"), "{ 不是 JSON", "utf8");
    const store = new MonitoringMessageStore({ stateDirectory });
    await expect(store.listForProject("p-1")).rejects.toThrowError(/监控消息文件损坏/);
  });
});

describe("MonitoringAlertStore", () => {
  const alertEntry = {
    alertIdentifier: "temp-tool-trigger-failure:tool-a:on-event:target:2026-12-14T00:00:00.000Z",
    sourceToolIdentifier: "tool-a",
    triggerEvent: "on-event" as const,
    targetToolName: "target",
    errorMessage: "目标不存在",
    triggerDisabled: true,
    occurredAtIso: "2026-12-14T00:00:00.000Z",
  };

  it("追加即未处理；标记已处理后离开待处理列表；备注必填", async () => {
    const stateDirectory = await makeStateDirectory();
    const store = new MonitoringAlertStore({ stateDirectory });
    await store.append(alertEntry);
    await store.append(alertEntry);
    let pending = await store.listPending();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.triggerDisabled).toBe(true);

    await expect(
      store.markResolved({ alertIdentifier: alertEntry.alertIdentifier, resolutionNote: "  " }),
    ).rejects.toThrowError(/处理备注不能为空/);
    const resolved = await store.markResolved({
      alertIdentifier: alertEntry.alertIdentifier,
      resolutionNote: "已修复目标工具名",
      resolvedAtIso: "2026-12-14T02:00:00.000Z",
    });
    expect(resolved.updated).toBe(true);
    pending = await store.listPending();
    expect(pending).toHaveLength(0);
    /** 重复标记幂等返回未更新（不抛错、不重复记录）。 */
    const again = await store.markResolved({
      alertIdentifier: alertEntry.alertIdentifier,
      resolutionNote: "再次标记",
    });
    expect(again.updated).toBe(false);
  });

  it("文件损坏 fail-closed", async () => {
    const stateDirectory = await makeStateDirectory();
    await writeFile(path.join(stateDirectory, "monitoring-alerts.json"), "{ 不是 JSON", "utf8");
    const store = new MonitoringAlertStore({ stateDirectory });
    await expect(store.listPending()).rejects.toThrowError(/监控告警文件损坏/);
  });
});
