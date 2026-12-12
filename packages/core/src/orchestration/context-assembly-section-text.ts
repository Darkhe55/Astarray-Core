/**
 * 装配分区文本切分（ADR-0212 阶段 1，从 churn tracker 抽取的共享纯函数）。
 *
 * 用途：扰动跟踪（revision 比对）与度量埋点（分区 token 分解）共用同一份
 * 切分口径，避免两处各自实现导致分区归属漂移。
 * 按已知标题切块；未知标题不切分，随其所属块。
 */
import {
  ASSEMBLY_SECTION_HEADINGS,
  ASSEMBLY_SECTION_IDENTIFIERS,
  type AssemblySectionIdentifier,
} from "./context-assembly-sections.js";

export function splitPromptByAssemblySection(
  promptText: string,
): Map<AssemblySectionIdentifier, string> {
  const headingToIdentifier = new Map<string, AssemblySectionIdentifier>();
  for (const sectionIdentifier of ASSEMBLY_SECTION_IDENTIFIERS) {
    headingToIdentifier.set(ASSEMBLY_SECTION_HEADINGS[sectionIdentifier], sectionIdentifier);
  }
  const result = new Map<AssemblySectionIdentifier, string>();
  let currentIdentifier: AssemblySectionIdentifier | null = null;
  const buffer: string[] = [];
  const flush = (): void => {
    if (currentIdentifier === null) return;
    result.set(currentIdentifier, buffer.join("\n"));
  };
  for (const line of promptText.split("\n")) {
    const identifier = headingToIdentifier.get(line.trim());
    if (identifier !== undefined) {
      flush();
      currentIdentifier = identifier;
      buffer.length = 0;
      buffer.push(line);
      continue;
    }
    buffer.push(line);
  }
  flush();
  return result;
}
