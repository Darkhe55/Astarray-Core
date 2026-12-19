/**
 * AgentTaskLoop 测试（UTLA §4 生命周期）。
 *
 * 覆盖：入列即唤醒、醒则排空、滞留窗口防抖、在途/反馈未清不休眠、
 * 防丢失唤醒（信号预登记）、执行异常不中断循环、stop 终态。
 */
import { describe, expect, it } from "vitest";

import { AgentTaskLoop } from "../../../packages/core/src/orchestration/agent-task-loop.js";

class FakeTimers {
  private callbacks = new Map<number, () => void>();
  private nextId = 1;

  readonly setTimer = (callback: () => void, _delay: number): unknown => {
    const id = this.nextId;
    this.nextId += 1;
    this.callbacks.set(id, callback);
    return id;
  };

  readonly clearTimer = (handle: unknown): void => {
    this.callbacks.delete(handle as number);
  };

  get pendingCount(): number {
    return this.callbacks.size;
  }

  fireAll(): void {
    const callbacks = [...this.callbacks.values()];
    this.callbacks.clear();
    for (const callback of callbacks) {
      callback();
    }
  }
}

interface Harness {
  loop: AgentTaskLoop<string>;
  timers: FakeTimers;
  queue: string[];
  executed: string[];
  errors: Array<{ task: string; message: string }>;
  inFlight: { value: number };
  pendingFeedback: { value: number };
}

function makeHarness(options: { dwellMilliseconds?: number } = {}): Harness {
  const timers = new FakeTimers();
  const harness: Harness = {
    timers,
    queue: [],
    executed: [],
    errors: [],
    inFlight: { value: 0 },
    pendingFeedback: { value: 0 },
    loop: undefined as unknown as AgentTaskLoop<string>,
  };
  harness.loop = new AgentTaskLoop<string>({
    pullNextTask: async () => harness.queue.shift() ?? null,
    executeTask: async (task) => {
      harness.executed.push(task);
    },
    inFlightCount: () => harness.inFlight.value,
    pendingFeedbackCount: () => harness.pendingFeedback.value,
    dwellMilliseconds: options.dwellMilliseconds ?? 60_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onTaskError: (task, error) => {
      harness.errors.push({ task, message: error.message });
    },
  });
  return harness;
}

async function waitFor(
  condition: () => boolean,
  description: string,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) {
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("等待超时: " + description);
}

describe("AgentTaskLoop", () => {
  it("入列信号预登记：start 前先 notifyEnqueued，启动后立即拉取执行", async () => {
    const harness = makeHarness();
    harness.queue.push("task-1");
    // §4.3：信号先于循环启动到达也不得丢失。
    harness.loop.notifyEnqueued();
    harness.loop.start();
    await waitFor(() => harness.executed.length === 1, "任务应被执行");
    expect(harness.executed).toEqual(["task-1"]);
    harness.loop.stop();
    await harness.loop.getRunPromise();
  });

  it("醒则排空 → 滞留窗口超时 → 休眠；入列信号唤醒后继续执行", async () => {
    const harness = makeHarness();
    harness.queue.push("task-1");
    harness.loop.start();
    await waitFor(() => harness.executed.length === 1, "首个任务应被执行");
    // 排空后进入滞留窗口。
    await waitFor(() => harness.timers.pendingCount === 1, "应进入滞留窗口");
    // 窗口超时 ⇒ 休眠。
    harness.timers.fireAll();
    await waitFor(() => harness.loop.getState() === "asleep", "应进入休眠");
    // 休眠期间零执行；入列信号唤醒。
    harness.queue.push("task-2");
    harness.loop.notifyEnqueued();
    await waitFor(() => harness.executed.length === 2, "唤醒后应执行新任务");
    expect(harness.executed).toEqual(["task-1", "task-2"]);
    harness.loop.stop();
    await harness.loop.getRunPromise();
  });

  it("滞留窗口内入列立即执行，不等待窗口超时", async () => {
    const harness = makeHarness({ dwellMilliseconds: 3_600_000 });
    harness.queue.push("task-1");
    harness.loop.start();
    await waitFor(() => harness.executed.length === 1, "首个任务应被执行");
    await waitFor(() => harness.timers.pendingCount === 1, "应进入滞留窗口");
    // 窗口远未超时：入列应取消窗口并立即续跑。
    harness.queue.push("task-2");
    harness.loop.notifyEnqueued();
    await waitFor(() => harness.executed.length === 2, "窗口内任务应立即执行");
    // 旧窗口已被取消；执行完 task-2 再次排空后进入新的滞留窗口。
    expect(harness.timers.pendingCount).toBe(1);
    harness.loop.stop();
    await harness.loop.getRunPromise();
  });

  it("有在途/等待反馈时不休眠，反馈信号到达后继续", async () => {
    const harness = makeHarness();
    harness.inFlight.value = 1;
    harness.loop.start();
    // 列表为空但有在途：不得进入滞留窗口与休眠。
    await waitFor(() => harness.loop.getRunPromise() !== null, "循环应运行");
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(harness.timers.pendingCount).toBe(0);
    expect(harness.loop.getState()).toBe("running");
    // 反馈回流：在途清零 + 信号 + 新任务。
    harness.inFlight.value = 0;
    harness.queue.push("feedback-task");
    harness.loop.notifyEnqueued();
    await waitFor(() => harness.executed.length === 1, "反馈任务应被执行");
    expect(harness.executed).toEqual(["feedback-task"]);
    harness.loop.stop();
    await harness.loop.getRunPromise();
  });

  it("executeTask 抛错：onTaskError 收到，循环不中断继续执行后续任务", async () => {
    const timers = new FakeTimers();
    const queue = ["bad", "good"];
    const executed: string[] = [];
    const errors: string[] = [];
    const loop = new AgentTaskLoop<string>({
      pullNextTask: async () => queue.shift() ?? null,
      executeTask: async (task) => {
        if (task === "bad") {
          throw new Error("模型调用失败");
        }
        executed.push(task);
      },
      inFlightCount: () => 0,
      dwellMilliseconds: 60_000,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
      onTaskError: (task, error) => {
        errors.push(task + ":" + error.message);
      },
    });
    loop.start();
    await waitFor(() => executed.length === 1, "后续任务应继续执行");
    expect(executed).toEqual(["good"]);
    expect(errors).toEqual(["bad:模型调用失败"]);
    loop.stop();
    await loop.getRunPromise();
  });

  it("stop 是终态：循环退出，notifyEnqueued 不再重启", async () => {
    const harness = makeHarness();
    harness.loop.start();
    await waitFor(() => harness.loop.getRunPromise() !== null, "循环应运行");
    harness.loop.stop();
    await harness.loop.getRunPromise();
    expect(harness.loop.getState()).toBe("stopped");
    harness.queue.push("task-after-stop");
    harness.loop.notifyEnqueued();
    await new Promise((resolve) => setImmediate(resolve));
    expect(harness.executed).toEqual([]);
    expect(harness.loop.getRunPromise()).toBeNull();
  });

  it("防丢失唤醒：拉取进行期间到达的入列信号，必须转为立即再次拉取", async () => {
    // 信号在 pullNextTask 的 await 窗口内到达：第一次拉取返回 null 时
    // 任务其实已经入列，循环不得带着任务去休眠。
    const timers = new FakeTimers();
    const queue: string[] = [];
    const executed: string[] = [];
    let pullCount = 0;
    let loopRef: AgentTaskLoop<string>;
    const loop = new AgentTaskLoop<string>({
      pullNextTask: async () => {
        pullCount += 1;
        if (pullCount === 1) {
          // 拉取窗口内：任务入列 + 信号。
          queue.push("task-during-pull");
          loopRef.notifyEnqueued();
          return null;
        }
        return queue.shift() ?? null;
      },
      executeTask: async (task) => {
        executed.push(task);
      },
      inFlightCount: () => 0,
      dwellMilliseconds: 3_600_000,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    });
    loopRef = loop;
    loop.start();
    await waitFor(() => executed.length === 1, "窗口期入列的任务必须被执行");
    expect(executed).toEqual(["task-during-pull"]);
    loop.stop();
    await loop.getRunPromise();
  });

  it("重复 notifyEnqueued 合并为一次唤醒，不产生第二个循环", async () => {
    const harness = makeHarness();
    harness.loop.start();
    await waitFor(() => harness.timers.pendingCount === 1, "应进入滞留窗口");
    harness.timers.fireAll();
    await waitFor(() => harness.loop.getState() === "asleep", "应进入休眠");
    harness.queue.push("task-1", "task-2");
    harness.loop.notifyEnqueued();
    harness.loop.notifyEnqueued();
    harness.loop.notifyEnqueued();
    await waitFor(() => harness.executed.length === 2, "任务应各执行一次");
    expect(harness.executed).toEqual(["task-1", "task-2"]);
    harness.loop.stop();
    await harness.loop.getRunPromise();
    expect(harness.executed).toEqual(["task-1", "task-2"]);
  });
});
