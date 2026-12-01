/**
 * W3 / 用户决策（2026-12-01）：**待消费的召回意图**（进程内、一次性）。
 *
 * 用户规则是"**装配完立刻触发**"：本次装配结束后算出"下一轮该召回哪些已关闭节点"，
 * 但内容要到**下一次装配**才能作为 recalled blocks 注入（否则需要二次装配）。
 * 本模块就是这个交接点：只存"意图"，不存内容、不写盘。
 *
 * 约束：
 * - 按 `(Agent, 任务)` 隔离，避免跨 Agent 串味；
 * - **一次性取用**（`takeNext` 取走即清），防止同一意图被重复注入；
 * - 后写覆盖先写（同一任务多次触发时以最新一次为准）。
 */
export interface RecallIntent {
  readonly agentInstanceIdentifier: string;
  readonly missionTaskIdentifier: string;
  /** 计划召回的已关闭节点（顺序即注入顺序）。 */
  readonly nodeIdentifiers: ReadonlyArray<string>;
  readonly plannedAtIso: string;
  readonly estimatedTokenCount: number;
  readonly budgetTokenCount: number;
}

export class InMemoryRecallIntentStore {
  private readonly intents = new Map<string, RecallIntent>();

  private keyOf(agentInstanceIdentifier: string, missionTaskIdentifier: string): string {
    return `${agentInstanceIdentifier}::${missionTaskIdentifier}`;
  }

  put(intent: RecallIntent): void {
    this.intents.set(
      this.keyOf(intent.agentInstanceIdentifier, intent.missionTaskIdentifier),
      intent,
    );
  }

  takeNext(input: {
    readonly agentInstanceIdentifier: string;
    readonly missionTaskIdentifier: string;
  }): RecallIntent | null {
    const key = this.keyOf(input.agentInstanceIdentifier, input.missionTaskIdentifier);
    const intent = this.intents.get(key);
    if (intent === undefined) return null;
    this.intents.delete(key);
    return intent;
  }

  peek(input: {
    readonly agentInstanceIdentifier: string;
    readonly missionTaskIdentifier: string;
  }): RecallIntent | null {
    return (
      this.intents.get(this.keyOf(input.agentInstanceIdentifier, input.missionTaskIdentifier)) ??
      null
    );
  }

  clear(): void {
    this.intents.clear();
  }
}
