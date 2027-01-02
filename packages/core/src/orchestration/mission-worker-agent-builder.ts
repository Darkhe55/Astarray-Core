/**
 * MissionOrchestrator 的 WorkerAgent 构造逻辑（2026-12-30，从 mission-orchestrator.ts 的 protected buildWorkerAgent 方法体拆出）。
 *
 * 行为逐字保留：按身份/层级/授权过滤工具面、装配委派/环境提案等描述符与 Worker 选项后构造 WorkerAgent。
 * 宿主只暴露三处依赖：orchestratorOptions 以及 earlyStopObservationsByTask / resumeCorrectionDirectivesByTask 两个任务级 Map。
 */

import { PROPOSE_ENVIRONMENT_TOOL_DESCRIPTOR } from "../tools/environment-proposal-descriptor.js";
import { SENSE_TOOL_DESCRIPTORS } from "../tools/sense-tools.js";
import { buildFullDocumentation } from "../tools/tool-documentation-recall.js";
import { buildToolPublicDocumentation } from "../tools/tool-public-documentation-registry.js";
import { DELEGATED_THINKING_INTENSITIES, filterToolDescriptorsByAllowedNames, parseDelegatedThinkingIntensity, parseDelegationManageRequest } from "./delegated-tool-scope.js";
import { resolvePublisherRecipientIdForTask } from "./task-publisher-feedback-route.js";
import type { MissionOrchestratorOptions } from "./mission-orchestrator-options.js";
import { MAX_ACTIVE_CHILD_AGENTS_PER_AGENT } from "./mission-orchestrator-options.js";
import type { WorkerAgentOptions } from "./worker-agent-types.js";
import { WorkerAgent } from "./worker-agent.js";

export interface WorkerAgentBuilderHost {
  readonly orchestratorOptions: MissionOrchestratorOptions;
  readonly earlyStopObservationsByTask: Map<
    string,
    { producedTextLength: number; iterationCount: number; outcomeDetail: string }
  >;
  readonly resumeCorrectionDirectivesByTask: Map<string, string>;
}

export function buildWorkerAgentForOrchestrator(
  host: WorkerAgentBuilderHost,
  options: WorkerAgentOptions,
): WorkerAgent {
    const identity = options.agentIdentityProfile;
    const isDelegatingLayer =
      identity !== undefined && identity.hierarchyLevel <= 2 && host.orchestratorOptions.delegationPort !== undefined;
    /**
     * 2026-12-15（P2）：三级可在任务量/难度超出单链时创建四级并行加速。
     * 三级**保留上级授予的工具面**（不切只读），只额外获得委托三件套；
     * 四级及以下不再下发（委派链最深四级）。
     */
    const canSpawnQuaternary =
      identity !== undefined && identity.hierarchyLevel === 3 && host.orchestratorOptions.delegationPort !== undefined;
    const readonlyNames = new Set(host.orchestratorOptions.readonlyToolNames ?? []);
    const grantedNames =
      identity?.allowedToolNames !== undefined
        ? new Set(identity.allowedToolNames)
        : host.orchestratorOptions.delegatedToolNames !== undefined
          ? new Set(host.orchestratorOptions.delegatedToolNames)
          : null;
    /** V18 P1：proposeEnvironment 只对 L2 开放（L3 执行层不开放环境提案权）。 */
    const canProposeEnvironment =
      isDelegatingLayer && identity !== undefined && identity.hierarchyLevel === 2;
    const filteredDescriptors = isDelegatingLayer
      ? (() => {
          const base = (options.availableToolDescriptors ?? []).filter(
            (descriptor) =>
              readonlyNames.has(descriptor.name) ||
              (canProposeEnvironment && descriptor.name === "proposeEnvironment"),
          );
          if (
            canProposeEnvironment &&
            !base.some((descriptor) => descriptor.name === "proposeEnvironment")
          ) {
            return [...base, PROPOSE_ENVIRONMENT_TOOL_DESCRIPTOR];
          }
          return base;
        })()
      : filterToolDescriptorsByAllowedNames(
          options.availableToolDescriptors ?? [],
          grantedNames === null ? null : [...grantedNames],
        ).filter((descriptor) => descriptor.name !== "proposeEnvironment");
    const delegationDescriptor =
      isDelegatingLayer || canSpawnQuaternary
        ? {
            // 工具名只用 a-zA-Z0-9_-（下划线而非点号）：OpenAI/Anthropic 函数名校验拒绝点号。
            name: "agent_delegate",
            summary:
              "把子任务派给已存在的直属下一级 Agent（targetAgentInstanceIdentifier 必填，且必须指向已存在的直属下一级持久个体；尚无下级时请先用 agent_spawn 创建）。",
            category: "restricted" as const,
            mutationKind: "none" as const,
            backupPolicy: "not-required" as const,
            authorizationPolicy: "standard" as const,
            supportedTaskTypes: ["delegation"],
            isIdempotent: false,
            inputSchema: {
              type: "object",
              properties: {
                tasks: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      description: { type: "string" },
                      targetAgentInstanceIdentifier: {
                        type: "string",
                        description: "目标下级 Agent 实例标识（agent_delegate 必填且须已存在的直属下一级；agent_spawn 省略则新建持久下级，填入则复用该直属下级）。",
                      },
                      allowedToolNames: { type: "array", items: { type: "string" } },
                      thinkingIntensity: {
                        type: "string",
                        enum: [...DELEGATED_THINKING_INTENSITIES],
                      },
                      assignedFileList: {
                        type: "array",
                        items: { type: "string" },
                        description: "子任务分配文件/目录清单（前缀覆盖子目录）；未给 readableFileList 时兼容视为可读范围。",
                      },
                      readableFileList: {
                        type: "array",
                        items: { type: "string" },
                        description: "子任务允许读取的项目相对文件/目录清单（L3+ 读门禁依据，前缀覆盖子目录）；prompt 的可读范围由本字段自动生成。",
                      },
                      executionPath: {
                        type: "string",
                        description: "子任务允许写入的项目相对目录（可选）。",
                      },
                      dependsOn: {
                        type: "array",
                        items: { type: "string" },
                        description: "可选依赖声明（如验收类任务依赖的产出任务标识/组标识）；验收类任务应显式声明避免与产出并发。",
                      },
                    },
                    required: ["description"],
                  },
                },
              },
              required: ["tasks"],
            },
          }
        : null;
    const delegationDescriptors =
      delegationDescriptor === null
        ? []
        : [
            delegationDescriptor,
            {
              ...delegationDescriptor,
              name: "agent_spawn",
              summary:
                "创建持久下级并派发任务（或复用已存在的直属下一级）：不传 targetAgentInstanceIdentifier 时新建持久下级（parent=自己，可给 displayName）并派发；传已存在的直属下一级 target 时复用该下级并派发。新建下级模型缺省继承上级模型，可给 modelIdentifier 显式指定（受该层级可用模型列表约束）。",
              inputSchema: {
                ...delegationDescriptor.inputSchema,
                properties: {
                  ...delegationDescriptor.inputSchema.properties,
                  tasks: {
                    ...delegationDescriptor.inputSchema.properties.tasks,
                    items: {
                      ...delegationDescriptor.inputSchema.properties.tasks.items,
                      properties: {
                        ...delegationDescriptor.inputSchema.properties.tasks.items.properties,
                        displayName: {
                          type: "string",
                          description: "新建持久下级时的显示名称（可选；省略时从 description 生成；仅新建时生效）。",
                        },
                        modelIdentifier: {
                          type: "string",
                          minLength: 1,
                          description: "新建持久下级时显式指定的模型标识（可选，非空字符串；缺省继承上级模型，受该层级可用模型列表约束；仅新建时生效）。",
                        },
                      },
                    },
                  },
                },
              },
            },
            {
              ...delegationDescriptor,
              name: "agent_manage",
              summary: "取消已派发的子任务；只接受 action=cancel 与 missionIdentifiers。",
              inputSchema: {
                type: "object",
                properties: {
                  action: { type: "string", enum: ["cancel"] },
                  missionIdentifiers: { type: "array", items: { type: "string" } },
                },
                required: ["action", "missionIdentifiers"],
              },
            },
          ];
    const delegationPort = host.orchestratorOptions.delegationPort;
    const wrappedToolPort =
      delegationDescriptor !== null && delegationPort !== undefined
        ? {
            execute: async (
              toolName: string,
              argumentsJson: string,
              callId: string,
              cancellationSignal: AbortSignal,
            ) => {
              if (
                toolName !== "agent_delegate" &&
                toolName !== "agent_spawn" &&
                toolName !== "agent_manage"
              ) {
                return await options.toolPort.execute(
                  toolName,
                  argumentsJson,
                  callId,
                  cancellationSignal,
                );
              }
              if (toolName === "agent_manage") {
                try {
                  const parsedManage = parseDelegationManageRequest(argumentsJson);
                  if (parsedManage === null) {
                    return {
                      kind: "error" as const,
                      callId,
                      errorCode: "manage-invalid",
                      errorMessage: "agent_manage 只接受 action=cancel 与非空 missionIdentifiers。",
                      isIdempotencyConfirmed: true,
                    };
                  }
                  const result = await delegationPort.manage?.({
                    missionIdentifiers: parsedManage.missionIdentifiers,
                    action: "cancel",
                  });
                  return {
                    kind: "success" as const,
                    callId,
                    outputText: JSON.stringify({ cancelled: result?.cancelled ?? [] }),
                    isSideEffectFree: false,
                  };
                } catch (error) {
                  return {
                    kind: "error" as const,
                    callId,
                    errorCode: "manage-failed",
                    errorMessage: error instanceof Error ? error.message : String(error),
                    isIdempotencyConfirmed: false,
                  };
                }
              }
              try {
                const parsed = JSON.parse(argumentsJson) as {
                  tasks?: Array<{
                    description?: unknown;
                    targetAgentInstanceIdentifier?: unknown;
                    allowedToolNames?: unknown;
                    thinkingIntensity?: unknown;
                    assignedFileList?: unknown;
                    dependsOn?: unknown;
                    readableFileList?: unknown;
                    executionPath?: unknown;
                    displayName?: unknown;
                    modelIdentifier?: unknown;
                  }>;
                };
                const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
                if (
                  toolName === "agent_spawn" &&
                  rawTasks.some(
                    (task) =>
                      task !== null &&
                      typeof task === "object" &&
                      task.modelIdentifier !== undefined &&
                      (typeof task.modelIdentifier !== "string" ||
                        task.modelIdentifier.trim() === ""),
                  )
                ) {
                  return {
                    kind: "error" as const,
                    callId,
                    errorCode: "delegate-model-identifier-invalid",
                    errorMessage:
                      "agent_spawn 的 modelIdentifier 必须是非空字符串（trim 后非空）；缺省继承上级模型时请省略该字段。",
                    isIdempotencyConfirmed: true,
                  };
                }
                const tasks = rawTasks
                  .filter(
                    (task): task is {
                      description: string;
                      targetAgentInstanceIdentifier?: string;
                      allowedToolNames?: ReadonlyArray<string>;
                      thinkingIntensity?: unknown;
                      assignedFileList?: unknown;
                      dependsOn?: unknown;
                      readableFileList?: unknown;
                      executionPath?: unknown;
                      displayName?: unknown;
                      modelIdentifier?: unknown;
                    } =>
                      typeof task.description === "string" && task.description.trim() !== "",
                  )
                  .map((task) => {
                    const thinkingIntensity = parseDelegatedThinkingIntensity(
                      task.thinkingIntensity,
                    );
                    const assignedFileList = Array.isArray(task.assignedFileList)
                      ? task.assignedFileList.filter(
                          (entry): entry is string =>
                            typeof entry === "string" && entry.trim() !== "",
                        )
                      : [];
                    return {
                      description: task.description,
                      ...(typeof task.targetAgentInstanceIdentifier === "string" &&
                      task.targetAgentInstanceIdentifier.trim() !== ""
                        ? { targetAgentInstanceIdentifier: task.targetAgentInstanceIdentifier.trim() }
                        : {}),
                      ...(Array.isArray(task.allowedToolNames)
                        ? {
                            allowedToolNames: task.allowedToolNames.filter(
                              (name): name is string => typeof name === "string",
                            ),
                          }
                        : {}),
                      ...(thinkingIntensity === undefined ? {} : { thinkingIntensity }),
                      ...(assignedFileList.length === 0 ? {} : { assignedFileList }),
                      ...(Array.isArray(task.dependsOn)
                        ? {
                            dependsOn: task.dependsOn
                              .filter((d): d is string => typeof d === "string" && d.trim() !== "")
                              .map((d) => d.trim()),
                          }
                        : {}),
                      ...(Array.isArray(task.readableFileList)
                        ? {
                            readableFileList: task.readableFileList
                              .filter(
                                (entry): entry is string =>
                                  typeof entry === "string" && entry.trim() !== "",
                              )
                              .map((entry) => entry.trim()),
                          }
                        : {}),
                      ...(typeof task.executionPath === "string" &&
                      task.executionPath.trim() !== ""
                        ? { executionPath: task.executionPath.trim() }
                        : {}),
                      ...(typeof task.displayName === "string" && task.displayName.trim() !== ""
                        ? { displayName: task.displayName.trim() }
                        : {}),
                      ...(toolName === "agent_spawn" &&
                      typeof task.modelIdentifier === "string" &&
                      task.modelIdentifier.trim() !== ""
                        ? { modelIdentifier: task.modelIdentifier.trim() }
                        : {}),
                    };
                  });
                if (tasks.length === 0) {
                  return {
                    kind: "error" as const,
                    callId,
                    errorCode: "delegate-tasks-empty",
                    errorMessage: "delegate 至少需要一个非空 description。",
                    isIdempotencyConfirmed: true,
                  };
                }
                if (delegationPort.getActiveChildFanout !== undefined) {
                  const fanoutSnapshot = await delegationPort.getActiveChildFanout();
                  const limit = fanoutSnapshot.limit ?? MAX_ACTIVE_CHILD_AGENTS_PER_AGENT;
                  const activeCount = fanoutSnapshot.activeChildAgentIds.length;
                  const projectedTargetIds = new Set(fanoutSnapshot.activeChildAgentIds);
                  let newSpawnCount = 0;
                  for (const task of tasks) {
                    if (
                      toolName === "agent_spawn" &&
                      (task.targetAgentInstanceIdentifier === undefined ||
                        task.targetAgentInstanceIdentifier.trim() === "")
                    ) {
                      newSpawnCount += 1;
                    } else if (
                      task.targetAgentInstanceIdentifier !== undefined &&
                      task.targetAgentInstanceIdentifier.trim() !== ""
                    ) {
                      projectedTargetIds.add(task.targetAgentInstanceIdentifier.trim());
                    }
                  }
                  const projectedCount = projectedTargetIds.size + newSpawnCount;
                  if (projectedCount > limit) {
                    return {
                      kind: "error" as const,
                      callId,
                      errorCode: "delegation-fanout-limit",
                      errorMessage:
                        `委派扇出超出上限：当前活跃子级数 ${String(activeCount)}，上限 ${String(limit)}，` +
                        `本批次派完后预计活跃子级数达 ${String(projectedCount)}，已整批拒绝派发（未创建任何子任务）；` +
                        "请等待部分子任务收口或用 agent_manage 取消部分子任务后减小批次重试。",
                      isIdempotencyConfirmed: true,
                    };
                  }
                }
                const overlapSpawnHints: string[] = [];
                const seenOverlapChildIds = new Set<string>();
                if (
                  toolName === "agent_spawn" &&
                  delegationPort.getActiveChildDelegationTargets !== undefined
                ) {
                  const existingTargets = await delegationPort.getActiveChildDelegationTargets();
                  const normalizeEntry = (s: string): string =>
                    s.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
                  const overlaps = (a: string, b: string): boolean =>
                    a !== "" && b !== "" && (a === b || a.startsWith(b + "/") || b.startsWith(a + "/"));
                  for (const task of tasks) {
                    // 仅新建 spawn（不带 target 复用）需要重叠提示；复用已有 target 本身就是复用行为。
                    if (task.targetAgentInstanceIdentifier !== undefined && task.targetAgentInstanceIdentifier.trim() !== "") continue;
                    const taskScope = [
                      ...(task.assignedFileList ?? []),
                      ...(task.executionPath !== undefined && task.executionPath.trim() !== "" ? [task.executionPath] : []),
                    ].map(normalizeEntry).filter((s) => s !== "");
                    if (taskScope.length === 0) continue;
                    const hitChild = existingTargets.find((existing) => {
                      const existingScope = [
                        ...(existing.assignedFileList ?? []),
                        ...(existing.executionPath !== undefined ? [existing.executionPath] : []),
                      ].map(normalizeEntry).filter((s) => s !== "");
                      return taskScope.some((ts) => existingScope.some((es) => overlaps(ts, es)));
                    });
                    if (hitChild !== undefined && !seenOverlapChildIds.has(hitChild.agentInstanceIdentifier)) {
                      seenOverlapChildIds.add(hitChild.agentInstanceIdentifier);
                      overlapSpawnHints.push(
                        `检测到与既有下级 ${hitChild.agentInstanceIdentifier}（同目标）重叠，建议优先 agent_delegate 复用或 closeCentralTask adjust 调整，而非新建`,
                      );
                    }
                  }
                }
                const result = await delegationPort.delegate({
                  spawn: toolName === "agent_spawn",
                  tasks,
                });
                return {
                  kind: "success" as const,
                  callId,
                  outputText: JSON.stringify({
                    missionIdentifiers: result.missionIdentifiers,
                    ...(result.targetAgentInstanceIdentifiers === undefined
                      ? {}
                      : { targetAgentInstanceIdentifiers: result.targetAgentInstanceIdentifiers }),
                    ...(result.createdAgentInstanceIdentifiers === undefined
                      ? {}
                      : { createdAgentInstanceIdentifiers: result.createdAgentInstanceIdentifiers }),
                    ...((result.delegationHints?.length ?? 0) === 0 && overlapSpawnHints.length === 0
                      ? {}
                      : { delegationHints: [...(result.delegationHints ?? []), ...overlapSpawnHints] }),
                  }),
                  isSideEffectFree: false,
                };
              } catch (error) {
                return {
                  kind: "error" as const,
                  callId,
                  errorCode: "delegate-failed",
                  errorMessage: error instanceof Error ? error.message : String(error),
                  isIdempotencyConfirmed: false,
                };
              }
            },
          }
        : options.toolPort;
    return new WorkerAgent({
      ...options,
      /** TOOL-INDEX-01 二期：索引式工具面透传（缺省 ⇒ worker 全量声明）。 */
      ...(host.orchestratorOptions.indexedToolSurface == null
        ? {}
        : { indexedToolSurface: host.orchestratorOptions.indexedToolSurface }),
      /**
       * 2026-12-14（P1 修正）：过滤后的工具面**必须生效**。
       * 此前 availableToolDescriptors 只在有委托工具时才覆盖，三级 Worker 的
       * 白名单（身份档案 / mission 级兜底授权）被整体丢弃 ⇒ 静默全量。
       */
      availableToolDescriptors: (() => {
        /** SENSE-01：感知四件套对 L2/L3（及无身份档案的普通执行 worker）暴露；L4 不暴露。 */
        const existingNames = new Set([
          ...filteredDescriptors.map((descriptor) => descriptor.name),
          ...delegationDescriptors.map((descriptor) => descriptor.name),
        ]);
        const senseDescriptorsToAdd =
          identity === undefined || identity.hierarchyLevel <= 3
            ? SENSE_TOOL_DESCRIPTORS.filter(
                (descriptor) => !existingNames.has(descriptor.name),
              )
            : [];
        return [
          ...filteredDescriptors,
          ...delegationDescriptors,
          ...senseDescriptorsToAdd,
        ];
      })(),
      ...(delegationDescriptor === null ? {} : { toolPort: wrappedToolPort }),
      /**
       * G5（第 233 轮）：早停**只记录、不续跑**（本增量行为中性）。
       * 上游若自带回调则一并转发。
       */
      /**
       * G4（第 282 轮）：提供登记表 + 注入器 ⇒ 构造注入；**任一工具缺登记 ⇒ 整体不注入**（fail-closed）。
       * 未提供 ⇒ 返回空对象（提示词逐字不变）。
       */
      ...(() => {
        const registry = host.orchestratorOptions.workerFactories.toolDocumentationRegistry;
        const injector = host.orchestratorOptions.workerFactories.toolDocumentationInjector;
        if (registry === undefined || injector === undefined) return {};
        try {
          const assignedTools = (options.availableToolDescriptors ?? []).map((descriptor) =>
            buildToolPublicDocumentation({
              descriptor,
              registryEntry: registry[descriptor.name],
            }),
          );
          if (assignedTools.length === 0) return {};
          return {
            toolDocumentationInjection: {
              injector,
              documentation: buildFullDocumentation({
                toolGroupIdentifier: "assigned-tools",
                toolGroupRevision: 1,
                assignedTools,
              }),
            },
          };
        } catch {
          return {};
        }
      })(),
      /** G4（第 290 轮，§31.5）：**只透传原料**；说明由 WorkerAgent 用自身描述符构造。 */
      ...(host.orchestratorOptions.workerFactories.toolDocumentationRegistry === undefined
        ? {}
        : { toolDocumentationRegistry: host.orchestratorOptions.workerFactories.toolDocumentationRegistry }),
      ...(host.orchestratorOptions.workerFactories.toolDocumentationInjector === undefined
        ? {}
        : { toolDocumentationInjector: host.orchestratorOptions.workerFactories.toolDocumentationInjector }),
      /** HISTORY-01-02（第 42 轮）：运行历史存储透传给 worker。 */
      ...(host.orchestratorOptions.workerFactories.runHistoryStore === undefined
        ? {}
        : { runHistoryStore: host.orchestratorOptions.workerFactories.runHistoryStore }),
      onEarlyStopDetected: (observation) => {
        host.earlyStopObservationsByTask.set(options.task.id, observation);
        options.onEarlyStopDetected?.(observation);
      },
      ...(host.resumeCorrectionDirectivesByTask.has(options.task.id)
        ? {
            resumeCorrectionDirective:
              host.resumeCorrectionDirectivesByTask.get(options.task.id) as string,
          }
        : {}),
      task: {
        ...options.task,
        publishedByRecipientId: resolvePublisherRecipientIdForTask({
          task: options.task,
          publisherRecipientId: `scheduler:${options.missionId}`,
        }),
      },
    });
  }
