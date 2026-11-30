/**
 * LESSON-01-03（2026-11-30，NEXT60 R12）：**三节点投递内容装配**。
 *
 * 把四块已存在的组件接起来（不复制任何判定逻辑）：
 *   存档（LessonRecordStore.list）→ 选择（selectLessonsForTask）→ 投递计划（planLessonDelivery）。
 *
 * 纪律：
 * - **未验证观察不自动注入**（contract：unverified-observation ⇒ 选择层按开关排除）；
 * - 被排除的条目**逐条说明原因**（selection 已给出 excluded* 列表，装配层原样透传）；
 * - 审查节点必须显式 `isReviewPassed`；自动总结关闭 ⇒ `no-auto-summary`；
 * - 空选择 ⇒ `empty-selection`（不"成功但什么都没发"）。
 */
import type { LessonScopeKind } from "./lesson-record-contract.js";
import type { LessonRecordStore } from "./lesson-record-store.js";
import type { LessonModelSnapshot, LessonRecordInput } from "./lesson-record-contract.js";
import {
  planLessonDelivery,
  type LessonDeliveryItem,
  type LessonDeliveryPlan,
  type LessonDeliveryStage,
} from "./lesson-delivery.js";
import {
  selectLessonsForTask,
  type LessonSelectionCandidate,
  type LessonSelectionResult,
} from "./lesson-selection.js";

function mapValidityStatus(
  status: LessonRecordInput["validityStatus"],
): LessonSelectionCandidate["validityStatus"] {
  switch (status) {
    case "verified":
    case "unverified-observation":
      return "valid";
    case "superseded":
      return "superseded";
    case "disproven":
    case "revoked":
      return "stale";
    default: {
      const exhaustive: never = status;
      throw new Error("未知的有效性状态: " + String(exhaustive));
    }
  }
}

export interface LessonDeliveryAssemblyResult {
  readonly plan: LessonDeliveryPlan;
  readonly selection: LessonSelectionResult;
  /** 参与装配的记录（供端口/日志核对，不额外复制判定）。 */
  readonly records: ReadonlyArray<LessonRecordInput>;
}

/** 装配一次投递：读存档 → 精确选择 → 生成投递计划。 */
export async function assembleLessonDelivery(input: {
  store: Pick<LessonRecordStore, "list">;
  stage: LessonDeliveryStage;
  requestingAgentInstanceId: string;
  ownerAgentInstanceId: string;
  taskIdentifier: string;
  currentModelSnapshot: LessonModelSnapshot;
  isAutoSummaryEnabled: boolean;
  isReviewPassed?: boolean;
  allowedScopeKinds?: ReadonlyArray<LessonScopeKind>;
}): Promise<LessonDeliveryAssemblyResult> {
  const records = await input.store.list({ ownerAgentInstanceId: input.ownerAgentInstanceId });
  const candidates: LessonSelectionCandidate[] = records.map((record) => ({
    recordIdentifier: record.recordIdentifier,
    revision: record.revision,
    scopeKind: record.scopeKind,
    ownerAgentInstanceId: record.ownerAgentInstanceId,
    sourceTaskIdentifier: record.sourceTaskIdentifier,
    sourceEvidenceReferences: record.sourceEvidenceReferences,
    taskContextDescription: record.taskContextDescription,
    observableFacts: record.observableFacts,
    causeHypotheses: record.causeHypotheses,
    nextActionAdvice: record.nextActionAdvice,
    validityStatus: mapValidityStatus(record.validityStatus),
    publisherModelSnapshot: record.publisherModelSnapshot,
    recipientModelSnapshot: record.recipientModelSnapshot,
    /** 未验证观察不得自动注入（contract ⑧）。 */
    isEnabled: record.validityStatus !== "unverified-observation",
  }));

  const selection = selectLessonsForTask(
    {
      requestingAgentInstanceId: input.requestingAgentInstanceId,
      taskIdentifier: input.taskIdentifier,
      currentModelSnapshot: input.currentModelSnapshot,
      ...(input.allowedScopeKinds === undefined
        ? {}
        : { allowedScopeKinds: input.allowedScopeKinds }),
    },
    candidates,
  );

  const recordsByIdentifier = new Map(records.map((record) => [record.recordIdentifier, record]));
  const items: LessonDeliveryItem[] = selection.entries.map((entry) => {
    const record = recordsByIdentifier.get(entry.recordIdentifier);
    return {
      recordIdentifier: entry.recordIdentifier,
      revision: entry.revision,
      recipientAgentInstanceId: input.requestingAgentInstanceId,
      sourceTaskIdentifier: record?.sourceTaskIdentifier ?? "",
      modelSnapshot: input.currentModelSnapshot,
    };
  });

  const plan = planLessonDelivery({
    stage: input.stage,
    items,
    isAutoSummaryEnabled: input.isAutoSummaryEnabled,
    ...(input.isReviewPassed === undefined ? {} : { isReviewPassed: input.isReviewPassed }),
  });

  return { plan, selection, records };
}
