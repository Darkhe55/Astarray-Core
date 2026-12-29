/**
 * 项目工作区根路径解析子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 resolveProjectWorkspaceRootPath（行为逐字保留）：空项目标识 → undefined；宿主 provider 给出的候选根中取第一个存在的绝对目录；
 * 否则回落 configuredWorkspaceRootPath（同样要求存在的绝对目录）；都没有则 undefined。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

export interface WorkspaceRootFacetHost {
  readonly configuredWorkspaceRootPath: string | null;
  readonly projectWorkspaceRootsProvider:
    | ((projectIdentifier: string) => Promise<ReadonlyArray<string>>)
    | null;
}

export class WorkspaceRootFacet {
  constructor(private readonly host: WorkspaceRootFacetHost) {}

async resolveProjectWorkspaceRootPath(
    projectIdentifier: string | null | undefined,
  ): Promise<string | undefined> {
    if (
      projectIdentifier === null ||
      projectIdentifier === undefined ||
      projectIdentifier.trim() === ""
    ) {
      return undefined;
    }
    const isExistingDirectory = async (candidate: string): Promise<boolean> => {
      if (!path.isAbsolute(candidate) || candidate.trim() === "") return false;
      const stat = await fs.stat(candidate).catch(() => null);
      return stat !== null && stat.isDirectory();
    };
    if (this.host.projectWorkspaceRootsProvider !== null) {
      const roots = await this.host.projectWorkspaceRootsProvider(projectIdentifier).catch(
        () => [] as ReadonlyArray<string>,
      );
      for (const root of roots) {
        if (typeof root === "string" && (await isExistingDirectory(root))) return root;
      }
    }
    if (
      this.host.configuredWorkspaceRootPath !== null &&
      (await isExistingDirectory(this.host.configuredWorkspaceRootPath))
    ) {
      return this.host.configuredWorkspaceRootPath;
    }
    return undefined;
  }
}
