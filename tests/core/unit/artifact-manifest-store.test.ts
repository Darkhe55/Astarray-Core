import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ArtifactManifestStore, evaluateDocumentArtifactManifestGuard } from "../../../packages/core/src/orchestration/artifact-manifest-store.js";

const temporaryDirectories: string[] = [];

async function createFixture(): Promise<{ root: string; state: string; documentPath: string }> {
  const base = await mkdtemp(path.join(os.tmpdir(), "astarray-manifest-"));
  temporaryDirectories.push(base);
  const root = path.join(base, "project");
  const state = path.join(base, "state");
  await mkdir(root, { recursive: true });
  await mkdir(state, { recursive: true });
  const documentPath = path.join(root, "reports", "review.md");
  await mkdir(path.dirname(documentPath), { recursive: true });
  await writeFile(documentPath, "# Review\n\nBODY_SHOULD_NOT_APPEAR\n", "utf8");
  return { root, state, documentPath };
}

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe("ArtifactManifestStore", () => {
  it("① 登记真实文档并只返回摘要/关键点/章节", async () => {
    const { root, state } = await createFixture();
    const store = new ArtifactManifestStore({ stateDirectory: state });
    const manifest = await store.register({
      projectIdentifier: "project-a",
      projectRootPath: root,
      artifactPath: "reports/review.md",
      title: "架构评审",
      summary: "评审结论摘要",
      keyPoints: ["结论一", "结论二"],
      sections: [{ title: "结论", anchor: "conclusion", summary: "结论摘要" }],
      sourceMissionIdentifier: "mission-a",
    });
    expect(manifest.artifactPath).toBe("reports/review.md");
    expect(manifest.byteLength).toBeGreaterThan(0);
    expect(manifest.contentHash.startsWith("sha256:")).toBe(true);
    expect(JSON.stringify(manifest)).not.toContain("BODY_SHOULD_NOT_APPEAR");
    const loaded = await store.get("project-a", manifest.artifactIdentifier);
    expect(loaded?.summary).toBe("评审结论摘要");
    expect(await store.list("project-a")).toHaveLength(1);
    const persisted = await readFile(
      path.join(state, "artifacts", "manifests", "project-a", manifest.artifactIdentifier + ".json"),
      "utf8",
    );
    expect(persisted).not.toContain("BODY_SHOULD_NOT_APPEAR");
  });

  it("② 越界路径、错误 hash、超长摘要、重复锚点均拒绝", async () => {
    const { root, state } = await createFixture();
    const store = new ArtifactManifestStore({ stateDirectory: state });
    const base = {
      projectIdentifier: "project-a",
      projectRootPath: root,
      artifactPath: "reports/review.md",
      title: "评审",
      summary: "摘要",
      keyPoints: ["点"],
    };
    await expect(
      store.register({ ...base, artifactPath: "../outside.md" }),
    ).rejects.toThrow(/越出项目根目录|不存在/);
    await expect(
      store.register({ ...base, expectedContentHash: "sha256:deadbeef" }),
    ).rejects.toThrow(/hash/);
    await expect(
      store.register({ ...base, summary: "x".repeat(1201) }),
    ).rejects.toThrow(/摘要超过/);
    await expect(
      store.register({
        ...base,
        sections: [
          { title: "A", anchor: "a", summary: "" },
          { title: "B", anchor: "a", summary: "" },
        ],
      }),
    ).rejects.toThrow(/anchor 重复/);
  });

  it("③ 重复 artifactIdentifier 拒绝", async () => {
    const { root, state } = await createFixture();
    const store = new ArtifactManifestStore({ stateDirectory: state });
    const input = {
      projectIdentifier: "project-a",
      projectRootPath: root,
      artifactPath: "reports/review.md",
      title: "评审",
      summary: "摘要",
      keyPoints: ["点"],
      artifactIdentifier: "artifact-fixed",
    };
    await store.register(input);
    await expect(store.register(input)).rejects.toThrow(/已存在/);
  });

  it("④ 用户预览可读正文；文件被修改后拒绝", async () => {
    const { root, state } = await createFixture();
    const store = new ArtifactManifestStore({ stateDirectory: state });
    const manifest = await store.register({
      projectIdentifier: "project-a",
      projectRootPath: root,
      artifactPath: "reports/review.md",
      title: "评审",
      summary: "摘要",
      keyPoints: ["点"],
    });
    const preview = await store.readContent({
      projectIdentifier: "project-a",
      projectRootPath: root,
      artifactIdentifier: manifest.artifactIdentifier,
    });
    expect(preview.content).toContain("BODY_SHOULD_NOT_APPEAR");
    await writeFile(path.join(root, "reports", "review.md"), "CHANGED", "utf8");
    await expect(
      store.readContent({
        projectIdentifier: "project-a",
        projectRootPath: root,
        artifactIdentifier: manifest.artifactIdentifier,
      }),
    ).rejects.toThrow(/hash/);
  });

  it("⑤ 文档产物必须有同 mission 的 manifest 才能完成", async () => {
    const { root, state } = await createFixture();
    const store = new ArtifactManifestStore({ stateDirectory: state });
    const input = {
      projectIdentifier: "project-a",
      projectRootPath: root,
      artifactPath: "reports/review.md",
      title: "评审",
      summary: "摘要",
      keyPoints: ["点"],
      sourceMissionIdentifier: "mission-a",
    };
    const missing = await evaluateDocumentArtifactManifestGuard({
      store,
      projectIdentifier: "project-a",
      sourceMissionIdentifier: "mission-a",
      artifactPaths: ["reports/review.md"],
    });
    expect(missing.isAllowed).toBe(false);
    await store.register(input);
    const covered = await evaluateDocumentArtifactManifestGuard({
      store,
      projectIdentifier: "project-a",
      sourceMissionIdentifier: "mission-a",
      artifactPaths: ["reports/review.md"],
    });
    expect(covered.isAllowed).toBe(true);
    const script = await evaluateDocumentArtifactManifestGuard({
      store,
      projectIdentifier: "project-a",
      sourceMissionIdentifier: "mission-a",
      artifactPaths: ["scripts/run.js"],
    });
    expect(script.isAllowed).toBe(true);
  });
});