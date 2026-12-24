/**
 * 主 Agent 委派组调度子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * dispatchMainAgentGroups：组解析、自我委派拒收、L2 任务组直投 L2 本人回合 / 无次级组直达兜底、
 * 边界清单与运行历史告警。host 暴露 stateDirectory / run-history store /
 * submitTask / runtime.mainAgentInstanceId。
 */
import type { MissionOrigin } from "../orchestration/mission-manager.js";
import type { RunHistoryStore } from "../orchestration/run-history-store.js";
import type { SubmissionFacet } from "./submission-facet.js";

type SubmitTaskInput = Parameters<SubmissionFacet["submitTask"]>[0];
type SubmitTaskResult = Awaited<ReturnType<SubmissionFacet["submitTask"]>>;

export interface DispatchFacetHost {
  readonly stateDirectory: string | null;
  getSharedRunHistoryStore(): RunHistoryStore;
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
       * 组级边界声明：有 targetSecondary 时随 L2 mission 直接下发；
       * 无 targetSecondary 直达兜底时作为执行者边界。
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
        /**
         * L2→L3 持久链段 1：每组直接投一个 mission 给 L2 本人回合（target 与责任次级均为该 L2），
         * 由 L2 在 delegating-worker 工具面（只读 + agent_spawn/agent_delegate）下自行组织三级；
         * 不再经无工具的次级纯文本规划直派三级临时 Worker。
         */
        const child = await this.host.submitTask({
          sessionId: input.sessionId,
          taskIdentifier:
            "gui-group-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6),
          prompt: groupPrompt,
          targetAgentInstanceIdentifier: targetSecondary,
          responsibleSecondaryAgentInstanceId: targetSecondary,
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
        continue;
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
        /** V7-4：无次级直达组的组级边界声明。 */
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

