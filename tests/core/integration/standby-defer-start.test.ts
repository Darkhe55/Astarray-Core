/**
 * V19 无感更新 卡 B（Core 侧）：deferStart / standby 延迟激活模式。
 * create 纯内存构造零状态文件写；activate() 一次性幂等激活；激活前任务执行接口报结构化未激活错误。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 30_000 });

import { DomainError } from "../../../packages/core/src/core/errors.js";
import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";

const facades: AstarrayApplicationFacade[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  for (const facade of facades.splice(0)) {
    await facade.shutdown().catch(() => undefined);
  }
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function makeBaseDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function listAllFilesUnder(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(current: string, rel: string) {
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      const nextRel = rel === "" ? entry.name : rel + "/" + entry.name;
      if (entry.isDirectory()) await walk(full, nextRel);
      else out.push(nextRel);
    }
  }
  await walk(root, "");
  return out;
}

describe("卡 B：deferStart standby 延迟激活（Core facade/runtime）", () => {
  it("① deferStart:true create 后 0 状态文件写入（含开启启动恢复 boot 定时器配置也不触发），未激活执行接口报 runtime-not-activated，activate 后恢复并可执行", async () => {
    const base = await makeBaseDir("astarray-defer-standby-");
    const stateDirectory = path.join(base, "state");
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
      deferStart: true,
      isStartupRecoveryOnBootEnabled: true,
      isConversationMode: true,
      statusPollIntervalMilliseconds: 10,
    });
    facades.push(facade);
    facade.createSession({ sessionId: "session-standby", mode: "assist" });

    await new Promise((resolve) => setTimeout(resolve, 200));
    const filesBeforeActivate = await listAllFilesUnder(stateDirectory);
    expect(filesBeforeActivate).toEqual([]);
    expect(facade.isRuntimeActivated()).toBe(false);

    const e1 = await facade
      .submitConversationTurn({ sessionId: "session-standby", prompt: "未激活消息" })
      .catch((err: unknown) => err);
    expect(e1).toBeInstanceOf(DomainError);
    expect((e1 as DomainError).errorCode).toBe("runtime-not-activated");

    const e2 = await facade
      .submitTask({ sessionId: "session-standby", taskIdentifier: "task-standby-1", prompt: "未激活任务" })
      .catch((err: unknown) => err);
    expect((e2 as DomainError).errorCode).toBe("runtime-not-activated");

    const e3 = await facade.handleUserMessage("未激活直接消息").catch((err: unknown) => err);
    expect((e3 as DomainError).errorCode).toBe("runtime-not-activated");

    // 未激活门禁在 requireSession 之前也稳定报结构化未激活码
    const e4 = await facade
      .submitConversationTurn({ sessionId: "no-such-session", prompt: "x" })
      .catch((err: unknown) => err);
    expect((e4 as DomainError).errorCode).toBe("runtime-not-activated");

    // 并发重复 activate 幂等
    await Promise.all([facade.activate(), facade.activate()]);
    expect(facade.isRuntimeActivated()).toBe(true);
    // 延迟的初始化步骤已在 activate 执行（backup-vault 与 tool-lattice 初始化文件出现）
    const filesAfterActivate = await listAllFilesUnder(stateDirectory);
    expect(filesAfterActivate).toContain("backup-vault/manifest.json");
    expect(filesAfterActivate).toContain("tool-lattice/edges.json");

    // 激活后任务执行门禁放开（再提交不再报 runtime-not-activated）
    const afterActivateResult = await facade
      .handleUserMessage("激活后的普通问答")
      .then((missionId) => ({ ok: true as const, missionId }))
      .catch((err: unknown) => ({ ok: false as const, err }));
    if (!afterActivateResult.ok) {
      const code = (afterActivateResult.err as DomainError | undefined)?.errorCode;
      expect(code).not.toBe("runtime-not-activated");
    } else {
      expect(typeof afterActivateResult.missionId).toBe("string");
    }
    // 再调 activate 幂等无副作用
    await facade.activate();
  });

  it("② deferStart facade 在未 activate 时直接 shutdown 安全且无残留状态文件", async () => {
    const base = await makeBaseDir("astarray-defer-shutdown-");
    const stateDirectory = path.join(base, "state");
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
      deferStart: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await listAllFilesUnder(stateDirectory)).toEqual([]);
    await facade.shutdown();
    expect(await listAllFilesUnder(stateDirectory)).toEqual([]);
  });

  it("③ 非 deferStart 正常 create 行为不变（立即可执行、创建即完成常规初始化文件），activate 幂等无影响", async () => {
    const base = await makeBaseDir("astarray-normal-create-");
    const stateDirectory = path.join(base, "state");
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
      isConversationMode: true,
    });
    facades.push(facade);
    facade.createSession({ sessionId: "session-normal", mode: "assist" });
    expect(facade.isRuntimeActivated()).toBe(true);
    const files = await listAllFilesUnder(stateDirectory);
    expect(files).toContain("backup-vault/manifest.json");
    expect(files).toContain("tool-lattice/edges.json");
    await facade.activate();
    expect(facade.isRuntimeActivated()).toBe(true);
  });
});
