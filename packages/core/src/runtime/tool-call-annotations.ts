/**
 * 工具调用保留字段解析（2026-12-12，批次 2/2）。
 *
 * 模型可在工具参数 JSON 顶层携带可选保留字段（estimatedDurationMilliseconds /
 * dependsOn / inputFrom）。adapter 必须先剥离这些字段（不污染工具参数），
 * 再把它们透传到 ToolCallRequested 事件；类型非法时**不剥离**（避免误删真实参数）。
 */
export interface ToolCallAnnotations {
  readonly argumentsJson: string;
  readonly estimatedDurationMilliseconds?: number;
  readonly dependsOn?: string[];
  readonly inputFrom?: { callId: string; parameter: string; path?: string };
}

const RESERVED_KEYS = [
  "estimatedDurationMilliseconds",
  "dependsOn",
  "inputFrom",
] as const;

export function extractToolCallAnnotations(argumentsJson: string): ToolCallAnnotations {
  let parsed: unknown;
  try {
    parsed = JSON.parse(argumentsJson);
  } catch {
    return { argumentsJson };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { argumentsJson };
  }
  const record = { ...(parsed as Record<string, unknown>) };
  const estimatedRaw = record["estimatedDurationMilliseconds"];
  const dependsOnRaw = record["dependsOn"];
  const inputFromRaw = record["inputFrom"];

  const estimatedDurationMilliseconds =
    typeof estimatedRaw === "number" && Number.isFinite(estimatedRaw) && estimatedRaw >= 0
      ? estimatedRaw
      : undefined;
  const dependsOn =
    Array.isArray(dependsOnRaw) &&
    dependsOnRaw.length > 0 &&
    dependsOnRaw.every((entry) => typeof entry === "string" && entry.trim() !== "")
      ? (dependsOnRaw as string[])
      : undefined;
  const inputFrom =
    inputFromRaw !== null &&
    typeof inputFromRaw === "object" &&
    !Array.isArray(inputFromRaw) &&
    typeof (inputFromRaw as Record<string, unknown>)["callId"] === "string" &&
    ((inputFromRaw as Record<string, unknown>)["callId"] as string).trim() !== "" &&
    typeof (inputFromRaw as Record<string, unknown>)["parameter"] === "string" &&
    ((inputFromRaw as Record<string, unknown>)["parameter"] as string).trim() !== "" &&
    (typeof (inputFromRaw as Record<string, unknown>)["path"] === "string" ||
      (inputFromRaw as Record<string, unknown>)["path"] === undefined)
      ? (inputFromRaw as { callId: string; parameter: string; path?: string })
      : undefined;

  const hasValidAnnotation =
    estimatedDurationMilliseconds !== undefined ||
    dependsOn !== undefined ||
    inputFrom !== undefined;
  if (!hasValidAnnotation) {
    return { argumentsJson };
  }
  for (const key of RESERVED_KEYS) delete record[key];
  return {
    argumentsJson: JSON.stringify(record),
    ...(estimatedDurationMilliseconds === undefined ? {} : { estimatedDurationMilliseconds }),
    ...(dependsOn === undefined ? {} : { dependsOn }),
    ...(inputFrom === undefined ? {} : { inputFrom }),
  };
}
