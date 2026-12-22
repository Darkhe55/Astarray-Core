/**
 * §13.10：用户授意（user-instruction）惯例的保守识别与近期询问绑定。
 *
 * 防误判优先：持续性标记、唯一方向的裁决词、10 分钟窗口内唯一操作指纹，
 * 任一条件不满足都返回 null（拿不准一律不记）。
 */
import type { PermissionAskRequestRecord } from "./permission-ask-request-store.js";

const CONTINUITY_MARKERS: ReadonlyArray<string> = [
  "以后",
  "今后",
  "接下来",
  "一律",
  "总是",
  "每次",
];

const APPROVE_WORDS: ReadonlyArray<string> = [
  "允许",
  "批准",
  "同意",
  "放行",
  "不用问",
  "不必问",
  "直接做",
  "直接执行",
];

const REJECT_WORDS: ReadonlyArray<string> = [
  "拒绝",
  "禁止",
  "不允许",
  "不要再",
  "别再",
  "不要",
];

const MAX_INSTRUCTION_LENGTH = 120;
const DEFAULT_WINDOW_MILLISECONDS = 10 * 60 * 1000;

export function detectPermissionGuidanceInstructionIntent(
  messageText: string,
): "approve" | "reject" | null {
  const trimmed = messageText.trim();
  if (trimmed === "" || trimmed.length > MAX_INSTRUCTION_LENGTH) {
    return null;
  }
  if (!CONTINUITY_MARKERS.some((marker) => trimmed.includes(marker))) {
    return null;
  }
  // "不允许"包含子串"允许"：先剔除否定复合词再判批准向，避免纯拒绝句被误判为双向歧义。
  const approveText = trimmed.replaceAll("不允许", "");
  const hasApprove = APPROVE_WORDS.some((word) => approveText.includes(word));
  const hasReject = REJECT_WORDS.some((word) => trimmed.includes(word));
  if (hasApprove && !hasReject) {
    return "approve";
  }
  if (hasReject && !hasApprove) {
    return "reject";
  }
  return null;
}

export function selectUniqueRecentlyDecidedAsk(input: {
  readonly records: ReadonlyArray<PermissionAskRequestRecord>;
  readonly nowMilliseconds: number;
  readonly windowMilliseconds?: number;
}): PermissionAskRequestRecord | null {
  const windowMilliseconds =
    input.windowMilliseconds ?? DEFAULT_WINDOW_MILLISECONDS;
  const candidates = input.records
    .map((record) => {
      if (record.status !== "allowed" && record.status !== "denied") {
        return null;
      }
      if (record.decidedAtIso === null) {
        return null;
      }
      const decidedAt = Date.parse(record.decidedAtIso);
      if (Number.isNaN(decidedAt)) {
        return null;
      }
      const elapsed = input.nowMilliseconds - decidedAt;
      if (elapsed < 0 || elapsed > windowMilliseconds) {
        return null;
      }
      return { record, decidedAt };
    })
    .filter(
      (entry): entry is { record: PermissionAskRequestRecord; decidedAt: number } =>
        entry !== null,
    )
    .sort((left, right) => right.decidedAt - left.decidedAt);

  if (candidates.length === 0) {
    return null;
  }
  const fingerprints = new Set(
    candidates.map(
      ({ record }) => record.toolName + "\n" + record.operationFingerprint,
    ),
  );
  if (fingerprints.size > 1) {
    return null;
  }
  return candidates[0]?.record ?? null;
}
