/**
 * 主 Agent 委派组调度子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出私有方法 dispatchMainAgentGroups（279 行）：组解析、自我委派拒收、次级规划/直达兜底、
 * 边界清单与运行历史告警；行为逐字保留。host 暴露 stateDirectory / run-history store /
 * planSecondaryTasks / submitTask / runtime.mainAgentInstanceId。
 */
import type { MissionOrigin } from "../orchestration/mission-manager.js";
import { toolNamesAllowedByDefault } from "../orchestration/permission-tool-mapping.js";
import { PermissionCapabilityCatalog } from "../tools/permission-capability-catalog.js";
import type { RunHistoryStore } from "../orchestration/run-history-store.js";
import type { MainAgentFacet } from "./main-agent-facet.js";
import type { SubmissionFacet } from "./submission-facet.js";

type PlanSecondaryTasksInput = Parameters<MainAgentFacet["planSecondaryTasks"]>[0];
type PlanSecondaryTasksResult = Awaited<ReturnType<MainAgentFacet["planSecondaryTasks"]>>;
type SubmitTaskInput = Parameters<SubmissionFacet["submitTask"]>[0];
type SubmitTaskResult = Awaited<ReturnType<SubmissionFacet["submitTask"]>>;

export interface DispatchFacetHost {
  readonly stateDirectory: string | null;
  getSharedRunHistoryStore(): RunHistoryStore;
  planSecondaryTasks(input: PlanSecondaryTasksInput): Promise<PlanSecondaryTasksResult>;
  readonly runtime: { readonly mainAgentInstanceId: string };
  submitTask(input: SubmitTaskInput): Promise<SubmitTaskResult>;
}

export class DispatchFacet {
  constructor(private readonly host: DispatchFacetHost) {}

async dispatchMainAgentGroups(
    input: {
      readonly sessionId: string;
      readonly projectIdentifier?: string;
      readonly conversationIdentifier?: string;
      readonly workspaceRootPath?: string;
      readonly targetAgentInstanceIdentifier?: string;
    },
    groups: ReadonlyArray<{
      title?: unknown;
      description?: unknown;
      targetSecondary?: unknown;
      executionPath?: unknown;
      assignedFileList?: unknown;
    }>,
  ): Promise<{
    readonly summaryText: string;
    readonly childMissionIdentifiers: ReadonlyArray<string>;
  }> {
    const childMissionIdentifiers: string[] = [];
    const missingBoundaryGroupLabels: string[] = [];
    const recordMissingBoundaryHistory = async (
      missionIds: ReadonlyArray<string>,
      groupLabel: string,
    ): Promise<void> => {
      if (this.host.stateDirectory === null || missionIds.length === 0) return;
      const store = this.host.getSharedRunHistoryStore();
      for (const missionIdentifier of missionIds) {
        await store
          .appendEvent({
            missionIdentifier,
            event: {
              eventIdentifier: "boundary-warning:" + missionIdentifier + ":" + String(Date.now()),
              kind: "model-note",
              recordedAtIso: new Date().toISOString(),
              // 方括号前缀留在「执行过程」组，不升格为假回复，但记录可检索。
              payloadJson: JSON.stringify({
                text:
                  "[边界告警] 任务组「" +
                  groupLabel +
                  "」未给文件边界清单（assignedFileList），已按无边界执行，建议补充",
              }),
            },
          })
          .catch(() => undefined);
      }
    };
    /**
     * 2026-12-19（用户实测：云之把任务委派给自己）：自我委派兜底拒收计数。
     * listProjectAgents 已排除调用者自身，这里防模型编造/旧会话缓存的自身标识。
     */
    let invalidSelfDelegationCount = 0;
    const delegatorIdentifier =
      input.targetAgentInstanceIdentifier ?? this.host.runtime.mainAgentInstanceId;
    /**
     * COMM-ENVELOPE P0（2026-12-17）：这里创建的子 mission 全部来自主 Agent 的
     * 决策 JSON 派发 —— prompt 是上级扩充后的指令，绝不是用户本人输入，
     * 来源必须如实落盘（否则呈现层渲染成「用户发送」）。
     *
     * 2026-12-21（V6 P0-2）：来源个体必须是**真实派发者**（持久 L1 实例），
     * 此前硬编码 mainAgentInstanceId，记录里的派发方与真实主 Agent 脱节。
     */
    const delegationOrigin: MissionOrigin = {
      kind: "agent-delegation",
      agentInstanceId: delegatorIdentifier,
    };
    /** V6 P0-2：次级规划失败必须可见，不静默降级为直达 Worker。 */
    let planningFailureNote: string | null = null;
    for (const group of groups) {
      const groupPrompt =
        (typeof group.description === "string" && group.description.trim() !== ""
          ? group.description
          : typeof group.title === "string" && group.title.trim() !== ""
            ? group.title
            : "") || "";
      if (groupPrompt === "") continue;
      const targetSecondary =
        typeof group.targetSecondary === "string" && group.targetSecondary.trim() !== ""
          ? group.targetSecondary.trim()
          : null;
      /**
       * 2026-12-21（V7-4）：组级可选边界声明（主 Agent 粗粒度划定）。
       * 正式边界由次级规划产出；这里只作为规划失败直达兜底时的下限。
       */
      const groupAssignedFileList = Array.isArray(group.assignedFileList)
        ? group.assignedFileList.filter(
            (member): member is string =>
              typeof member === "string" && member.trim() !== "",
          )
        : undefined;
      const groupExecutionPath =
        typeof group.executionPath === "string" && group.executionPath.trim() !== ""
          ? group.executionPath.trim()
          : undefined;
      if (targetSecondary !== null) {
        if (targetSecondary === delegatorIdentifier) {
          /** 自我委派：不投递、不静默改为直接执行，如实汇总告知用户。 */
          invalidSelfDelegationCount += 1;
          continue;
        }
        const planned = await this.host.planSecondaryTasks({
          sessionId: input.sessionId,
          agentInstanceId: targetSecondary,
          description: groupPrompt,
          /** COMM-ENVELOPE P2：本说明来自主 Agent 决策派发，来源如实标注。 */
          promptOrigin: {
            kind: "agent",
            label: delegatorIdentifier,
          },
        }).catch((error: unknown) => {
          planningFailureNote =
            "次级 Agent「" + targetSecondary + "」规划失败（" +
            (error instanceof Error ? error.message : String(error)) +
            "），其任务组已按原始说明直接下派；请检查该次级 Agent 的模型可用性。";
          return [];
        });
        if (planned.length > 0) {
          const createdInGroupIds: string[] = [];
          let hasMergedListInGroup = false;
          for (const plannedTask of planned) {
            // 次级规划漏写清单/目录时用组级边界兜底；次级显式给出时优先用次级的。
            const effectiveAssignedFileList =
              plannedTask.assignedFileList !== undefined &&
              plannedTask.assignedFileList.length > 0
                ? plannedTask.assignedFileList
                : groupAssignedFileList;
            const effectiveExecutionPath =
              plannedTask.executionPath !== undefined &&
              plannedTask.executionPath.trim() !== ""
                ? plannedTask.executionPath.trim()
                : groupExecutionPath;
            if (
              effectiveAssignedFileList !== undefined &&
              effectiveAssignedFileList.length > 0
            ) {
              hasMergedListInGroup = true;
            }
            const plannedChild = await this.host.submitTask({
              sessionId: input.sessionId,
              taskIdentifier:
                "gui-plan-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6),
              prompt: plannedTask.description,
              /**
               * 2026-12-14（P1）：次级规划的授权**直达**三级 Worker；
               * 次级未给授权时 fail-closed 到只读白名单，不再静默放开全部工具。
               */
              allowedToolNames:
                plannedTask.allowedToolNames ??
                toolNamesAllowedByDefault(new PermissionCapabilityCatalog(), "assist"),
              ...(plannedTask.thinkingIntensity === undefined
                ? {}
                : { thinkingIntensity: plannedTask.thinkingIntensity }),
              ...(input.projectIdentifier === undefined
                ? {}
                : { projectIdentifier: input.projectIdentifier }),
              ...(input.conversationIdentifier === undefined
                ? {}
                : { conversationIdentifier: input.conversationIdentifier }),
              ...(input.workspaceRootPath === undefined
                ? {}
                : { workspaceRootPath: input.workspaceRootPath }),
              ...(plannedTask.targetTertiaryAgentInstanceIdentifier === undefined
                ? {}
                : {
                    targetAgentInstanceIdentifier:
                      plannedTask.targetTertiaryAgentInstanceIdentifier,
                  }),
              /** V6 P0-2：子任务的责任次级登记为真实持久 L2，不造虚拟身份。 */
              responsibleSecondaryAgentInstanceId: targetSecondary,
              /** 次级划定的执行边界（缺省回退组级）随任务落盘并传至 central task 种子。 */
              ...(effectiveAssignedFileList === undefined || effectiveAssignedFileList.length === 0
                ? {}
                : { assignedFileList: effectiveAssignedFileList }),
              ...(effectiveExecutionPath === undefined
                ? {}
                : { executionPath: effectiveExecutionPath }),
              origin: delegationOrigin,
            });
            if (plannedChild.missionIdentifier) {
              childMissionIdentifiers.push(plannedChild.missionIdentifier);
              createdInGroupIds.push(plannedChild.missionIdentifier);
            }
          }
          if (!hasMergedListInGroup) {
            missingBoundaryGroupLabels.push(
              typeof group.title === "string" && group.title.trim() !== ""
                ? group.title.trim()
                : groupPrompt.slice(0, 24),
            );
            await recordMissingBoundaryHistory(
              createdInGroupIds,
              missingBoundaryGroupLabels.at(-1) as string,
            );
          }
          continue;
        }
      }
      const child = await this.host.submitTask({
        sessionId: input.sessionId,
        taskIdentifier:
          "gui-group-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6),
        prompt: groupPrompt,
        origin: delegationOrigin,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.workspaceRootPath === undefined
          ? {}
          : { workspaceRootPath: input.workspaceRootPath }),
        /** V6 P0-2：直达兜底同样登记真实责任次级（若该组指定了次级）。 */
        ...(targetSecondary === null
          ? {}
          : { responsibleSecondaryAgentInstanceId: targetSecondary }),
        /**
         * 2026-12-21（V7-3）：指定了次级的任务组必须**以该次级身份执行**，
         * 而不是落成无身份的 legacy L3 Worker。目标为持久 L2 时 Worker 带
         * L2 身份档案（hierarchyLevel=2），自动获得 agent_delegate/spawn/manage
         * 委托三件套 + 只读工具面（isDelegatingLayer），
         * 由它亲自拆解并向三级派发 —— 这正是「次级不亲自执行」的设计路径。
         */
        ...(targetSecondary === null
          ? {}
          : { targetAgentInstanceIdentifier: targetSecondary }),
        /** V7-4：组级边界声明作为直达兜底下限（次级规划成功时逐项回退合并）。 */
        ...(groupAssignedFileList === undefined || groupAssignedFileList.length === 0
          ? {}
          : { assignedFileList: groupAssignedFileList }),
        ...(groupExecutionPath === undefined
          ? {}
          : { executionPath: groupExecutionPath }),
      });
      if (child.missionIdentifier) childMissionIdentifiers.push(child.missionIdentifier);
      if (groupAssignedFileList === undefined || groupAssignedFileList.length === 0) {
        const missingLabel =
          typeof group.title === "string" && group.title.trim() !== ""
            ? group.title.trim()
            : groupPrompt.slice(0, 24);
        missingBoundaryGroupLabels.push(missingLabel);
        if (child.missionIdentifier !== null && child.missionIdentifier !== undefined) {
          await recordMissingBoundaryHistory([child.missionIdentifier], missingLabel);
        }
      }
    }
    const groupTitles = groups
      .map((group) =>
        typeof group.title === "string" && group.title.trim() !== ""
          ? group.title.trim()
          : "任务组",
      )
      .filter((title) => title !== "任务组");
    const summaryText =
      "已安排 " + String(childMissionIdentifiers.length) + " 个任务组，正在并行处理。\n" +
      (groupTitles.length > 0
        ? groupTitles.map((title) => "- " + title).join("\n") + "\n"
        : "") +
      (invalidSelfDelegationCount > 0
        ? "另有 " +
          String(invalidSelfDelegationCount) +
          " 个任务组的委派目标无效（不能把任务委派给自己），未予执行；请让我先创建次级 Agent 承接。\n"
        : "") +
      (planningFailureNote === null ? "" : planningFailureNote + "\n") +
      (missingBoundaryGroupLabels.length === 0
        ? ""
        : "提醒：" +
          String(missingBoundaryGroupLabels.length) +
          " 个任务组未给文件边界清单（assignedFileList），已按无边界执行，建议补充（组：" +
          missingBoundaryGroupLabels.join("、") +
          "）。\n") +
      "完成后我会汇报结果和需要你决定的问题。";
    return { summaryText, childMissionIdentifiers };
  }
}

