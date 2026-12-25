/**
 * ADR-0209（2026-12-11）：中心任务循环契约（C1）。
 *
 * 纯 schema + 纯函数：不读写任务序列、不执行命令、不调用模型。
 * 目标：先冻结三态闭合、发布者答复绑定、只读邻居与重试分类的边界。
 */
import { z } from "zod";

export const centralTaskStatusSchema = z.enum([
  "pending",
  "active",
  "retry-wait",
  "deferred",
  "completed",
  "adjusted",
  "failed",
  "cancelled",
  "archived",
]);

export type CentralTaskStatus = z.infer<typeof centralTaskStatusSchema>;

export const closureModeSchema = z.enum(["complete", "defer", "adjust"]);
export type ClosureMode = z.infer<typeof closureModeSchema>;

export const deferredPositionSchema = z.enum(["next", "keep"]);
export type DeferredPosition = z.infer<typeof deferredPositionSchema>;

export const retryClassSchema = z.enum([
  "transport-unavailable",
  "configuration-missing",
  "provider-quota",
  "provider-rate-limit",
  "provider-transient",
  "provider-fatal",
  "permission",
  "non-idempotent-unknown",
]);
export type RetryClass = z.infer<typeof retryClassSchema>;

export const publisherReplySchema = z.object({
  replyIdentifier: z.string().min(1),
  taskId: z.string().min(1),
  publisherRecipientId: z.string().min(1),
  summary: z.string().min(1),
  status: z.enum(["completed", "deferred", "adjusted", "progress"]),
  reason: z.string().min(1).optional(),
  /**
   * 二级详略 P3（R6 回传收敛，2026-12-20）：答复可携带产出文件的结构化
   * 引用（项目相对路径 + 缩略档 contentHash）。上级据此不读原文即可对账
   * 产物结构；引用由装配层用 FileViewService 现场对账生成，不由模型自述。
   */
  producedFileReferences: z
    .array(z.object({ path: z.string().min(1), contentHash: z.string().min(1) }))
    .optional(),
  createdAtIso: z.string().min(1),
  outboxState: z.enum(["pending", "sent", "failed", "unknown"]).default("pending"),
  consumedByClosureIdentifier: z.string().min(1).nullable().optional(),
  idempotencyKey: z.string().min(1),
});

export type PublisherReply = z.infer<typeof publisherReplySchema>;

export const adjustedTaskSchema = z.object({
  title: z.string().min(1),
  content: z.string().min(1),
  acceptanceCriteria: z.array(z.string().min(1)).optional(),
  reason: z.string().min(1),
  /**
   * 二级详略 P2（R4 扩界链路，2026-12-20）：调整后的任务可携带
   * 扩界后的分配文件清单（项目相对路径）。随替代任务节点落盘并留
   * revision 痕迹；缺省 ⇒ 未声明（读取边界不因此收紧）。
   */
  assignedFileList: z.array(z.string().min(1)).optional(),
  /** 修订后的显式读清单（不填则继承原任务 readableFileList，再回退 assignedFileList）。 */
  readableFileList: z.array(z.string().min(1)).optional(),
  /** 修订后的允许写入目录（V18 P0：不填则继承原任务 executionPath；也可经 assignedFileList 补写清单）。 */
  executionPath: z.string().min(1).optional(),
});

export type AdjustedTask = z.infer<typeof adjustedTaskSchema>;

export const closeCentralTaskInputSchema = z
  .object({
    taskSequenceId: z.string().min(1),
    ownerAgentInstanceId: z.string().min(1),
    centerTaskId: z.string().min(1),
    expectedRevision: z.number().int().min(0),
    closureMode: closureModeSchema,
    closureIdentifier: z.string().min(1).optional(),
    summary: z.string().min(1),
    publisherReplyIdentifier: z.string().min(1),
    deferredPosition: deferredPositionSchema.optional(),
    blockReason: z.string().min(1).optional(),
    adjustedTask: adjustedTaskSchema.optional(),
  })
  .superRefine((value, context) => {
    if (value.closureMode === "defer") {
      if (value.deferredPosition === undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["deferredPosition"],
          message: "defer 必须指定 deferredPosition=next|keep",
        });
      }
      if (value.blockReason === undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["blockReason"],
          message: "defer 必须说明条件缺口",
        });
      }
    }
    if (value.closureMode === "adjust" && value.adjustedTask === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["adjustedTask"],
        message: "adjust 必须提供调整后的任务内容",
      });
    }
    if (value.closureMode !== "adjust" && value.adjustedTask !== undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["adjustedTask"],
        message: "只有 adjust 模式可以携带 adjustedTask",
      });
    }
  });

export type CloseCentralTaskInput = z.infer<typeof closeCentralTaskInputSchema>;

export const centralTaskClosureRecordSchema = z
  .object({
    closureIdentifier: z.string().min(1),
    taskId: z.string().min(1),
    sequenceRevision: z.number().int().min(0),
    closureMode: closureModeSchema,
    summary: z.string().min(1),
    publisherReplyIdentifier: z.string().min(1),
    closedAtIso: z.string().min(1),
    archivedAtIso: z.string().min(1).nullable(),
    supersededByTaskId: z.string().min(1).nullable(),
    adjustedTaskId: z.string().min(1).nullable(),
    auditRevision: z.number().int().min(0),
    /**
     * defer 闭合的条件缺口与位置语义（2026-12-12 起持久化）。
     * 此前只在输入侧校验、记录里丢弃；旧闭合记录没有这两字段 ⇒ 读取方按缺失处理。
     */
    blockReason: z.string().min(1).nullable().optional(),
    deferredPosition: deferredPositionSchema.nullable().optional(),
  })
  .superRefine((value, context) => {
    if (value.closureMode === "complete" && value.archivedAtIso === null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["archivedAtIso"],
        message: "complete 闭合必须归档",
      });
    }
    if (value.closureMode === "defer" && value.archivedAtIso !== null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["archivedAtIso"],
        message: "defer 不得归档，任务仍留在活动序列",
      });
    }
    if (value.closureMode === "adjust") {
      if (value.supersededByTaskId === null || value.adjustedTaskId === null) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["supersededByTaskId"],
          message: "adjust 必须记录替代任务与新任务标识",
        });
      }
    }
    if (value.closureMode !== "adjust" && value.supersededByTaskId !== null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["supersededByTaskId"],
        message: "非 adjust 闭合不得记录替代任务",
      });
    }
  });

export type CentralTaskClosureRecord = z.infer<
  typeof centralTaskClosureRecordSchema
>;

export const retryStateSchema = z.object({
  executionAttemptIdentifier: z.string().min(1),
  retryClass: retryClassSchema,
  attemptCount: z.number().int().min(1),
  firstFailedAtIso: z.string().min(1),
  nextAttemptAtIso: z.string().min(1).nullable(),
  lastErrorCode: z.string().min(1),
  isAutomatic: z.boolean(),
});

export type RetryState = z.infer<typeof retryStateSchema>;

export const centerTaskNeighborSchema = z.object({
  taskId: z.string().min(1),
  title: z.string().min(1),
  status: centralTaskStatusSchema,
  relation: z.enum(["predecessor", "successor", "reference"]),
  publisherId: z.string().min(1),
  summary: z.string().min(1).optional(),
});

export const centerTaskContextSchema = z
  .object({
    taskSequenceRevision: z.number().int().min(0),
    centerTask: z.object({
      taskId: z.string().min(1),
      title: z.string().min(1),
      status: z.literal("active"),
      /** 重新激活后带给模型：此前顺延次数与最近一次条件缺口（未曾顺延 ⇒ 缺省）。 */
      deferCount: z.number().int().min(0).optional(),
      lastDeferReason: z.string().min(1).nullable().optional(),
    }),
    neighborTasks: z.array(centerTaskNeighborSchema),
    allowedMutationTaskIds: z.array(z.string().min(1)),
    centerEntryCount: z.number().int().min(1),
    closureRequiredOnReentry: z.boolean(),
    closureInstruction: z.string().min(1).nullable().optional(),
  })
  .superRefine((value, context) => {
    if (
      value.allowedMutationTaskIds.length !== 1 ||
      value.allowedMutationTaskIds[0] !== value.centerTask.taskId
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["allowedMutationTaskIds"],
        message: "模型只能修改中心任务状态",
      });
    }
    if (
      value.neighborTasks.some(
        (neighbor) => neighbor.taskId === value.centerTask.taskId,
      )
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["neighborTasks"],
        message: "邻居列表不得包含中心任务自身",
      });
    }
    if (value.centerEntryCount >= 2 && value.closureRequiredOnReentry !== true) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["closureRequiredOnReentry"],
        message: "二次进入必须显式要求调用闭合工具",
      });
    }
  });

export type CenterTaskContext = z.infer<typeof centerTaskContextSchema>;

export interface RetryTiming {
  readonly nextAttemptAtIso: string | null;
  readonly requiresExternalEvent: boolean;
  readonly isAutomatic: boolean;
}

const QUOTA_DEFAULT_WAIT_MILLISECONDS = 5 * 60 * 60 * 1000;
const TRANSIENT_BASE_MILLISECONDS = 1_000;
const TRANSIENT_MAX_MILLISECONDS = 5 * 60 * 1000;
const RATE_LIMIT_BASE_MILLISECONDS = 30_000;
const RATE_LIMIT_MAX_MILLISECONDS = 30 * 60 * 1000;

function exponentialDelay(
  attemptCount: number,
  baseMilliseconds: number,
  maximumMilliseconds: number,
): number {
  const exponent = Math.max(0, Math.min(20, attemptCount - 1));
  return Math.min(maximumMilliseconds, baseMilliseconds * 2 ** exponent);
}

/** 根据重试类别计算下一次尝试时间；网络/配置类等待外部事件。 */
export function computeRetryTiming(input: {
  readonly retryClass: RetryClass;
  readonly attemptCount: number;
  readonly nowIso: string;
  readonly retryAfterIso?: string;
}): RetryTiming {
  const now = Date.parse(input.nowIso);
  if (Number.isNaN(now)) throw new Error("nowIso 非法");
  const explicitRetryAfter =
    input.retryAfterIso === undefined ? null : Date.parse(input.retryAfterIso);
  const hasExplicitRetryAfter =
    explicitRetryAfter !== null && !Number.isNaN(explicitRetryAfter);
  switch (input.retryClass) {
    case "transport-unavailable":
    case "configuration-missing":
      return { nextAttemptAtIso: null, requiresExternalEvent: true, isAutomatic: true };
    case "provider-quota":
      return {
        nextAttemptAtIso: new Date(
          hasExplicitRetryAfter
            ? explicitRetryAfter
            : now + QUOTA_DEFAULT_WAIT_MILLISECONDS,
        ).toISOString(),
        requiresExternalEvent: false,
        isAutomatic: true,
      };
    case "provider-rate-limit":
      return {
        nextAttemptAtIso: new Date(
          hasExplicitRetryAfter
            ? explicitRetryAfter
            : now +
                exponentialDelay(
                  input.attemptCount,
                  RATE_LIMIT_BASE_MILLISECONDS,
                  RATE_LIMIT_MAX_MILLISECONDS,
                ),
        ).toISOString(),
        requiresExternalEvent: false,
        isAutomatic: true,
      };
    case "provider-transient":
      return {
        nextAttemptAtIso: new Date(
          now +
            exponentialDelay(
              input.attemptCount,
              TRANSIENT_BASE_MILLISECONDS,
              TRANSIENT_MAX_MILLISECONDS,
            ),
        ).toISOString(),
        requiresExternalEvent: false,
        isAutomatic: true,
      };
    case "provider-fatal":
    case "permission":
    case "non-idempotent-unknown":
      return { nextAttemptAtIso: null, requiresExternalEvent: false, isAutomatic: false };
  }
}

/** 只在稳定错误码/HTTP 状态上分类；不读取 Provider 原始响应正文。 */
export function classifyRetryFailure(input: {
  readonly errorCode?: string;
  readonly httpStatus?: number;
}): RetryClass {
  const errorCode = (input.errorCode ?? "").toLowerCase();
  const status = input.httpStatus;
  if (status === 429) return "provider-rate-limit";
  if (status === 401 || status === 403) return "provider-fatal";
  if (status === 404) return "provider-fatal";
  if (status === 408 || (status !== undefined && status >= 500 && status <= 599)) {
    return "provider-transient";
  }
  if (
    errorCode.includes("econn") ||
    errorCode.includes("enotfound") ||
    errorCode.includes("network") ||
    errorCode.includes("connection")
  ) {
    return "transport-unavailable";
  }
  if (
    errorCode.includes("config") ||
    errorCode.includes("missing-provider") ||
    errorCode.includes("credential-missing")
  ) {
    return "configuration-missing";
  }
  if (
    errorCode.includes("quota") ||
    errorCode.includes("balance") ||
    errorCode.includes("insufficient")
  ) {
    return "provider-quota";
  }
  if (errorCode.includes("permission") || errorCode.includes("forbidden")) {
    return "permission";
  }
  if (
    errorCode.includes("unknown-side-effect") ||
    errorCode.includes("non-idempotent")
  ) {
    return "non-idempotent-unknown";
  }
  return "provider-fatal";
}
