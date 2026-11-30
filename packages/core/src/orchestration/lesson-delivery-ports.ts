/**
 * LESSON-01-03（2026-11-30，NEXT60 R13）：**三节点端口的存档驱动实现**。
 *
 * 缺口：`lessonDispatchPort/lessonReceivePort/lessonReviewPort` 此前只有测试注入实现；
 * 生产端没有"读存档 → 装配 → 返回投递键"的端口工厂。
 *
 * 纪律（与编排器一致）：
 * - 教训是**建议性**的：receive/review 端口**不上抛**，失败只经 `onDelivery` 记录（可观测、不阻塞）；
 * - dispatch 端口**如实返回** `deliver`/`rejected`，不把"没投递"报成成功；
 * - 审查节点以**真实结局**决定 `isReviewPassed`（failure/ambiguous 一律 `review-required`）。
 */
import type { LessonModelSnapshot } from "./lesson-record-contract.js";
import { assembleLessonDelivery } from "./lesson-delivery-assembly.js";
import type { LessonRecordStore } from "./lesson-record-store.js";
import type { LessonDeliveryPlan, LessonDeliveryStage } from "./lesson-delivery.js";

export type LessonDeliveryPortEvent = {
  readonly stage: LessonDeliveryStage;
  readonly missionId: string;
  readonly taskIdentifier: string;
  readonly kind: "deliver" | "rejected" | "failed";
  readonly reason?: string;
  readonly deliveryKeys?: ReadonlyArray<string>;
};

export interface LessonDeliveryPorts {
  readonly dispatch: (input: {
    missionId: string;
    taskIdentifier: string;
  }) => Promise<
    | { readonly kind: "deliver"; readonly deliveryKeys: ReadonlyArray<string> }
    | { readonly kind: "rejected"; readonly reason: string }
  >;
  readonly receive: (input: {
    missionId: string;
    taskIdentifier: string;
  }) => Promise<void>;
  readonly review: (input: {
    missionId: string;
    taskIdentifier: string;
    outcome: "success" | "failure" | "ambiguous";
  }) => Promise<void>;
}

function planToEvent(input: {
  stage: LessonDeliveryStage;
  missionId: string;
  taskIdentifier: string;
  plan: LessonDeliveryPlan;
}): LessonDeliveryPortEvent {
  if (input.plan.kind === "deliver") {
    return {
      stage: input.stage,
      missionId: input.missionId,
      taskIdentifier: input.taskIdentifier,
      kind: "deliver",
      deliveryKeys: input.plan.entries.map((entry) => entry.deliveryKey),
    };
  }
  return {
    stage: input.stage,
    missionId: input.missionId,
    taskIdentifier: input.taskIdentifier,
    kind: "rejected",
    reason: input.plan.reasonCode + ": " + input.plan.reason,
  };
}

/** 由存档构建三节点端口（缺省不装配；由宿主显式注入编排器）。 */
export function createLessonDeliveryPorts(options: {
  store: Pick<LessonRecordStore, "list">;
  ownerAgentInstanceId: string;
  currentModelSnapshot: LessonModelSnapshot;
  isAutoSummaryEnabled: boolean;
  onDelivery?: (event: LessonDeliveryPortEvent) => void;
}): LessonDeliveryPorts {
  const assemble = async (input: {
    stage: LessonDeliveryStage;
    missionId: string;
    taskIdentifier: string;
    isReviewPassed?: boolean;
  }) =>
    await assembleLessonDelivery({
      store: options.store,
      stage: input.stage,
      requestingAgentInstanceId: options.ownerAgentInstanceId,
      ownerAgentInstanceId: options.ownerAgentInstanceId,
      taskIdentifier: input.taskIdentifier,
      currentModelSnapshot: options.currentModelSnapshot,
      isAutoSummaryEnabled: options.isAutoSummaryEnabled,
      ...(input.isReviewPassed === undefined ? {} : { isReviewPassed: input.isReviewPassed }),
    });

  const report = (event: LessonDeliveryPortEvent, isFatalForPort: boolean): void => {
    try {
      options.onDelivery?.(event);
    } catch {
      /** 事件回调失败不影响端口语义（建议性）。 */
    }
    if (isFatalForPort) {
      throw new Error(event.reason ?? "lesson-delivery-failed");
    }
  };

  return {
    async dispatch(input) {
      try {
        const assembled = await assemble({ stage: "dispatch", ...input });
        const event = planToEvent({ stage: "dispatch", ...input, plan: assembled.plan });
        if (event.kind === "deliver") {
          report(event, false);
          return { kind: "deliver", deliveryKeys: event.deliveryKeys ?? [] };
        }
        report(event, false);
        return { kind: "rejected", reason: event.reason ?? "lesson-delivery-rejected" };
      } catch (error) {
        const event: LessonDeliveryPortEvent = {
          stage: "dispatch",
          missionId: input.missionId,
          taskIdentifier: input.taskIdentifier,
          kind: "failed",
          reason: String((error as Error).message),
        };
        report(event, false);
        return { kind: "rejected", reason: "failed: " + event.reason };
      }
    },
    async receive(input) {
      try {
        const assembled = await assemble({ stage: "receive", ...input });
        report(planToEvent({ stage: "receive", ...input, plan: assembled.plan }), false);
      } catch (error) {
        report(
          {
            stage: "receive",
            missionId: input.missionId,
            taskIdentifier: input.taskIdentifier,
            kind: "failed",
            reason: String((error as Error).message),
          },
          false,
        );
      }
    },
    async review(input) {
      /** 真实结局决定审查是否通过：failure/ambiguous **不得**算通过。 */
      const isReviewPassed = input.outcome === "success";
      try {
        const assembled = await assemble({
          stage: "review",
          missionId: input.missionId,
          taskIdentifier: input.taskIdentifier,
          isReviewPassed,
        });
        report(
          planToEvent({
            stage: "review",
            missionId: input.missionId,
            taskIdentifier: input.taskIdentifier,
            plan: assembled.plan,
          }),
          false,
        );
      } catch (error) {
        report(
          {
            stage: "review",
            missionId: input.missionId,
            taskIdentifier: input.taskIdentifier,
            kind: "failed",
            reason: String((error as Error).message),
          },
          false,
        );
      }
    },
  };
}
