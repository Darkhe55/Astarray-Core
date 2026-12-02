import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import type { BuiltinToolExecutionContext } from "../../../packages/core/src/tools/builtins.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import { ArtifactManifestStore } from "../../../packages/core/src/orchestration/artifact-manifest-store.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe("registerArtifactManifest 工具", () => {
  it("① 登记文档并只返回 manifest", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-manifest-tool-"));
    directories.push(base);
    const root = path.join(base, "project");
    const state = path.join(base, "state");
    await mkdir(path.join(root, "docs"), { recursive: true });
    await mkdir(state, { recursive: true });
    await writeFile(path.join(root, "docs", "report.md"), "FULL_DOCUMENT_BODY", "utf8");
    const context = {
      workspaceBoundary: new WorkspaceBoundary(root),
      artifactManifestStore: new ArtifactManifestStore({ stateDirectory: state }),
      projectIdentifier: "project-a",
      missionIdentifier: "mission-a",
      requestingAgentInstanceId: "agent-child",
    } as unknown as BuiltinToolExecutionContext;
    const result = await executeBuiltinTool(
      "registerArtifactManifest",
      JSON.stringify({
        artifactPath: "docs/report.md",
        title: "报告",
        summary: "摘要",
        keyPoints: ["要点"],
      }),
      context,
    );
    expect(result.outputText).toContain("artifact-");
    expect(result.outputText).toContain("摘要");
    expect(result.outputText).not.toContain("FULL_DOCUMENT_BODY");
  });

  it("② 未装配存储时明确失败", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-manifest-tool-"));
    directories.push(base);
    const context = {
      workspaceBoundary: new WorkspaceBoundary(base),
      requestingAgentInstanceId: "agent-child",
    } as unknown as BuiltinToolExecutionContext;
    await expect(
      executeBuiltinTool(
        "registerArtifactManifest",
        JSON.stringify({
          artifactPath: "missing.md",
          title: "报告",
          summary: "摘要",
          keyPoints: ["要点"],
        }),
        context,
      ),
    ).rejects.toThrow(/未装配/);
  });
});
