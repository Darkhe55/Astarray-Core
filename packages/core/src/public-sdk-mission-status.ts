/**
 * Mission 状态 → 公共任务状态映射（2026-12-25，从 public-sdk.ts 拆出）。
 *
 * 纯函数（无运行时依赖），行为与注释逐字保留：done/cancelled/failed 直接映射；
 * blocked 且任务链全终态且含 failed ⇒ failed（拒绝判负收口）；否则按任务链阻断/运行中映射。
 */
import type { PublicTaskStatus } from "./public-sdk-types.js";

export function mapMissionStatus(missionStatus: {
    summary?: { status?: string } | null;
    taskChain?: { tasks: Array<{ status: string }> } | null;
  }): PublicTaskStatus {
    const summaryStatus = missionStatus.summary?.status ?? "running";
    if (summaryStatus === "done") {
      return "done";
    }
    if (summaryStatus === "cancelled") {
      return "cancelled";
    }
    if (summaryStatus === "failed") {
      return "failed";
    }
    /**
     * 2026-12-20（V3-#2）：拒绝判负的收口识别——summary blocked 且任务链
     * **全部终态**且含 failed ⇒ 映射为 failed（终态）。
     *
     * 与 R84 的边界：R84 保护的是"任务仍 blocked（可续跑）"的早停顿留；
     * 拒绝判负（`failBlockedTask`）把任务落成 failed——它不是可续跑的停顿。
     * 若不识别为终态，监视器永不到达终态 ⇒ 指令槽位不释放、排队消息永不
     * 消费、GUI 挂「运行中」（V3 实测：Assist 拒绝后 summary=blocked +
     * T-001=failed 停滞，后续消息只进 queuedOrder 无人派发）。
     */
    if (summaryStatus === "blocked") {
      const chainTasks = missionStatus.taskChain?.tasks ?? [];
      const allTerminal =
        chainTasks.length > 0 &&
        chainTasks.every(
          (task) =>
            task.status === "done" ||
            task.status === "failed" ||
            task.status === "cancelled",
        );
      if (allTerminal && chainTasks.some((task) => task.status === "failed")) {
        return "failed";
      }
    }
    /**
     * R84 修正（2026-10-31）：**不在此处把 blocked 当终态**。
     *
     * 早停续跑期间 mission 会短暂处于 blocked（`onMissionGateBlocked`），随后继续并完成；
     * 若这里直接返回 blocked，轮询方会提前收口（G5 续跑用例实测失败）。
     * 启动前的门禁阻断改为**在提交处抛出**，调用方拿到明确错误而不是误报 running。
     */
    const tasks = missionStatus.taskChain?.tasks ?? [];
    if (tasks.some((task) => task.status === "blocked" || task.status === "failed")) {
      return "blocked";
    }
    return "running";
  }
