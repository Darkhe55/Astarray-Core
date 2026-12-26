/**
 * 任务提交子门面（2026-12-19，拆分自 public-sdk.ts）。
 *
 * 抽出 submitTask（行为/签名逐字保留）：先按 AgentProfileRegistry 补全目标展示信息，
 * 再委托 MissionSubmissionService（由 facade 经 host 端口提供）。
 */
import { AgentProfileRegistry } from "../orchestration/agent-profile-registry.js";
import type { DelegatedThinkingIntensity } from "../orchestration/delegated-tool-scope.js";
import type { MissionOrigin } from "../orchestration/mission-manager.js";
import type { MissionSubmissionService } from "../orchestration/mission-submission-service.js";
import type { PublicTaskResult } from "../public-sdk-types.js";

export interface SubmissionFacetHost {
  readonly stateDirectory: string | null;
  /** V19-P1-4 方案A：用户直接任务提交入口打码（幂等，对合法占位符不重复包裹）。 */
  readonly maskUserIngressText?: (text: string) => string;
  getMissionSubmissionService(): MissionSubmissionService;
}

export class SubmissionFacet {
  constructor(private readonly host: SubmissionFacetHost) {}

async submitTask(input: {
    sessionId: string;
    taskIdentifier: string;
    prompt: string;
    idempotencyKey?: string;
    /**
     * 可选：把本次任务归属到指定项目（GUI 多项目场景）。
     * 缺省时沿用运行时登记的 `registeredProjectRoots[0]`（行为不变）。
     */
    projectIdentifier?: string;
    /** 2026-12-03：把子任务归入同一个会话，便于合并显示过程。 */
    conversationIdentifier?: string;
    /**
     * 可选：本任务的执行根（GUI 多项目）。
     * 给出时工具只能在该目录内读写；缺省沿用运行时登记的工作区（旧行为不变）。
     * 必须是**已存在的绝对目录**（fail-closed）。
     */
    workspaceRootPath?: string;
    /**
     * 可选：指定执行该任务的 Agent 实例（GUI 投递目标）。
     * 必须是核心登记里**存在且未回收**的 Agent；否则 fail-closed。
     */
    targetAgentInstanceIdentifier?: string;
    /** 2026-12-02：GUI 已知的 Agent 显示名/层级/上级（仅用于对话提示词）。 */
    targetAgentDisplayName?: string;
    targetAgentHierarchyLevel?: number;
    targetAgentParentIdentifier?: string | null;
    /**
     * 2026-12-14（P1 工具授权接线）：上级授予目标 Agent 的工具白名单。
     * 给出时目标 Worker 只暴露这些工具（编排器再与真实工具表求交）；
     * 缺省保持旧行为（不收窄），仅委托/规划链路应显式传入。
     */
    allowedToolNames?: ReadonlyArray<string>;
    /** 2026-12-15（P4）：上级自分配的思考强度（缺省 standard）。 */
    thinkingIntensity?: DelegatedThinkingIntensity;
    /**
     * R81（2026-10-31）：本次 mission **归属的目标**（创建时绑定）。
     *
     * 门禁在 mission 启动时评估，因此必须在创建时绑定；目标不存在 ⇒ 提交失败。
     */
    goalIdentifier?: string;
    /**
     * COMM-ENVELOPE P0（2026-12-17）：mission 真实来源（事实身份）。
     * 仅委派链路（主 Agent 决策 JSON 派发）显式传 `agent-delegation`；
     * 真实用户通道缺省（控制器按 user 落盘）。
     */
    origin?: MissionOrigin;
    /** 2026-12-21（V6 P0-2）：真实责任次级（持久 L2）；缺省生成虚拟身份。 */
    responsibleSecondaryAgentInstanceId?: string;
    /** 2026-12-21（V6 P0-3）：三级执行者的分配文件清单（项目相对路径）。 */
    assignedFileList?: ReadonlyArray<string>;
    /** 允许写入的项目相对目录（随 mission 落 central task 种子 executionPath）。 */
    executionPath?: string;
    /** 控制面闭环直入：跳过指令窗口排队直接受理（默认 false 行为不变）。 */
    controlPlane?: boolean;
    /** 控制器构建 Worker 工具面时最终剔除的工具名。 */
    excludeToolNames?: ReadonlyArray<string>;
    /** 排队兜底时的待绑定验收 rollup 链接意图（补位创建 mission 时挂到该待命任务）。 */
    rollupLinkIntent?: { readonly waitingMissionIdentifier: string; readonly reviewRound: number };
  }): Promise<PublicTaskResult> {
    /**
     * V19-P1-4：门面 submitTask 也是 GUI 直接键入任务的用户入口，同样接入打码；
     * 内部 agent-delegation 派生任务跳过（其上游提示已打码且为上级组装文本）。
     * 打码对合法占位符幂等，conversation-facet 非主分支已打码文本走到此处不会二次包裹。
     */
    if (input.origin?.kind !== "agent-delegation") {
      const maskedPrompt = this.host.maskUserIngressText?.(input.prompt) ?? input.prompt;
      if (maskedPrompt !== input.prompt) input = { ...input, prompt: maskedPrompt };
    }
    /** MISSION-WRITE-01 切片 3/4：编排已迁到 MissionSubmissionService（状态经端口注入）。 */
    let resolvedInput = input;
    if (input.targetAgentInstanceIdentifier !== undefined && this.host.stateDirectory !== null) {
      const profile = await new AgentProfileRegistry({ stateDirectory: this.host.stateDirectory })
        .get(input.targetAgentInstanceIdentifier)
        .catch(() => null);
      if (profile !== null) {
        resolvedInput = {
          ...input,
          targetAgentDisplayName: profile.displayName,
          targetAgentHierarchyLevel: profile.hierarchyLevel,
          targetAgentParentIdentifier: profile.parentAgentInstanceIdentifier,
          /**
           * 用户直发给持久 L2/L3（或明确指定了 L2/L3 责任者）时，责任次级默认取该真实目标 id，
           * 避免控制器只收到 targetAgentInstanceIdentifier 而生成虚拟 `secondary:mission-*`。
           */
          ...(input.responsibleSecondaryAgentInstanceId === undefined &&
          profile.hierarchyLevel >= 2 &&
          profile.hierarchyLevel <= 3
            ? { responsibleSecondaryAgentInstanceId: input.targetAgentInstanceIdentifier }
            : {}),
        };
      }
    }
    return await this.host.getMissionSubmissionService().submitTask(resolvedInput);
  }
}
