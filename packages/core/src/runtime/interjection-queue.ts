/**
 * G4（2026-12-19，UTLA §6.1）：用户插话队列。
 *
 * 全双工插话语义（用户确认版）：
 * - 回合进行中：话语排入本队列，由工具循环在「模型调用前安全点」排空，
 *   逐条补在上下文末尾（user 角色），**同一回合继续**，不抢占、不中断；
 * - 回合已结束：宿主另起回合处理（队列留在会话键上，下回合首迭代即被排空）。
 *
 * 队列按会话键持有（宿主负责建/销），只负责「入队 → 排空」，
 * 不做权限/作用域判断——插话只可能来自本会话用户，这是会话边界的本地事实。
 */
export class InterjectionQueue {
  private pending: string[] = [];

  /** 入队一条插话。空白话语不入队（不含信息，且 provider 可能拒绝空 content）。 */
  enqueue(text: string): void {
    if (text.trim() === "") {
      return;
    }
    this.pending.push(text);
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  /**
   * 排空全部待注入插话（FIFO，返回后队列清空）。
   * 形状直接匹配 `InterjectionPort.drainPendingInterjections`。
   */
  drainPendingInterjections(): readonly string[] {
    return this.pending.splice(0);
  }
}
