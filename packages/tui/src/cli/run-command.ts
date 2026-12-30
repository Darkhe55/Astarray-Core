/**
 * run 命令（T11 / T07D-R1-04）。
 * 通过公共应用服务（AstarrayApplicationFacade）提交与查询任务，
 * 与 SDK 消费者使用同一入口、同一状态源（不再直接调用内部控制器）。
 */
import path from "node:path";
import { astarrayStateDirectory } from "../../../core/src/infra/user-data-paths.js";

import {
  AstarrayApplicationFacade,
  prepareRunPerfCollection,
} from "../../../core/src/public-sdk.js";
import { runConfigSchema } from "../../../core/src/core/schemas.js";
import {
  writeDiagnosticText,
  writeStructuredDiagnosticLine,
  writeRevealedSecretText,
  EXIT_CODES,
  failWith,
  logToStderr,
  printJson,
} from "./json-output.js";
import {
  InteractivePermissionAskDecisionPort,
  buildPermissionAskFromEscalation,
  runPermissionAskAdjudication,
  type PermissionAskDecisionPort,
  type PreviousApprovalRecord,
} from "./permission-ask-adjudication.js";
import { waitForPermissionAsk } from "./permission-ask-wait.js";
import {
  renderSensitivePlaceholderBadges,
  resolveSensitiveRevealTarget,
} from "../../../core/src/tools/sensitive-placeholder-masking.js";
import { revealRequestedSecretPlaceholder } from "./sensitive-secret-reveal.js";
import {
  resolveExecutionEventOutputTarget,
  subscribeExecutionStatusJsonLines,
} from "./execution-status-jsonl.js";
import { PermissionAskDecisionEntryService } from "../../../core/src/orchestration/permission-ask-decision-entry.js";
import { PermissionAskRequestStore } from "../../../core/src/orchestration/permission-ask-request-store.js";

/**
 * GUI-02-01 片③：CLI 作为本地控制面的**会话内 CSRF 事实**。
 *
 * CLI 不是浏览器、无跨站请求面，故裁决入口的 CSRF 校验在这里由固定值满足；
 * 该值**不是秘密、不可复用为执行令牌**，仅用于满足同一服务的统一入口形态
 * （浏览器侧的真实 CSRF 由 GUI 生成并随页面下发）。
 */
const CLI_LOCAL_CSRF_TOKEN = "cli-local-control-plane";
import {
  RuntimeSelectionError,
  buildRuntimeSelection,
  type RuntimeSelection,
} from "./runtime-selection.js";

/** 单次 run 内允许的裁决轮数上限（防止无限权限循环；达到即收敛为 blocked）。 */
const MAXIMUM_ADJUDICATION_ROUNDS = 3;

/**
 * 等待本轮的 permission-ask 升级文本到达（unblock 后重新执行的询问是**新的**一条，
 * 不能拿上一轮的旧文本重复裁决）。
 */
const PERMISSION_ASK_WAIT_MILLISECONDS = 30_000;
/**
 * `allow-once` 之后等待"重跑是否产生新询问/终态"的窗口（毫秒，2026-10-02 修复）：
 * 授权后 worker 会重新执行，期间任务短暂处于 running；必须给它这个窗口，
 * 否则 CLI 会在工具真正执行之前收口（正向闭环失败）。
 */
const AUTHORIZATION_RETRY_WINDOW_MILLISECONDS = 15_000;
export interface RunCommandOptions {
  prompt: string;
  mode: string | undefined;
  runtime: string | undefined;
  isJsonOutput: boolean;
  stateDirectory: string;
  /**
   * 是否采集本进程性能样本（R73，用户决策：**只接 run**、默认 off）。
   *
   * 未开启 ⇒ 不创建采集器（不建目录、不排定时器）。
   */
  isPerfCollectionEnabled?: boolean;
  /**
   * EXEC-01-04：执行状态事件（JSONL）去向。
   * `undefined` ⇒ **stderr（默认）**，不改变 stdout 的既有契约；
   * `true` ⇒ stdout（显式选择单流）；`false` ⇒ 完全关闭。
   */
  isExecutionEventEmissionEnabled?: boolean;
  /** 对话模式：无工具/产物时不要求完成控制事件（缺省 false，保持严格）。 */
  isConversationMode?: boolean;
  /** T07D-R2-03：等待上限秒数；缺省不设固定上限（等待任务终态）。 */
  timeoutSeconds?: number;
  /** openai-compatible 运行时的本地/远端协议端点（必填；不静默回退 mock）。 */
  providerEndpoint?: string;
  /** Provider 模型标识（必填）。 */
  providerModelIdentifier?: string;
  /** 存放 API key 的环境变量名；缺省读取 ASTARRAY_PROVIDER_API_KEY（不落盘/不回显）。 */
  providerApiKeyEnvironmentVariable?: string;
  /** 受保护凭据引用（优先于环境变量；不存在即 fail-closed）。 */
  providerCredentialReference?: string;
  /**
   * Provider 协议（2026-10-02 多协议装配）：缺省 `openai-compatible`（**不改变现有行为**）；
   * `anthropic-messages` 走 Anthropic Messages 运行时；未知协议 fail-closed。
   */
  providerProtocol?: string;
  /** Provider 单次请求超时（毫秒）；缺省由注册表默认（30_000）决定。 */
  providerRequestTimeoutMilliseconds?: number;
  /** permission-ask 交互裁决端口（默认：TTY 逐次询问；非 TTY fail-closed）。 */
  permissionDecisionPort?: PermissionAskDecisionPort;
  /**
   * R81（2026-10-31）：**本次 mission 归属的目标**（创建时绑定）。
   *
   * 给出时本次运行会先以"用户显式请求"激活目标模式；是否阻断由
   * `--goal-enforce` 决定（缺省只观察）。
   */
  goalIdentifier?: string;
  /** R81：强制模式（门禁不通过 ⇒ 阻断派发/停止调度；缺省只观察）。 */
  isGoalEnforcementEnabled?: boolean;
  /** R81：完成耦合（目标证据不齐 ⇒ 不判 done）。 */
  isGoalCompletionRequired?: boolean;
  /** R81：任务级工具调用预算（与目标上限取更严）。 */
  missionToolCallBudget?: number | null;
  /** R100：模型任务分解（缺省关；开启后规划器可产出多节点）。 */
  isModelTaskPlanningEnabled?: boolean;
  /**
   * E2（2026-11-25）：显式启用**弱隔离**（受限令牌 + Low IL）。
   *
   * 语义：写受限、**读不设防**；仅在强档不可用时使用，且必须由用户显式传参。
   */
  isSandboxWeakIsolationEnabled?: boolean;
  /**
   * SENSITIVE-VIEW-01（2026-12-30）：用户**显式**要求揭示的占位符
   * （原样 `[[SECRET:规则:序号]]` 或徽标 `⟨规则:序号⟩`；一次只允许一个）。
   *
   * 揭示必须在**本进程内**执行（保险库在进程内、随 shutdown 消失），
   * 因此只能在 run 收口前做；未给 ⇒ 不揭示任何原文。
   */
  revealSecretPlaceholder?: string;
}

export async function executeRunCommand(options: RunCommandOptions): Promise<number> {
  const parsedConfig = runConfigSchema.safeParse({
    mode: options.mode,
    runtime: options.runtime,
  });
  if (!parsedConfig.success) {
    failWith(
      new Error("配置非法: " + parsedConfig.error.message),
      EXIT_CODES.USAGE_ERROR,
    );
  }
  const runConfig = parsedConfig.data;
  if (!options.isJsonOutput) {
    failWith(
      new Error("headless run 必须使用 --json（或 TTY 下使用 TUI）"),
      EXIT_CODES.USAGE_ERROR,
    );
  }

  /**
   * SENSITIVE-VIEW-01：`--reveal-secret` 的目标必须是**一个**占位符（原样或徽标），
   * 否则 fail-closed（不猜、不接受片段、不提供"全部展开"）。
   */
  const revealTargetResolution =
    options.revealSecretPlaceholder === undefined
      ? null
      : resolveSensitiveRevealTarget(options.revealSecretPlaceholder);
  if (revealTargetResolution !== null && revealTargetResolution.kind === "invalid") {
    failWith(
      new Error("--reveal-secret " + revealTargetResolution.reason),
      EXIT_CODES.USAGE_ERROR,
    );
  }
  const revealTargetPlaceholder =
    revealTargetResolution !== null && revealTargetResolution.kind === "ok"
      ? revealTargetResolution.placeholder
      : null;

  if (options.isSandboxWeakIsolationEnabled === true) {
    logToStderr(
      "弱隔离已启用：写入受限，但读取不设防（非 AppContainer）；仅在你明确接受时使用。",
    );
  }
  let runtimeSelection: RuntimeSelection;
  try {
    runtimeSelection = await buildRuntimeSelection({
      runtime: runConfig.runtime,
      providerEndpoint: options.providerEndpoint,
      providerModelIdentifier: options.providerModelIdentifier,
      providerApiKeyEnvironmentVariable: options.providerApiKeyEnvironmentVariable,
      providerCredentialReference: options.providerCredentialReference,
      ...(options.providerProtocol === undefined
        ? {}
        : { providerProtocol: options.providerProtocol }),
      providerRequestTimeoutMilliseconds: options.providerRequestTimeoutMilliseconds,
      stateDirectory: options.stateDirectory,
    });
  } catch (error) {
    if (error instanceof RuntimeSelectionError) {
      failWith(new Error(error.message), EXIT_CODES.USAGE_ERROR);
    }
    throw error;
  }
  /**
   * SENSITIVE-VIEW-01（2026-12-30）：流式正文的**留档 / 显示**分离（见 `createRunStreamSink`）。
   * Ponder 模式下 handleUserMessage 返回的是内部哨兵值（不含正文），正文经 streamOutput 送达；
   * 这里同时留档，供 JSON 输出返回真实回答。
   */
  const streamSink = createRunStreamSink({ writeDisplayText: (text) => logToStderr(text) });
  /**
 * GUI-02-01 片③：最近一次**已登记**权限询问的锚点（由 `onPermissionAskWithIdentity` 写入）。
 * 裁决时用它经**同一服务**（`PermissionAskDecisionEntryService`）完成状态迁移 ——
 * 该服务亦为 GUI 所用，以此兑现"GUI 使用同一服务、不复制授权规则"。
 */
interface RegisteredPermissionAskAnchor {
  ownerAgentInstanceId: string;
  askIdentifier: string;
  requestRevision: number;
  operationFingerprint: string;
}
let registeredPermissionAsk: RegisteredPermissionAskAnchor | null = null;
/**
 * GUI-02-01 片③（时序修复，2026-10-11）：登记是**异步**的，而裁决发生在同一轮循环内
 * ⇒ 二者存在竞态（实测：走到裁决块时实体常**尚未登记**，状态迁移遂不执行）。
 * 保留最后一次登记的 promise，供裁决前**显式等待**，消除该竞态。
 */
let pendingRegistration: Promise<void> | null = null;
/**
 * OBS 会话采集（R73，用户决策：**只接 run**、`--perf-collect`、**默认 off**）。
 *
 * 未开启 ⇒ `prepareRunPerfCollection` 返回 `null`（**不建目录、不排定时器**，零开销）；
 * 开启 ⇒ application 创建成功后 `start()`，并在 `finally` 里 `stop()`（内部会按保留策略整理）。
 */
const runPerfCollector = prepareRunPerfCollection({
  stateDirectory: options.stateDirectory,
  isPerfCollectionEnabled: options.isPerfCollectionEnabled === true,
  agentInstanceIdentifier: null,
  readProcessMetrics: () => {
    const residentMemoryBytes = process.memoryUsage().rss;
    return Number.isFinite(residentMemoryBytes) && residentMemoryBytes >= 0
      ? { residentMemoryBytes }
      : {};
  },
});
const application = await AstarrayApplicationFacade.create({
    stateDirectory: options.stateDirectory,
    // GUI-02-01 片②：显式传入工作区根，使"项目标识"由**真实根目录名**推导，
    // 而不是在 CLI 里硬编码；运行时亦以此作为产物对账根（避免写入宿主仓库）。
    workspaceRootPath: process.cwd(),
    ...(options.isSandboxWeakIsolationEnabled === true
      ? {
          isSandboxBackendAutoDetected: true,
          isSandboxWeakIsolationEnabled: true,
          isSandboxWeakIsolationForced: true,
          sandboxApplicationRootPath: process.cwd(),
        }
      : {}),
    mode: runConfig.mode,
    ...runtimeSelection,
    concurrency: runConfig.concurrency,
    failureThreshold: runConfig.toolFailureThreshold,
    maximumLoopIterations: 8,
    ...(options.isModelTaskPlanningEnabled === true
      ? { isModelTaskPlanningEnabled: true }
      : {}),
    ...(options.isGoalEnforcementEnabled === undefined
      ? {}
      : { isGoalModeEnforcementEnabled: options.isGoalEnforcementEnabled }),
    ...(options.isGoalCompletionRequired === undefined
      ? {}
      : { isGoalCompletionRequired: options.isGoalCompletionRequired }),
    ...(options.missionToolCallBudget === undefined
      ? {}
      : { missionToolCallBudget: options.missionToolCallBudget }),
    statusPollIntervalMilliseconds: 25,
    // T04：产品入口使用独立反馈进程（AGENTS.md：反馈工具不得退化为进程内定时器/协程）。
    // mock 离线路径保持进程内，避免测试期无谓 fork 抖动。
    useFeedbackProcess: runConfig.runtime !== "mock",
    ...(options.isConversationMode === true ? { isConversationMode: true } : {}),
    streamOutput: (_missionIdentifier, text) => {
      streamSink.append(text);
    },
    /**
     * GUI-02-01 片①②（2026-10-11）：权限询问**携带绝对身份**到达时，经**门面**登记
     * 请求实体并广播事件。
     *
     * 走门面而非直接 import store（片② 修正片① 的设计）：事件必须经门面订阅口广播
     * 给 GUI/多页面，且调用方不应承担核心存储细节。
     *
     * **只登记与广播，不改裁决**：既有 `runPermissionAskAdjudication` 路径与行为不变。
     * **失败处置**：登记失败**不得**影响既有裁决流程（不静默放行、也不阻断），
     * 只把失败如实写入 stderr 供排查。
     */
    onPermissionAskWithIdentity: (input) => {
      // 供裁决前等待（时序修复）：见 pendingRegistration 声明处说明。
      pendingRegistration = (async () => {
        try {
          const parsed = buildPermissionAskFromEscalation(input.message);
          if (parsed === null) {
            logToStderr(
              "[权限请求登记] 升级文本无法结构化解析，未登记请求实体（裁决路径不受影响）。",
            );
            return;
          }
          const record = await application.registerPermissionAskRequest({
            ownerAgentInstanceId: input.ownerAgentInstanceId,
            taskIdentifier: parsed.taskIdentifier,
            toolName: parsed.toolName,
            argumentsJson: parsed.argumentsJson,
            explanation: parsed.explanation,
            projectIdentifier: path.basename(process.cwd()) || "astarray",
            sessionIdentifier: "cli-run",
          });
          /**
           * GUI-02-01 片③：记住**已登记实体**的锚点，供裁决时经**同一服务**做状态迁移
           * （`PermissionAskDecisionEntryService`，GUI 亦用它）。
           */
          registeredPermissionAsk = {
            ownerAgentInstanceId: input.ownerAgentInstanceId,
            askIdentifier: record.askIdentifier,
            requestRevision: record.requestRevision,
            operationFingerprint: record.operationFingerprint,
          };
        } catch (error) {
          logToStderr(
            "[权限请求登记] 登记失败（裁决路径不受影响）: " +
              (error instanceof Error ? error.message : String(error)),
          );
        }
      })();
    },
  });
  /**
   * 采集 start（R73）：application 已创建成功、任务尚未提交 ⇒ 采样覆盖整个会话。
   * 返回 `not-started` 也不影响任务（例如采集被关闭）。
   */
  if (runPerfCollector !== null) {
    runPerfCollector.start();
  }
  const executionEventOutputTarget = resolveExecutionEventOutputTarget(
    options.isExecutionEventEmissionEnabled,
  );
  const executionStatusSubscription =
    executionEventOutputTarget === "off"
      ? null
      : subscribeExecutionStatusJsonLines({
          eventSource: application,
          writeLine: (lineText) => {
            if (executionEventOutputTarget === "stdout") {
              process.stdout.write(`${lineText}` + "\n");
              return;
            }
            /** SEC-02 通道 14：stderr 只能经漏斗写出（事件行同样不例外）。 */
            writeStructuredDiagnosticLine(lineText);
          },
        });
try {
    application.createSession({ sessionId: "cli-run", mode: runConfig.mode });
    if (runConfig.mode === "ponder") {
      // Ponder 为本地只读问答（ADR-0014）：不产生 mission，直接返回回答；
      // 不虚报"已受理"，也不再进入任务轮询（此前会抛未处理的 mission-not-found）。
      await application.handleUserMessage(options.prompt);
      printJson({
        mode: "ponder",
        status: "done",
        answer: streamSink.answerChunks.join(""),
        prompt: options.prompt,
      });
      return EXIT_CODES.SUCCESS;
    }
    /**
     * R81：**先激活、再带目标提交**。
     *
     * 激活条件全部来自命令行显式动作（用户执行本命令 + 显式 `--goal`）；
     * 未给 `--goal` ⇒ 不激活、行为不变。
     */
    if (options.goalIdentifier !== undefined) {
      const activation = application.goal.activateGoalMode({
        isExplicitUserRequest: true,
        isAuthenticatedUser: true,
        isExplicitlyEnabled: true,
        requestedBy: "user",
      });
      if (!activation.isActive) {
        if (revealTargetPlaceholder !== null) {
          /** `failWith` 直接退出进程（不跑 finally）⇒ 必须在这里如实说明揭示没有执行。 */
          logToStderr("--reveal-secret 未执行：本次运行在揭示前已中止。");
        }
        failWith(new Error(`目标模式未激活: ${activation.reason}`), EXIT_CODES.USAGE_ERROR);
      }
    }
    let accepted: Awaited<ReturnType<typeof application.submitTask>>;
    try {
      accepted = await application.mission.submitTask({
        sessionId: "cli-run",
        taskIdentifier: "cli-task",
        prompt: options.prompt,
        ...(options.goalIdentifier === undefined
          ? {}
          : { goalIdentifier: options.goalIdentifier }),
      });
    } catch (error) {
      /**
       * R88（2026-11-01）：**提交失败要干净收口**（不打印 Node 栈）。
       *
       * 典型场景：目标门禁在启动前阻断派发（mission 已记录 blocked）。
       */
      logToStderr(
        `astarray: ${error instanceof Error ? error.message : String(error)}`,
      );
      return EXIT_CODES.USAGE_ERROR;
    }
    const timeoutMilliseconds =
      options.timeoutSeconds === undefined ? null : options.timeoutSeconds * 1_000;
    const decisionPort =
      options.permissionDecisionPort ?? new InteractivePermissionAskDecisionPort();
    let hasObservedTerminalTaskFailure = false;
    const refreshTerminalTaskFailure = async (): Promise<void> => {
      const currentTask = await application.mission.queryTask({
        sessionId: "cli-run",
        taskIdentifier: "cli-task",
      });
      if (currentTask.status === "failed") {
        hasObservedTerminalTaskFailure = true;
      }
    };
    let finalStatus = await waitForTaskTerminal(application, "cli-run", "cli-task", {
      timeoutMilliseconds,
      hasPendingPermissionAsk: () =>
        streamSink.escalationMessages.some(
          (message) => buildPermissionAskFromEscalation(message) !== null,
        ),
    });
    await refreshTerminalTaskFailure();
    /**
     * R87（2026-11-01）：**关闭前等待 mission 终态落库**。
     *
     * CLI 一旦看到任务失败就会走 shutdown；若此时编排器还没写终态，
     * `cancel()` 会先把 mission 写成 `cancelled`，把治理停止的 `blocked` 覆盖掉。
     * 这里最多等 3 秒，让终态先落库（不改变"失败即返回"的语义）。
     */
    if (
      accepted.missionIdentifier !== null &&
      finalStatus !== "done"
    ) {
      const terminalStatuses = new Set(["done", "cancelled", "blocked", "failed"]);
      const missionTerminalDeadline = Date.now() + 3_000;
      while (Date.now() < missionTerminalDeadline) {
        const rawStatus = await application
          .queryMissionRawStatus(accepted.missionIdentifier)
          .catch(() => "running");
        if (terminalStatuses.has(rawStatus)) {
          finalStatus = rawStatus === "failed" ? "blocked" : rawStatus;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    let permissionAskOutcome: string | null = null;

    /**
     * 方案 B（2026-10-02）：记录本授权周期内上一次已批准的操作，
     * 使模型重发时只发生格式抖动（结尾换行/键序）的情形**不再重复询问用户**。
     * `hasSucceededWithSameTarget` 目前保守取 false：成功后任务通常已终态、不会再产生询问；
     * 若成功后仍被问，门禁的跨周期重放保护仍会拒绝（fail-closed）。
     */
    let previousApproval: PreviousApprovalRecord | null = null;
    // ADR-0011：permission-ask → 认证用户 allow-once → 授权 + unblock → 任务继续。
    // 非交互环境 fail-closed（不授权），由用户显式重提；轮数有界，绝不自动放行。
    for (
      let adjudicationRound = 0;
      finalStatus === "blocked" && adjudicationRound < MAXIMUM_ADJUDICATION_ROUNDS;
      adjudicationRound += 1
    ) {
      const permissionAsk = await waitForPermissionAsk(
        streamSink.escalationMessages,
        PERMISSION_ASK_WAIT_MILLISECONDS,
        () => application.mission.queryTask({ sessionId: "cli-run", taskIdentifier: "cli-task" }),
        0,
        () => hasObservedTerminalTaskFailure,
        // 第 2 轮起（已授权、任务正在重跑）：给推进窗口，等新询问或终态，
        // 不得一见 running 就收口（否则授权后的重跑从未被等待）。
        adjudicationRound === 0 ? 0 : AUTHORIZATION_RETRY_WINDOW_MILLISECONDS,
      );
      /**
       * R90（2026-11-01）：**没有待裁决询问就直接收口**，不要空跑裁决。
       *
       * 旧实现只在"任务 failed"时 break；治理停止（blocked、没有权限询问）会继续调用
       * 裁决层并得到 `requires-human-resubmission`，从而在输出里伪造一个不存在的权限询问。
       */
      if (permissionAsk === null) {
        const currentTask = await application.mission.queryTask({
          sessionId: "cli-run",
          taskIdentifier: "cli-task",
        });
        if (currentTask.status === "failed") {
          finalStatus = "blocked";
        }
        break;
      }
      const decision = await runPermissionAskAdjudication({
        ask: permissionAsk,
        missionIdentifier: accepted.missionIdentifier,
        isInteractive: decisionPort.isInteractive(),
        readDecision: (ask) => decisionPort.readDecision(ask),
        application,
        previousApproval,
        /**
         * **2026-10-12 修复**：把"是否存在**解析不出**的升级文本"如实告知裁决层 ——
         * 否则 `ask === null` 时（本周期已无新询问，属正常终点）会打印
         * "未能确认被请求的工具与参数…"的误导性告警（实测：用户刚拒绝后即出现）。
         * 这里 `escalationMessages` 中**已无**可解析询问 ⇒ 未解析项为 0 ⇒ 不告警。
         */
        hasUnparsedEscalation: streamSink.escalationMessages.some(
          (message) => buildPermissionAskFromEscalation(message) === null,
        ),
      });
      permissionAskOutcome = decision;
      /**
       * GUI-02-01 片③：把用户裁决**经同一服务**落到请求实体上（状态迁移 + revision 递增）。
       *
       * 复用 `PermissionAskDecisionEntryService`（GUI 亦用它）⇒ 授权规则与状态机**只有一份**。
       * **不改变既有行为**：本块只在"已登记实体存在"时补一次实体状态迁移；
       * 授权判定、unblock 与续跑语义仍由既有 `runPermissionAskAdjudication` 负责。
       * **失败不阻断**：实体迁移失败只如实记 stderr（授权结论已由既有判定给出）。
       */
      /**
       * **时序修复**：先等待"登记"完成，再读锚点 —— 否则裁决块常看到 `null`
       * （登记是异步的），状态迁移便不会执行。
       */
      if (pendingRegistration !== null) {
        await pendingRegistration;
        pendingRegistration = null;
      }
      const anchor = registeredPermissionAsk as RegisteredPermissionAskAnchor | null;
      if (anchor !== null) {
        try {
          const decisionService = new PermissionAskDecisionEntryService({
            requestStore: new PermissionAskRequestStore({
              baseDirectory: options.stateDirectory,
            }),
            authorityPort: {
              // CLI 即本地控制面：主体为已认证用户，作用域限当前会话/项目。
              isProjectVisibleTo: async () => true,
              isSessionVisibleTo: async () => true,
              hasAdjudicationAuthority: async () => true,
            },
            projectRootPath: process.cwd(),
          });
          await decisionService.decidePermissionAsk({
            askIdentifier: anchor.askIdentifier,
            decision: decision === "allowed-once" ? "allowed-once" : "denied",
            expectedRequestRevision: anchor.requestRevision,
            expectedOperationFingerprint: anchor.operationFingerprint,
            csrfToken: CLI_LOCAL_CSRF_TOKEN,
            expectedCsrfToken: CLI_LOCAL_CSRF_TOKEN,
            authenticatedAgentInstanceId: anchor.ownerAgentInstanceId,
            projectIdentifier: path.basename(process.cwd()) || "astarray",
            sessionIdentifier: "cli-run",
          });
        } catch (error) {
          logToStderr(
            "[权限请求裁决] 实体状态迁移失败（不影响既有裁决结论）: " +
              (error instanceof Error ? error.message : String(error)),
          );
        }
      }
      if (decision !== "allowed-once") {
        break;
      }
      if (permissionAsk !== null) {
        previousApproval = {
          toolName: permissionAsk.toolName,
          argumentsJson: permissionAsk.argumentsJson,
          hasSucceededWithSameTarget: false,
        };
      }
      streamSink.clearEscalationMessages();
      finalStatus = await waitForTaskTerminal(application, "cli-run", "cli-task", {
        timeoutMilliseconds,
        hasPendingPermissionAsk: () =>
          streamSink.escalationMessages.some(
            (message) => buildPermissionAskFromEscalation(message) !== null,
          ),
      });
      await refreshTerminalTaskFailure();
    }
    printJson({
      missionId: accepted.missionIdentifier,
      mode: runConfig.mode,
      status: finalStatus,
      ...(permissionAskOutcome === null ? {} : { permissionAsk: permissionAskOutcome }),
      prompt: options.prompt,
    });
    return finalStatus === "done" ? EXIT_CODES.SUCCESS : EXIT_CODES.FAILURE;
  } finally {
    streamSink.flush();
    /**
     * SENSITIVE-VIEW-01：显式揭示必须在**关应用之前**执行（保险库在进程内、随 shutdown 消失）。
     * 失败如实写原因；原文只写 stderr 且**不经脱敏漏斗**（否则揭示等于没揭示）。
     */
    if (revealTargetPlaceholder !== null) {
      revealRequestedSecretPlaceholder({
        application,
        placeholder: revealTargetPlaceholder,
        writeNotice: (line) => logToStderr(line),
        writeSecretText: (text) => writeRevealedSecretText(text),
      });
    }
    /**
     * OBS 收口（R73）：**先停采集**（stop 内部按保留策略整理一次），再关应用。
     * 采集收口失败只降级（写 stderr），**不影响任务结果**。
     */
    executionStatusSubscription?.unsubscribe();
    if (runPerfCollector !== null) {
      try {
        await runPerfCollector.stop();
      } catch (error) {
        writeDiagnosticText(
          `astarray: 采集收口失败（已忽略）：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    // 收口必须有界（2026-10-02）：结果已打印，不能让残留句柄（如反馈子进程）
    // 把进程无限期拖住。超时即放弃等待，调用方随后显式退出。
    await Promise.race([
      application.shutdown(),
      new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
    ]);
  }
}

export interface WaitForTaskTerminalOptions {
  /** 总体等待上限（毫秒）；null/undefined = 不设固定上限，直到任务终态。 */
  timeoutMilliseconds?: number | null;
  pollIntervalMilliseconds?: number;
  /**
   * 是否存在**待裁决的权限询问**（2026-10-02）：
   * 任务被判 failed 时 `queryTask` 也返回 blocked，若此时并无待裁决询问，
   * 则不得继续等待（此前会导致 CLI 无谓挂起直到整体超时）。
   */
  hasPendingPermissionAsk?: () => boolean;
}

/**
 * 等待任务终态（T07D-R2-03）：不再使用固定一分钟上限误收口长任务；
 * 仅在调用方显式给出 timeoutMilliseconds 时才提前返回 running。
 */
export async function waitForTaskTerminal(
  application: AstarrayApplicationFacade,
  sessionId: string,
  taskIdentifier: string,
  options: WaitForTaskTerminalOptions = {},
): Promise<string> {
  const deadlineMilliseconds =
    options.timeoutMilliseconds === undefined || options.timeoutMilliseconds === null
      ? null
      : Date.now() + options.timeoutMilliseconds;
  const pollIntervalMilliseconds = options.pollIntervalMilliseconds ?? 50;
  // 进入等待前先看一次：任务可能已 blocked（例如已因门禁判失败）或已有待裁决询问。
  if (options.hasPendingPermissionAsk?.() === true) {
    return "blocked";
  }
  while (deadlineMilliseconds === null || Date.now() < deadlineMilliseconds) {
    // 任务状态优先：一旦进入终态或 blocked，立即返回，不再空等整体上限。
    const result = await application.mission.queryTask({ sessionId, taskIdentifier });
    if (result.status === "done" || result.status === "cancelled") {
      return result.status;
    }
    if (result.status === "blocked" || result.status === "failed") {
      return "blocked";
    }
    // 出现**待裁决询问**时立即返回，让调用方进入裁决（不必等任务变 blocked）。
    if (options.hasPendingPermissionAsk?.() === true) {
      return "blocked";
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMilliseconds));
  }
  return "running";
}

export function defaultStateDirectory(): string {
  return astarrayStateDirectory();
}

/**
 * SENSITIVE-VIEW-01（2026-12-30）：流式正文的**留档 / 显示**分离。
 *
 * - 留档（`answerChunks` / `escalationMessages`）必须是**原样文本**：权限询问解析与 JSON 输出
 *   都依赖原样占位符（`--reveal-secret` 也要靠原样占位符定位）；
 * - 显示（写 stderr）渲染成徽标 `⟨规则:序号⟩`，否则用户只看到一串裸 `[[SECRET:…]]`，
 *   既看不出"为什么打码"，也不知道这是可以显式揭示的占位符。
 */
export interface RunStreamSink {
  readonly answerChunks: string[];
  readonly escalationMessages: string[];
  append(text: string): void;
  /** 流结束（或外部即将输出非流式文本）时冲刷尾部暂存的未完成片段；幂等。 */
  flush(): void;
  clearEscalationMessages(): void;
}

/** 末尾疑似未闭合占位符前缀的最大暂存长度（超出视为普通文本立即显示，避免长尾滞留）。 */
const MAX_BADGE_TAIL_BUFFER_LENGTH = 256;
/** 只匹配 `[[` 到完整 `[[SECRET:<规则/序号字符>`（可带单个尾部 `]`）的前缀，正常 `[[1]]` 不误暂存。 */
const INCOMPLETE_PLACEHOLDER_TAIL_PATTERN =
  /^\[\[(?:S(?:E(?:C(?:R(?:E(?:T(?::[A-Za-z0-9_.:-]*)?)?)?)?)?)?)?\]?$/u;

export function createRunStreamSink(input: {
  readonly writeDisplayText: (text: string) => void;
}): RunStreamSink {
  const answerChunks: string[] = [];
  const escalationMessages: string[] = [];
  let pendingDisplayTail = "";

  const renderDisplaySlice = (slice: string): void => {
    const rendered = renderSensitivePlaceholderBadges(slice);
    if (rendered !== "") input.writeDisplayText(rendered);
  };

  return {
    answerChunks,
    escalationMessages,
    append(text: string): void {
      answerChunks.push(text);
      // ADR-0011：权限询问随升级文本到达，需结构化留档供用户裁决（按**原样**文本解析）。
      if (buildPermissionAskFromEscalation(text) !== null) {
        escalationMessages.push(text);
      }
      const combined = pendingDisplayTail + text;
      pendingDisplayTail = "";
      if (combined === "") return;
      const lastOpen = combined.lastIndexOf("[[");
      const lastClose = combined.lastIndexOf("]]");
      if (lastOpen > lastClose) {
        const tail = combined.slice(lastOpen);
        if (
          tail.length <= MAX_BADGE_TAIL_BUFFER_LENGTH &&
          INCOMPLETE_PLACEHOLDER_TAIL_PATTERN.test(tail)
        ) {
          pendingDisplayTail = tail;
          renderDisplaySlice(combined.slice(0, lastOpen));
          return;
        }
      }
      renderDisplaySlice(combined);
    },
    flush(): void {
      if (pendingDisplayTail === "") return;
      const tail = pendingDisplayTail;
      pendingDisplayTail = "";
      renderDisplaySlice(tail);
    },
    clearEscalationMessages(): void {
      escalationMessages.length = 0;
    },
  };
}



