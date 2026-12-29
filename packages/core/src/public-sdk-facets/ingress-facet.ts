/**
 * 用户输入敏感占位符遮罩子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 maskUserIngressText（行为逐字保留）：无 vault 或空文本直接返回；已有占位符原样保留；
 * 新遮罩片段生成递增 [[SECRET:<ruleName>:<seq>]] 占位符并存入 vault。
 */
import {
  maskSensitiveTextWithPlaceholders as maskSensitiveTextForIngress,
  parseSensitivePlaceholders as parseSensitivePlaceholdersForIngress,
} from "../tools/sensitive-placeholder-masking.js";

export interface IngressFacetHost {
  readonly runtime: {
    readonly sensitivePlaceholderVault?: {
      store(entries: Array<{ placeholder: string; secretText: string }>): unknown;
    } | null;
  };
  nextUserIngressPlaceholderSeq(): number;
}

export class IngressFacet {
  constructor(private readonly host: IngressFacetHost) {}

maskUserIngressText(text: string): string {
    const vault = this.host.runtime.sensitivePlaceholderVault ?? null;
    if (vault === null || text === "") return text;
    const segments = parseSensitivePlaceholdersForIngress(text);
    const usedPlaceholders = new Set<string>();
    for (const seg of segments) {
      if (seg.kind === "placeholder") usedPlaceholders.add(seg.placeholder);
    }
    let changed = false;
    const parts: string[] = [];
    for (const seg of segments) {
      if (seg.kind === "placeholder") {
        parts.push(seg.placeholder);
        continue;
      }
      const masked = maskSensitiveTextForIngress({ text: seg.text });
      if (!masked.isMasked) {
        parts.push(seg.text);
        continue;
      }
      let segmentText = masked.maskedText;
      for (const entry of masked.entries) {
        let nextPlaceholder = `[[SECRET:${entry.ruleName}:${String(this.host.nextUserIngressPlaceholderSeq())}]]`;
        while (usedPlaceholders.has(nextPlaceholder)) {
          nextPlaceholder = `[[SECRET:${entry.ruleName}:${String(this.host.nextUserIngressPlaceholderSeq())}]]`;
        }
        usedPlaceholders.add(nextPlaceholder);
        vault.store([{ placeholder: nextPlaceholder, secretText: entry.secretText }]);
        segmentText = segmentText.replace(entry.placeholder, nextPlaceholder);
      }
      parts.push(segmentText);
      changed = true;
    }
    return changed ? parts.join("") : text;
  }
}
