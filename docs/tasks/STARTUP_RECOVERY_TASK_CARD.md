# STARTUP-RECOVERY：启动自动恢复任务卡

状态：`implemented-unverified`（2026-12-09 对账；原状态词不规范）**

## 验收记录（2026-12-12）

- 现状对账：启动恢复扫描/runner/facade/并发相关实现与 `startup-recovery-*` 测试入口均在。
- L2 证据：`npx vitest run` 全部 `startup-recovery-*` + `resume02-*` → 19 files / 104 tests passed。
- 结论：维持 `implemented-unverified`（缺 L3 真实启动恢复与 L4 人工验收）。
- 下一步：真实重启一次，核对恢复扫描→runner→facade 全链路。
> 2026-11-10 拆分归档：已验证的核心检查点见 [归档记录](archive/completed-checkpoints/STARTUP_RECOVERY_CORE_COMPLETED.md)。以下原始阶段记录保留，不作整卡验收通过依据；sequence-only 自动派发、默认启用口径及其余未验证边界仍在本卡跟进。早期“待做”与后续“已交付”须按时间和范围区分。

日期：2026-11-05。状态：**四阶段 + GUI 已交付（2026-11-06 更正）**。
范围：公开核心（策略/扫描/恢复执行/选择器）+ 外部 UI（设置与报告展示，另行提交）。

## 0. 目标与口径

- 启动时自动恢复**被中断**的任务序列（mission 为 `running` 或 `blocked`，且租约已过期/不存在）；
- 用户可控：每次启动恢复数量上限、并发上限、任务类型、是否需确认；
- 终态（done/cancelled/failed）永不自动恢复；用户取消过的不恢复；
- 含写任务、需要权限放宽的任务**默认不自动恢复**；
- 恢复是"继续原 mission"，不是重建任务；序列节点保持原状态，终态回执走 ALIGN-02-05 的同一路径。

## 1. 判据（Phase 1，只读扫描）

候选必须同时满足：

1. 关系索引存在 mission ↔ 序列/任务/所有者映射（缺映射不猜）；
2. mission 非终态；
3. 租约已过期或不存在（有效租约 ⇒ 有进程在跑）；
4. 序列任务状态为 `running` / `blocked`；
5. 标签在 `allowedTaskLabels` 内，且不在 `requireConfirmationFor` 内。

默认策略（`DEFAULT_STARTUP_RECOVERY_POLICY`）：

```json
{
  "isEnabled": false,
  "maximumResumePerStartup": 3,
  "maximumConcurrentResumes": 1,
  "allowedTaskLabels": ["normal"],
  "requireConfirmationFor": ["has-writes", "needs-permission"],
  "maximumAttemptsPerTask": 2,
  "cooldownMilliseconds": 30000,
  "startupDelayMilliseconds": 3000
}
```

## 2. 阶段

| 阶段 | 内容 | 状态 |
|---|---|---|
| Phase 1 | 策略存储 + 只读候选扫描 + 报告（不恢复） | **已交付（2026-11-05）** |
| Phase 2 | 启动按上限/并发恢复 + 租约领取 + 幂等 | 待做 |
| Phase 3 | 类型派生标签（goal/含写/需授权）+ 确认 | 待做 |
| Phase 4 | 排序、冷却、失败上限、审计报告 | 待做 |

## 3. Phase 1 交付（2026-11-05）

| 文件 | 作用 |
|---|---|
| `packages/core/src/orchestration/startup-recovery-policy.ts` | 策略类型/默认值/严格校验/原子读写 |
| `packages/core/src/orchestration/startup-recovery-scanner.ts` | 候选判定、排序、上限、只读报告 |
| `application-runtime.ts` | `scanStartupRecovery()` 只读入口（真实关系索引/租约/序列） |

证据：

- `startup-recovery-phase1.test.ts`（9/9）：默认值、非法值拒绝、未落盘默认、写入回读、
  租约有效/终态/缺映射/非可恢复状态跳过、关闭时只扫描、排序与上限、类型/确认过滤、端口扫描；
- `startup-recovery-scan.test.ts`：运行时真实读取关系索引/租约/序列，识别被中断 mission。

**Phase 1 边界（如实）**：

- 标签恒为 `unknown`（Phase 3 才派生）⇒ 默认策略（只允许 `normal`）不会自动恢复任何任务；
- 没有任何恢复执行；`scanStartupRecovery` 只读；
- GUI 尚未展示该报告。

## 4. 后续阶段要点

- Phase 2：`MissionLeaseStore.tryAcquire` 原子领取恢复权；按 `maximumConcurrentResumes` 分批；
  每批间隔 `cooldownMilliseconds`；恢复幂等键 `startup-recovery:<processInstanceId>:<missionId>`；
  失败写审计，达 `maximumAttemptsPerTask` 停手并标 blocked。
- Phase 3：从 mission 元数据派生标签（mode/goal/写工具/权限询问），不读 prompt 文本；
  `has-writes`/`needs-permission` 默认 `requireConfirmationFor`。
- Phase 4：启动延迟 + 工作时段/目标门禁复核 + 启动报告（selected/skipped/failed）+ GUI 展示。

## 5. 口径修订（2026-11-05，用户决定）

1. **可恢复范围 = 之前写入任务序列、仍未完成的内容**（`pending` / `running` / `blocked` 都算；
   仅排除 `done` / `cancelled` / `failed`），不再只限"被中断"；
2. **上限按机器运行情况动态调整占用率**：
   - 配置 `maximumResumePerStartup`（上限）、`minimumResumePerStartup`（下界）；
   - 压力 = max(CPU 压力, 内存压力)，CPU 压力 = loadavg/核数（Windows loadavg 不可靠 ⇒ 仅用内存）；
   - 压力 0 ⇒ 上限；压力 ≥ max(targetCpu, targetMemory) ⇒ 下界；中间线性；
3. **含写任务默认也自动恢复**，但必须**有提示**：
   - `allowedTaskLabels` 默认包含 `has-writes` / `needs-permission` / `unknown`；
   - `requireConfirmationFor` 默认空；
   - 选中项的 `requiresNotification=true`（含写/需授权）供 UI 提示。

Phase 1 相应调整：

- 默认值改为上限 8、下界 1、动态开、允许全部标签、通知开；
- 扫描同时聚合**序列里没有 mission 映射**的未完成任务（`kind=sequence-only`）；
- 报告新增 `capacity`（实际生效上限与压力解释）与 `effectiveLimit`；
- 运行时时序采样：核数、loadavg（Windows 传 null）、空闲/总内存。

证据：`startup-recovery-phase1` 13/13（含动态上限三档、pending 可恢复、序列独有任务、通知标记）。

## 6. Phase 2 交付（2026-11-05）

- `startup-recovery-runner.ts`：按 `maximumConcurrentResumes` 分批、批间 `cooldownMilliseconds`；
  失败计数落 `startup-recovery/attempts.json`，达 `maximumAttemptsPerTask` 后停手；
  `sequence-only` 明确跳过（`sequence-only-not-dispatched`，不假装已恢复）。
- 运行时新增 `runStartupRecovery()` = 只读扫描 + 执行报告（`scan` + `run`）。
- 证据：`startup-recovery-runner` 3/3（分批/冷却/成功失败/上限持久化/清零）、
  `startup-recovery-scan` 2/2（sequence-only 真实跳过）。
- **边界**：仅 `mission-resume` 会真正调用核心 `resumeMission`（其自带对账/目标/租约/就绪门禁）；
  sequence-only 需要"派发成新 mission"，尚未实现；**启动时自动触发**仍属 Phase 4，当前需显式调用。

## 7. Phase 3 交付（2026-11-05）：标签派生

运行时从 mission 元数据派生（不读 prompt 文本）：

- `has-writes`：任务链工具中存在 `mutationKind !== "none"` 的工具；
- `needs-permission`：存在 `authorizationPolicy !== "standard"` 的工具；
- `normal`：两者都不命中；
- 读不到 mission / 无任务链 ⇒ `unknown`（不猜）。

选中项 `requiresNotification` 由标签驱动（含写/需授权 ⇒ true），供 UI 提示；
`goal` 标签暂未派生（mission 摘要没有目标组字段，Phase 4 再接目标状态）。

证据：`startup-recovery-labels.test.ts`（写工具 ⇒ has-writes + 通知；只读 ⇒ normal）。
注意：本机内存压力较高时动态上限可能收缩到 1，测试因此用 missionId 排序保证写任务被选中。

## 8. Phase 4 交付（2026-11-05）

- 启动触发：运行时选项 `isStartupRecoveryOnBootEnabled`（默认 false）；
  开启后按 `startupDelayMilliseconds` 延迟执行 `runStartupRecovery()`，`shutdown` 清除定时器；
- 工作时段：执行器新增 `readWorkWindowState` 端口；时段关闭 ⇒ 跳过并写"工作时段外"，
  **不调用** `resumeMission`；
- 启动报告：每次执行落 `startup-recovery/last-report.json`
  （`{schemaVersion, generatedAtIso, scan, run}`），运行时 `readStartupRecoveryReport()` 只读；
- 目标门禁：核心 `resumeMission` 自带目标对账/恢复门禁，失败会进入 `failed` 并记录原因。

证据：`startup-recovery-boot` 2/2（延迟触发+报告落盘；未开启不触发）、
`startup-recovery-runner` 4/4（新增时段关闭跳过）。

**边界**：GUI 设置/状态展示与"含写任务恢复前提示"的界面属于外部仓库，下一步单独提交；
`sequence-only` 仍不自动派发。

## 9. 公开 facade 透传（2026-11-05）

`AstarrayApplicationFacade.create` 新增并透传：

- `startupRecoveryPolicy`（宿主覆盖，不落盘）；
- `isStartupRecoveryOnBootEnabled`（启动自动执行）。

证据：`startup-recovery-facade.test.ts`（facade 创建后按延迟执行并落 `last-report.json`）。
