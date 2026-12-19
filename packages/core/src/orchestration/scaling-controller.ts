/**
 * 扩缩控制器决策器（SCALING_CONTROLLER_TASK_CARD §3/§4，UTLA §6）。
 *
 * 层一（任务状态机层）纯决策组件：不含模型调用，只看权威状态快照，
 * 输出扩缩动作。决策规则（冻结）：
 *
 * 1. 扩容：队列深度 > 阈值 ∧ 最老任务等待超阈值 ⇒ 先唤醒休眠同级，
 *    无休眠同级且未达组上限 ⇒ 建议新建；
 * 2. 缩容第一步是休眠：个体排空由 AgentTaskLoop 自身完成，本决策器不干预；
 * 3. 回收是最后手段：休眠时长 > TTL ⇒ 回收（最久休眠者优先）；
 * 4. 防抖：扩容/回收各有冷却窗口，窗口内不重复同类动作；
 * 5. 不读任务内容、不重排、不迁移任务。
 */

/** 决策输入快照（由宿主从层一事实源组装）。 */
export interface ScalingSnapshot {
  /** 组内队列深度（待执行任务数）。 */
  readonly queueDepth: number;
  /** 最老等待任务龄期毫秒；队列空为 null。 */
  readonly oldestWaitingTaskAgeMilliseconds: number | null;
  /** 休眠中的同级个体（含休眠时长）。 */
  readonly sleepingAgents: ReadonlyArray<{
    readonly agentInstanceId: string;
    readonly sleepingForMilliseconds: number;
  }>;
  /** 真实 running 占用。 */
  readonly runningSlotCount: number;
  /** 组内个体总数（含休眠）。 */
  readonly groupSize: number;
  /** 距上次扩容动作的毫秒数；从未扩容为 null。 */
  readonly millisecondsSinceLastScaleUp: number | null;
  /** 距上次回收动作的毫秒数；从未回收为 null。 */
  readonly millisecondsSinceLastRecycle: number | null;
}

export interface ScalingThresholds {
  /** 队列深度超过该值才考虑扩容（默认 4）。 */
  readonly scaleUpQueueDepth?: number;
  /** 最老任务等待超过该毫秒数才考虑扩容（默认 60_000）。 */
  readonly scaleUpOldestWaitMilliseconds?: number;
  /** 组个体数硬上限（默认 8）。 */
  readonly groupSizeLimit?: number;
  /** 休眠超过该毫秒数才回收（默认 24 小时）。 */
  readonly recycleTtlMilliseconds?: number;
  /** 扩容冷却窗口（默认 30_000）。 */
  readonly scaleUpCooldownMilliseconds?: number;
  /** 回收冷却窗口（默认 300_000）。 */
  readonly recycleCooldownMilliseconds?: number;
}

export type ScalingAction = "wake" | "create" | "recycle" | "none";

export interface ScalingDecision {
  readonly action: ScalingAction;
  readonly targetAgentInstanceId: string | null;
  readonly reason: string;
}

interface ResolvedThresholds {
  readonly scaleUpQueueDepth: number;
  readonly scaleUpOldestWaitMilliseconds: number;
  readonly groupSizeLimit: number;
  readonly recycleTtlMilliseconds: number;
  readonly scaleUpCooldownMilliseconds: number;
  readonly recycleCooldownMilliseconds: number;
}

function resolveThresholds(thresholds: ScalingThresholds): ResolvedThresholds {
  return {
    scaleUpQueueDepth: thresholds.scaleUpQueueDepth ?? 4,
    scaleUpOldestWaitMilliseconds:
      thresholds.scaleUpOldestWaitMilliseconds ?? 60_000,
    groupSizeLimit: thresholds.groupSizeLimit ?? 8,
    recycleTtlMilliseconds:
      thresholds.recycleTtlMilliseconds ?? 24 * 3_600_000,
    scaleUpCooldownMilliseconds: thresholds.scaleUpCooldownMilliseconds ?? 30_000,
    recycleCooldownMilliseconds:
      thresholds.recycleCooldownMilliseconds ?? 300_000,
  };
}

function inCooldown(
  millisecondsSinceLastAction: number | null,
  cooldownMilliseconds: number,
): boolean {
  return (
    millisecondsSinceLastAction !== null &&
    millisecondsSinceLastAction < cooldownMilliseconds
  );
}

/**
 * 评估一次扩缩决策（纯函数）。
 *
 * 优先级：扩容（wake > create）> 回收 > none。
 * 同一快照最多产出一个动作；执行方完成动作后更新冷却计时再评估。
 */
export function evaluateScalingDecision(
  snapshot: ScalingSnapshot,
  thresholds: ScalingThresholds = {},
): ScalingDecision {
  const resolved = resolveThresholds(thresholds);

  // 规则 1：扩容——队列积压且最老任务等待超阈值。
  const isBacklogged =
    snapshot.queueDepth > resolved.scaleUpQueueDepth &&
    snapshot.oldestWaitingTaskAgeMilliseconds !== null &&
    snapshot.oldestWaitingTaskAgeMilliseconds >
      resolved.scaleUpOldestWaitMilliseconds;
  if (
    isBacklogged &&
    !inCooldown(
      snapshot.millisecondsSinceLastScaleUp,
      resolved.scaleUpCooldownMilliseconds,
    )
  ) {
    // 先唤醒休眠同级：休眠最久者优先（更早进入深度清理的个体先被利用）。
    const wakeTarget = [...snapshot.sleepingAgents].sort(
      (left, right) =>
        right.sleepingForMilliseconds - left.sleepingForMilliseconds,
    )[0];
    if (wakeTarget !== undefined) {
      return {
        action: "wake",
        targetAgentInstanceId: wakeTarget.agentInstanceId,
        reason:
          `队列深度 ${snapshot.queueDepth} 且最老任务等待 ` +
          `${snapshot.oldestWaitingTaskAgeMilliseconds}ms，唤醒休眠同级`,
      };
    }
    // 无休眠同级且未达组上限 ⇒ 新建。
    if (snapshot.groupSize < resolved.groupSizeLimit) {
      return {
        action: "create",
        targetAgentInstanceId: null,
        reason:
          `队列深度 ${snapshot.queueDepth} 且无休眠同级可唤醒，` +
          `组内 ${snapshot.groupSize}/${resolved.groupSizeLimit}，建议新建`,
      };
    }
    return {
      action: "none",
      targetAgentInstanceId: null,
      reason: `队列积压但组内已达上限 ${resolved.groupSizeLimit}，积压由列表承接`,
    };
  }

  // 规则 3：回收——休眠超 TTL 的个体（最久休眠者优先），冷却窗口内不动作。
  if (
    !inCooldown(
      snapshot.millisecondsSinceLastRecycle,
      resolved.recycleCooldownMilliseconds,
    )
  ) {
    const recycleTarget = [...snapshot.sleepingAgents]
      .filter(
        (agent) =>
          agent.sleepingForMilliseconds > resolved.recycleTtlMilliseconds,
      )
      .sort(
        (left, right) =>
          right.sleepingForMilliseconds - left.sleepingForMilliseconds,
      )[0];
    if (recycleTarget !== undefined) {
      return {
        action: "recycle",
        targetAgentInstanceId: recycleTarget.agentInstanceId,
        reason:
          `休眠 ${recycleTarget.sleepingForMilliseconds}ms 超 TTL ` +
          `${resolved.recycleTtlMilliseconds}ms，走收口流程回收`,
      };
    }
  }

  return {
    action: "none",
    targetAgentInstanceId: null,
    reason: "无需扩缩",
  };
}
