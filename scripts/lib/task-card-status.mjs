/**
 * P10（2026-11-30，NEXT60 R31）：**任务卡状态解析**（对账用的纯函数）。
 *
 * 卡面状态散落在标题下方的一段"日期：…；状态：`xxx`…"文本里，人工对账容易漏。
 * 本模块只做确定性解析：抽出 `状态：` 后的反引号值，并保留原文供核对；**不改卡**。
 */

/**
 * 解析任务卡标题与状态行。
 *
 * @param {string} source 卡文件全文
 * @returns {{ title: string | null, status: string | null, evidenceLine: string | null }}
 */
export function parseTaskCardStatus(source) {
  const lines = String(source).split(/\r?\n/);
  const titleLine = lines.find((line) => line.startsWith("# ")) ?? null;
  const title = titleLine === null ? null : titleLine.slice(2).trim();

  /**
   * 状态行：全文查找第一条含"状态："或"状态:"的行。
   * （只认标题后的显式状态行；解析不到 ⇒ null，不猜。）
   */
  let evidenceLine = null;
  for (const line of lines) {
    if (line.includes("状态：") || /\*\*状态\*\*：/.test(line) || line.includes("状态: ")) {
      evidenceLine = line.trim();
      break;
    }
  }
  if (evidenceLine === null) {
    return { title, status: null, evidenceLine: null };
  }
  /**
   * 2026-12-12 修正：状态行常写成 `**状态**：` 或 `**状态：**`（星号夹在「状态」与冒号之间），
   * 直接匹配 `状态：` 会解析失败。先去掉加粗星号再取反引号值。
   */
  const normalizedEvidenceLine = evidenceLine.replaceAll("**", "");
  const backticked = normalizedEvidenceLine.match(/状态[：:]\s*`([^`]+)`/);
  if (backticked !== null) {
    return { title, status: backticked[1].trim(), evidenceLine };
  }
  /** 无反引号时取"状态："后到中文分号/句末为止。 */
  const raw = normalizedEvidenceLine.match(/状态[：:]\s*([^；;。\n]+)/);
  return {
    title,
    status: raw === null ? null : raw[1].trim(),
    evidenceLine,
  };
}

/** 归类状态到规范桶（未知状态原样保留在 other）。 */
export function classifyTaskCardStatus(status) {
  if (status === null) return "missing";
  /**
   * 2026-12-12 修正：blocked 优先于 implemented-unverified。
   * 例如 REMOTE-01 原文是「blocked（平台阻塞）…（implemented-unverified）」——
   * 它整体是平台阻塞，不应因括号里的词被归入"可验收"桶。
   */
  if (status.includes("superseded")) return "superseded";
  if (status.includes("blocked")) return "blocked";
  if (status.includes("implemented-unverified")) return "implemented-unverified";
  if (status.includes("in_progress")) return "in_progress";
  /** 2026-12-09：补 `pending` 桶（此前 pending 被归入 other，导致"未开始"不可见）。 */
  if (status.includes("pending")) return "pending";
  if (status.includes("done")) return "done";
  return "other";
}
