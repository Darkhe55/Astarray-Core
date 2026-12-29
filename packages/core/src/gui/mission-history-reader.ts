/**
 * 兼容重导出（2026-12-30）：只读 mission 历史读取层的实现已迁到中立的
 * `orchestration/mission-history-reader.ts`（原属 GUI 分层但无任何界面依赖）。
 * 旧路径保留 re-export，既有调用方（含 UI 通过 junctions 的引用与单测）不受影响。
 */
export * from "../orchestration/mission-history-reader.js";
