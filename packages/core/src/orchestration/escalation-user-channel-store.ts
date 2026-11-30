/**
 * COORD-05-04/05（2026-11-30，NEXT60 R9）：**请示的用户呈交与决定写回落盘**。
 *
 * 为什么单独成模块：门面此前没有这两个端口 ⇒ 到达用户/结案时"声称已处理但什么也没发生"
 * （静默成功）。现在至少产生**可复查的持久回执**；真实用户界面与任务链写回仍属后续切片，
 * 本模块不宣称完成它们。
 *
 * 只写状态目录下的元数据（问题摘要/状态/版本/时间），**不含凭据、不含文档正文**。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import type { EscalationRecord } from "./escalation-contract.js";

export interface EscalationUserSubmissionReceipt {
  readonly receiptIdentifier: string;
}

/** 呈交给用户：写入幂等回执文件（同一请求重复呈交覆盖同一文件，不产生重复条目）。 */
export async function writeEscalationUserSubmission(input: {
  stateDirectory: string;
  record: EscalationRecord;
  submittedAtIso: string;
}): Promise<EscalationUserSubmissionReceipt> {
  const submissionDirectory = path.join(input.stateDirectory, "escalation", "user-submissions");
  await fs.mkdir(submissionDirectory, { recursive: true });
  const receiptIdentifier = "user-submission-" + input.record.requestIdentifier;
  await fs.writeFile(
    path.join(submissionDirectory, input.record.requestIdentifier + ".json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        receiptIdentifier,
        requestIdentifier: input.record.requestIdentifier,
        state: input.record.state,
        version: input.record.version,
        questionSummary: input.record.questionSummary,
        submittedAtIso: input.submittedAtIso,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  return { receiptIdentifier };
}

/** 决定写回：写入结案回执（真实任务链/步骤恢复写回仍未接线，如实标注）。 */
export async function writeEscalationDecisionWriteBack(input: {
  stateDirectory: string;
  record: EscalationRecord;
  resolvedAtIso: string;
}): Promise<void> {
  const writeBackDirectory = path.join(input.stateDirectory, "escalation", "decision-writebacks");
  await fs.mkdir(writeBackDirectory, { recursive: true });
  await fs.writeFile(
    path.join(writeBackDirectory, input.record.requestIdentifier + ".json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        requestIdentifier: input.record.requestIdentifier,
        state: input.record.state,
        version: input.record.version,
        resolvedAtIso: input.resolvedAtIso,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
}
