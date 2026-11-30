/**
 * P2 续（2026-11-30，NEXT60 R18）：**跨项目授权/回执只读视图**子门面。
 *
 * 从 `public-sdk.ts` 抽出三个公开方法（行为逐字保留）：
 * 登记验收授权、列出授权、列出副本回执。
 *
 * 安全语义不变：命令都先 `assertOpen()`；无状态目录 ⇒ 明确失败；
 * 未认证用户仍可登记（存储层自行 fail-closed），不新增"默认放行"。
 */
import {
  CrossProjectAuthorizationStore,
  summarizeCopyReceipts,
} from "../orchestration/cross-project-authorization-store.js";

export interface CrossProjectFacetHost {
  assertOpen(): void;
  readonly stateDirectory: string | null;
  readonly authenticatedUserId: string | null | undefined;
  createPublicError(errorCode: string, message: string): Error;
}

export class CrossProjectFacet {
  constructor(private readonly host: CrossProjectFacetHost) {}

  /**
   * **每次调用新建存储实例**（不缓存）：
   * 副本回执由导入路径（门面的另一个实例）写入，缓存实例的首次加载结果会**陈旧**
   * ⇒ GUI 侧"回执恒为空"。只读视图必须能看到其它实例已落盘的数据。
   */
  private async getAuthorizationStore(): Promise<CrossProjectAuthorizationStore> {
    const stateDirectory = this.host.stateDirectory;
    if (stateDirectory === null) {
      throw this.host.createPublicError(
        "cross-project-authorization-store-unavailable",
        "未配置状态目录：无法访问跨项目授权存储（拒绝隐式落盘）",
      );
    }
    return new CrossProjectAuthorizationStore({ baseDirectory: stateDirectory });
  }

  async grantCrossProjectAuthorizationForAcceptance(input: {
    authorizationIdentifier: string;
    sourceProjectIdentifier: string;
    sourceProjectRevision: number;
    targetProjectIdentifier: string;
    targetProjectRevision?: number;
    operationKind: "read" | "import-copy";
    resourcePathPrefixes: string[];
    argumentsHash: string;
    expiresAtIso?: string;
    taskIdentifier?: string;
    receivingAgentInstanceId?: string;
  }): Promise<void> {
    this.host.assertOpen();
    const store = await this.getAuthorizationStore();
    await store.grantAuthorization({
      authorizationIdentifier: input.authorizationIdentifier,
      sourceProjectIdentifier: input.sourceProjectIdentifier,
      sourceProjectRevision: input.sourceProjectRevision,
      targetProjectIdentifier: input.targetProjectIdentifier,
      targetProjectRevision: input.targetProjectRevision ?? 1,
      operationKind: input.operationKind,
      resourceScope: {
        pathPrefixes: input.resourcePathPrefixes,
        realPaths: [],
        isDynamicSharedDirectory: false,
      },
      argumentsHash: input.argumentsHash,
      expiresAtIso: input.expiresAtIso ?? "2030-01-01T00:00:00.000Z",
      grantedByUserId: this.host.authenticatedUserId ?? "unauthenticated",
      taskIdentifier: input.taskIdentifier ?? "T-cross-project",
      ...(input.receivingAgentInstanceId === undefined
        ? {}
        : { receivingAgentInstanceId: input.receivingAgentInstanceId }),
    });
  }

  async listCrossProjectAuthorizations(filter?: {
    sourceProjectIdentifier?: string;
    targetProjectIdentifier?: string;
    receivingAgentInstanceId?: string;
  }): Promise<
    Array<{
      authorizationIdentifier: string;
      sourceProjectIdentifier: string;
      targetProjectIdentifier: string;
      operationKind: "read" | "import-copy";
      state: string;
      taskIdentifier: string;
      receivingAgentInstanceId: string | null;
    }>
  > {
    this.host.assertOpen();
    const store = await this.getAuthorizationStore();
    const records =
      filter === undefined
        ? await store.listAuthorizations({})
        : await store.listAuthorizations({
            ...(filter.sourceProjectIdentifier === undefined
              ? {}
              : { sourceProjectIdentifier: filter.sourceProjectIdentifier }),
            ...(filter.targetProjectIdentifier === undefined
              ? {}
              : { targetProjectIdentifier: filter.targetProjectIdentifier }),
            ...(filter.receivingAgentInstanceId === undefined
              ? {}
              : { receivingAgentInstanceId: filter.receivingAgentInstanceId }),
          });
    return records.map((record) => ({
      authorizationIdentifier: record.authorizationIdentifier,
      sourceProjectIdentifier: record.sourceProjectIdentifier,
      targetProjectIdentifier: record.targetProjectIdentifier,
      operationKind: record.operationKind,
      state: record.state,
      taskIdentifier: record.taskIdentifier,
      receivingAgentInstanceId: record.receivingAgentInstanceId ?? null,
    }));
  }

  async listCrossProjectCopyReceipts(): Promise<
    Array<{
      receiptIdentifier: string;
      displayLabel: string;
      sourceProjectIdentifier: string;
      sourceRevision: number;
      targetProjectIdentifier: string;
      sourceResourcePath: string;
      targetResourcePath: string;
      contentHash: string;
      isCopyOfExternalSource: boolean;
      isOriginal: boolean;
    }>
  > {
    this.host.assertOpen();
    const store = await this.getAuthorizationStore();
    const summary = await summarizeCopyReceipts({ store });
    return summary.receipts.map((receipt) => ({
      receiptIdentifier: receipt.receiptIdentifier,
      displayLabel: receipt.displayLabel,
      sourceProjectIdentifier: receipt.sourceProjectIdentifier,
      sourceRevision: receipt.sourceRevision,
      targetProjectIdentifier: receipt.targetProjectIdentifier,
      sourceResourcePath: receipt.sourceResourcePath,
      targetResourcePath: receipt.targetResourcePath,
      contentHash: receipt.contentHash,
      isCopyOfExternalSource: receipt.isCopyOfExternalSource,
      isOriginal: receipt.isOriginal,
    }));
  }
}
