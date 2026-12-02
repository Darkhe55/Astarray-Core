/**
 * 2026-12-03（B6）：权限询问中的命令说明。
 * 只做展示；真实参数仍由安全预览/授权指纹约束。
 */
export function buildPermissionExplanation(
  toolName: string,
  argumentsJson?: string,
): string {
  if (toolName === "processExecution" && typeof argumentsJson === "string") {
    try {
      const parsed = JSON.parse(argumentsJson) as Record<string, unknown>;
      const executable =
        typeof parsed["executableIdentifier"] === "string"
          ? parsed["executableIdentifier"]
          : "?";
      const args = Array.isArray(parsed["arguments"])
        ? parsed["arguments"].map(String).join(" ")
        : "";
      const cwd =
        typeof parsed["workingDirectory"] === "string"
          ? parsed["workingDirectory"]
          : ".";
      return `将在受控沙箱中运行：${executable} ${args}；工作目录：${cwd}`;
    } catch {
      // 参数不可解析时回退到通用说明。
    }
  }
  return `执行任务需要调用工具 ${toolName}`;
}
