/**
 * SENSITIVE-VIEW-01（2026-12-30）：**用户显式请求**揭示某个占位符原文（headless CLI）。
 *
 * 纪律：
 * - 必须先经门面申请**一次性聚焦凭证**再取原文（不绕过凭证直接读）；
 * - 任何失败（未知占位符、凭证被拒、保险库未装配）都**如实写原因**，且**绝不写出任何原文**；
 * - 端口抛错不得逃到调用方之外（保险库未装配时门面的两个方法都直接抛）；
 * - 一屏只揭示用户点名的那一个（不提供"全部展开"）。
 */
export interface RevealRequestedSecretInput {
  /** 与核心门面的两个公开方法同名同形（`public-sdk.ts`），便于直接传门面实例。 */
  readonly application: {
    issueSensitiveFocusToken(input: { readonly placeholder: string }): {
      readonly focusToken: string;
      readonly expiresAtIso: string;
    };
    revealSensitiveText(input: {
      readonly focusToken: string;
      readonly placeholder: string;
    }):
      | { readonly isRevealed: true; readonly secretText: string }
      | { readonly isRevealed: false; readonly reason: string };
  };
  readonly placeholder: string;
  /** 写提示/原因（走脱敏漏斗；提示里不含原文）。 */
  readonly writeNotice: (line: string) => void;
  /** 写原文（**不经脱敏**，见 `writeRevealedSecretText`）。 */
  readonly writeSecretText: (text: string) => void;
}

export function revealRequestedSecretPlaceholder(input: RevealRequestedSecretInput): void {
  let focusToken: string;
  try {
    focusToken = input.application.issueSensitiveFocusToken({
      placeholder: input.placeholder,
    }).focusToken;
  } catch (error) {
    input.writeNotice(
      "无法显示原文（申请聚焦凭证失败）：" +
        (error instanceof Error ? error.message : String(error)),
    );
    return;
  }
  let outcome: ReturnType<RevealRequestedSecretInput["application"]["revealSensitiveText"]>;
  try {
    outcome = input.application.revealSensitiveText({
      focusToken,
      placeholder: input.placeholder,
    });
  } catch (error) {
    input.writeNotice(
      "无法显示原文（取原文失败）：" + (error instanceof Error ? error.message : String(error)),
    );
    return;
  }
  if (!outcome.isRevealed) {
    input.writeNotice("无法显示原文：" + outcome.reason);
    return;
  }
  input.writeNotice(
    "已按你的显式请求显示 " +
      input.placeholder +
      " 的原文（写入 stderr；终端回滚缓冲会留存，请自行清理）。",
  );
  input.writeSecretText(outcome.secretText);
}