import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CapabilityProbeStore } from "../../../packages/core/src/orchestration/capability-probe-store.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe("CapabilityProbeStore", () => {
  it("① 记录探测结果且不做版本评价", async () => {
    const state = await mkdtemp(path.join(os.tmpdir(), "astarray-probe-"));
    directories.push(state);
    const store = new CapabilityProbeStore({ stateDirectory: state });
    const record = await store.record({
      proposalIdentifier: "proposal-1",
      capability: "media.video.transcode",
      agentDeclaredPackage: "agent-declared",
      probeCommand: "agent-selected probe",
      probeExitCode: 0,
      probeOutputSummary: "ok",
      installedAtIso: "2026-12-03T00:00:00.000Z",
    });
    expect(record.appVersionAssessment).toBe("not-performed");
    expect((await store.list("proposal-1")).length).toBe(1);
    await store.record({
      proposalIdentifier: "proposal-1",
      capability: "media.video.transcode",
      agentDeclaredPackage: "agent-declared",
      probeCommand: "agent-selected probe",
      probeExitCode: 1,
      probeOutputSummary: "failed",
      installedAtIso: "2026-12-03T00:01:00.000Z",
    });
    expect((await store.list("proposal-1")).length).toBe(2);
  });
});
