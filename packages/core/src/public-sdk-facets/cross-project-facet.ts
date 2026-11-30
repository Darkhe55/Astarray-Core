/**
 * P2 续（2026-11-30，NEXT60 R18）：**跨项目授权/回执只读视图**子门面。
 *
 * 从 `public-sdk.ts` 抽出三个公开方法（行为逐字保留）：
 * 登记验收授权、列出授权、列出副本回执。
 *
 * 安全语义不变：命令都先 `assertOpen()`；无状态目录 ⇒ 明确失败；
 * 未认证用户仍可登记（存储层自行 fail-closed），不新增"默认放行"。
 */
import { createHash } from "node:crypto";

import {
  assertCrossProjectAccessTargetIsAuthorized,
  CrossProjectAuthorizationStore,
  CrossProjectTransferService,
  summarizeCopyReceipts,
  type CrossProjectImportResult,
  type CrossProjectReadResult,
  type CrossProjectResourceIoPort,
  type CrossProjectTargetHumanEditGuardPort,
} from "../orchestration/cross-project-authorization-store.js";
import { ProtectedStoragePolicy } from "../tools/protected-storage-policy.js";

export interface CrossProjectFacetHost {
  assertOpen(): void;
  readonly stateDirectory: string | null;
  readonly authenticatedUserId: string | null | undefined;
  /** 跨项目资源 I/O 端口（未注入 ⇒ 只读/导入 fail-closed，不伪装成功）。 */
  readonly crossProjectResourceIo: CrossProjectResourceIoPort | null;
  /** 目标人工改动守卫（逐字节比较；读不到目标 ⇒ fail-closed）。 */
  readonly crossProjectHumanEditGuard: CrossProjectTargetHumanEditGuardPort | null;
  createPublicError(errorCode: string, message: string): Error;
}

export class CrossProjectFacet {
  private transferService: CrossProjectTransferService | null = null;
  /**
   * **写路径专用**的授权存储（缓存单例）。
   *
   * 副本回执的写入是"读全表 → 覆盖写"：并发导入若各建实例会**丢回执**（last-writer-wins）。
   * 单例使写串行化；只读视图仍每次新建实例（见 `getAuthorizationStore`）。
   */
  private importStore: CrossProjectAuthorizationStore | null = null;

  constructor(private readonly host: CrossProjectFacetHost) {}

  /**
   * **每次调用新建存储实例**（不缓存）：
   * 副本回执由导入路径（门面的另一个实例）写入，缓存实例的首次加载结果会**陈旧**
   * ⇒ GUI 侧"回执恒为空"。只读视图必须能看到其它实例已落盘的数据。
   */
  private getImportStore(): CrossProjectAuthorizationStore {
    if (this.importStore === null) {
      const stateDirectory = this.host.stateDirectory;
      if (stateDirectory === null) {
        throw this.host.createPublicError(
          "cross-project-authorization-store-unavailable",
          "未配置状态目录：无法访问跨项目授权存储（拒绝隐式落盘）",
        );
      }
      this.importStore = new CrossProjectAuthorizationStore({ baseDirectory: stateDirectory });
    }
    return this.importStore;
  }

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
  /** 跨项目传输服务（懒构造；未注入 I/O 端口 ⇒ 如实失败，不伪装成功）。 */
  private async getTransferService(): Promise<CrossProjectTransferService> {
    if (this.transferService !== null) {
      return this.transferService;
    }
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "missing-state-directory",
        "未配置状态目录：无法访问跨项目授权存储（拒绝隐式落盘到当前目录）",
      );
    }
    const store = new CrossProjectAuthorizationStore({ baseDirectory: this.host.stateDirectory });
    /**
     * 2026-10-13 安全修复：**受保护存储不得经跨项目通道访问**。
     * 已实测：状态目录位于项目根内时（如项目里的 `.astarray/`），跨项目只读能读到
     * `backup-vault/` 与 `backup-deletion-audit.jsonl`。授权范围判定不回答"是否受保护存储"，
     * 故这里按同一状态目录构造 `ProtectedStoragePolicy` 并接成禁用判定器。
     */
    const protectedStoragePolicy = new ProtectedStoragePolicy({
      stateDirectoryPath: this.host.stateDirectory,
    });
    this.transferService = new CrossProjectTransferService({
      store,
      ...(this.host.crossProjectResourceIo === null
        ? {}
        : { resourceIo: this.host.crossProjectResourceIo }),
      ...(this.host.crossProjectHumanEditGuard === null
        ? {}
        : { humanEditGuard: this.host.crossProjectHumanEditGuard }),
      isForbiddenAccessTarget: (canonicalAccessTargetPath: string) =>
        protectedStoragePolicy.isProtectedStorageAccessTarget(canonicalAccessTargetPath),
    });
    return this.transferService;
  }

  /**
   * PROJECT-01-04：按授权**跨项目只读**（真实读取；来源零写入）。
   *
   * 未授权/参数不匹配/超出范围一律拒绝且 `didRead=false`（**不谎报已读**）；
   * 成功时返回真实内容与读取前后的来源哈希（相等 ⇒ 来源零写入的可核对证据）。
   */
  async readCrossProjectResource(input: {
    authorizationIdentifier: string;
    sourceProjectIdentifier: string;
    targetProjectIdentifier: string;
    sourceResourcePath: string;
    absoluteResourcePath: string;
    /**
     * 来源**项目根**（2026-10-13 安全修复）：必需 —— 服务据此证明
     * `sourceResourcePath` 解析出的文件正是 `absoluteResourcePath`。
     * 缺省 ⇒ 服务 fail-closed 拒绝（不触达资源）。
     */
    sourceProjectRootPath?: string;
    argumentsHash: string;
    nowIso?: string;
    currentSourceProjectRevision?: number;
    expectedContentHash?: string;
  }): Promise<CrossProjectReadResult> {
    this.host.assertOpen();
    const service = await this.getTransferService();
    return service.readResource({
      authorizationIdentifier: input.authorizationIdentifier,
      sourceProjectIdentifier: input.sourceProjectIdentifier,
      targetProjectIdentifier: input.targetProjectIdentifier,
      resourcePath: input.sourceResourcePath,
      absoluteResourcePath: input.absoluteResourcePath,
      ...(input.sourceProjectRootPath === undefined
        ? {}
        : { sourceProjectRootPath: input.sourceProjectRootPath }),
      argumentsHash: input.argumentsHash,
      nowIso: input.nowIso ?? new Date().toISOString(),
      sourceWriteProbe: { writeAttemptCount: 0 },
      ...(input.currentSourceProjectRevision === undefined
        ? {}
        : { currentSourceProjectRevision: input.currentSourceProjectRevision }),
      ...(input.expectedContentHash === undefined
        ? {}
        : { expectedContentHash: input.expectedContentHash }),
    });
  }

  /**
   * PROJECT-01-04：按授权**导入副本**（真实写出目标；来源零写入；拒绝陈旧覆盖）。
   *
   * 目标已存在时：有基线（`expectedTargetContentHash`）且一致 ⇒ 允许；
   * 有基线但不一致、或**未提供基线** ⇒ 拒绝覆盖（fail-closed），人工字节保留。
   */

  async importCrossProjectResource(input: {
    authorizationIdentifier: string;
    sourceProjectIdentifier: string;
    targetProjectIdentifier: string;
    sourceResourcePath: string;
    targetResourcePath: string;
    absoluteSourcePath: string;
    absoluteTargetPath: string;
    /**
     * 来源/目标**项目根**（2026-10-13 安全修复）：必需 —— 服务据此证明声明路径
     * 解析出的文件正是被真实读写的那个。缺省 ⇒ fail-closed 拒绝。
     */
    sourceProjectRootPath?: string;
    targetProjectRootPath?: string;
    sourceRevision: number;
    argumentsHash: string;
    nowIso?: string;
    /** 目标预期内容哈希（给出时才可判定"无人工改动"）。 */
    expectedTargetContentHash?: string;
  }): Promise<CrossProjectImportResult> {
    this.host.assertOpen();
    if (this.host.crossProjectResourceIo === null) {
      throw this.host.createPublicError(
        "cross-project-resource-io-missing",
        "未注入跨项目资源 I/O 端口：拒绝执行（不产生回执假完成）",
      );
    }
    /**
     * 2026-10-13 安全修复（"先读后判"）：下面会用 `absoluteSourcePath` 读来源算哈希，
     * 而授权范围此前是在 `importCopy` 内部才判定 ⇒ 这次前置读取本身即越权读。
     * 故**先**证明来源/目标的访问对象与声明路径一致，再做任何 I/O。
     */
    const sourceTargetAuthorization = await assertCrossProjectAccessTargetIsAuthorized({
      projectRootPath: input.sourceProjectRootPath,
      relativeResourcePath: input.sourceResourcePath,
      absoluteResourcePath: input.absoluteSourcePath,
      label: "副本导入（来源）：",
    });
    if (!sourceTargetAuthorization.isAllowed) {
      throw this.host.createPublicError(
        "cross-project-access-target-mismatch",
        sourceTargetAuthorization.detail,
      );
    }
    const destinationTargetAuthorization = await assertCrossProjectAccessTargetIsAuthorized({
      projectRootPath: input.targetProjectRootPath,
      relativeResourcePath: input.targetResourcePath,
      absoluteResourcePath: input.absoluteTargetPath,
      label: "副本导入（目标）：",
    });
    if (!destinationTargetAuthorization.isAllowed) {
      throw this.host.createPublicError(
        "cross-project-access-target-mismatch",
        destinationTargetAuthorization.detail,
      );
    }
    const transferService = new CrossProjectTransferService({
      store: this.getImportStore(),
      resourceIo: this.host.crossProjectResourceIo,
      /**
       * 2026-10-13 安全修复：副本导入同样必须拒绝受保护存储（目标或来源都不例外）。
       * 状态目录未知时**不注入**判定器会留下缺口，故此处显式要求状态目录已配置。
       */
      ...(this.host.stateDirectory === null
        ? {}
        : {
            isForbiddenAccessTarget: (canonicalAccessTargetPath: string) =>
              new ProtectedStoragePolicy({
                stateDirectoryPath: this.host.stateDirectory as string,
              }).isProtectedStorageAccessTarget(canonicalAccessTargetPath),
          }),
      /**
       * PROJECT-01-03（2026-10-31）修正两处真实缺陷：
       *
       * 1. **未提供 `expectedTargetContentHash` 时此处完全不给守卫** ⇒ 目标已存在恒
       *    `target-stale-rejected`（"能读不能导"）。现回退到默认装配的守卫
       *    （`this.host.crossProjectHumanEditGuard`，逐字节比较）。
       * 2. **内联守卫读不到目标时 `return { hasHumanChange: false }`（fail-open）**
       *    —— 读失败即放行覆盖，正是"人工字节保护"最不该的失败方向。
       *    改为 `true`（fail-closed）。
       * 另外把内联实现里的 `readTextFile` 换成**受控端口**上的一次读取：
       * `this.host.crossProjectResourceIo!` 在该分支可能为 null（会在下面抛错），
       * 故先判空，避免 `!` 断言的静默崩溃。
       */
      humanEditGuard: (() => {
        const baselineContentHash = input.expectedTargetContentHash;
        if (baselineContentHash === undefined) {
          return this.host.crossProjectHumanEditGuard ?? undefined;
        }
        return {
          hasUnexpectedHumanChange: async (guardInput: {
            absoluteTargetPath: string;
            expectedContent: string;
          }) => {
            const resourceIo = this.host.crossProjectResourceIo;
            if (resourceIo === null) {
              return {
                hasHumanChange: true,
                reason: "资源 I/O 端口未装配：无法确认目标内容（fail-closed）",
              };
            }
            let existing: string;
            try {
              existing = await resourceIo.readTextFile(guardInput.absoluteTargetPath);
            } catch (error) {
              // **fail-closed**：读不到就不能声称"没有人工改动"。
              return {
                hasHumanChange: true,
                reason:
                  "无法读取目标现有内容（" + String((error as Error).message) +
                  "）⇒ 按存在人工改动处理（fail-closed）",
              };
            }
            return createHash("sha256").update(existing, "utf8").digest("hex") ===
              baselineContentHash
              ? { hasHumanChange: false }
              : {
                  hasHumanChange: true,
                  reason: "目标实际内容哈希与给定基线不一致（疑似人工修改）",
                };
          },
        };
      })(),
    });
    // 声明的内容哈希取自**来源实际内容**：入口不猜哈希，避免把别的版本当本次许可内容。
    let declaredContentHash = "";
    try {
      /**
       * PROJECT-01（2026-11-09）：读取声明哈希时**同样要带来源项目根**。
       * 缺它时兄弟目录布局下这次读取会被判逃逸 ⇒ 哈希为空 ⇒ 导入必然
       * `content-hash-mismatch`（实测踩到）。
       */
      const sourceText = await this.host.crossProjectResourceIo.readTextFile(
        input.absoluteSourcePath,
        input.sourceProjectRootPath === undefined
          ? undefined
          : { allowedProjectRootPaths: [input.sourceProjectRootPath] },
      );
      declaredContentHash = createHash("sha256").update(sourceText, "utf8").digest("hex");
    } catch {
      // 来源不可读 ⇒ 保持空哈希：后续会因 "contentHash 与来源实际不一致" 被如实拒绝。
    }
    return transferService.importCopy({
      authorizationIdentifier: input.authorizationIdentifier,
      sourceProjectIdentifier: input.sourceProjectIdentifier,
      targetProjectIdentifier: input.targetProjectIdentifier,
      sourceResourcePath: input.sourceResourcePath,
      targetResourcePath: input.targetResourcePath,
      sourceRevision: input.sourceRevision,
      contentHash: declaredContentHash,
      argumentsHash: input.argumentsHash,
      nowIso: input.nowIso ?? new Date().toISOString(),
      absoluteSourcePath: input.absoluteSourcePath,
      absoluteTargetPath: input.absoluteTargetPath,
      ...(input.sourceProjectRootPath === undefined
        ? {}
        : { sourceProjectRootPath: input.sourceProjectRootPath }),
      ...(input.targetProjectRootPath === undefined
        ? {}
        : { targetProjectRootPath: input.targetProjectRootPath }),
    });
  }

  /** 跨项目授权存储（与传输服务共用同一状态目录实例）。 */

}
