/**
 * T12-05：破坏性文件 API 静态架构守卫。
 *
 * 目标：生产源码（packages/core/src、packages/tui/src）中的破坏性文件操作
 * （删除/覆盖/改名/复制覆盖）只允许出现在逐项说明理由的白名单模块内，
 * 且每个文件只允许使用其声明的最小令牌集（rm/rmSync/unlink/unlinkSync/
 * writeFile/writeFileSync/copyFile/copyFileSync/rename）。truncate 不在列
 * （本地文本截断函数与 fs 无关）。扫描器自带单测，证明新增违规会被捕获。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

type AllowedTokens = string[];

const TOKEN_PATTERN = new RegExp(
  `\\b(rm|rmSync|unlink|unlinkSync|writeFile|writeFileSync|copyFile|copyFileSync|rename)\\s*\\(`,
  "g",
);

/** 相对 packages/ 路径 → 允许的破坏性令牌（理由见注释/任务卡盘点表）。 */
const ALLOWED_MODULES: Record<string, { tokens: AllowedTokens; reason: string }> = {
  /**
   * 跨进程文件锁（2026-11-18）：`open(wx)` 创建锁文件、写入持有者标识、释放时 `unlink`。
   * 理由：锁文件只含"pid@host + 时间戳"，**不含用户内容**，删除无数据风险；
   * 陈旧锁必须能被清理，否则进程崩溃会永久卡死后续写入。
   */
  "core/src/infra/file-lock.ts": {
    tokens: ["writeFile", "unlink"],
    reason: "跨进程锁文件的创建/释放：只写持有者标识与时间戳，不含用户内容",
  },
  /**
   * CLUSTER-01（2026-11-11）：派生索引快照的原子写（临时文件 + 同目录 rename）。
   * 理由：只写应用状态目录下的派生索引，不覆盖项目源码；写失败不会留下半截文件。
   */
  "core/src/orchestration/diagnostic-cluster-index.ts": {
    tokens: ["writeFile", "rename"],
    reason: "诊断聚类派生索引的临时文件→原子 rename；只写状态目录下的派生快照，不触碰项目源码",
  },
  /**
   * RELEASE-01-01（2026-11-23）：MCP 连接授权绑定的状态目录写入。
   * 理由：只写 `mcp/egress-authorizations.json`（连接/主体/目的端/有效期的**元数据**，
   * 不含项目内容）；撤销只追加连接标识，不删除任何用户文件。
   */
  /**
   * RESUME-02（2026-11-24）：恢复意图回执仓库。
   * 理由：只写 `resume-intent/receipts.json`（请求 ID/主体/目标/版本/有效期元数据，
   * 不含正文或凭据）；过期回执仅从数组移除，不删除用户文件。
   */
  /**
   * RESUME-02（2026-11-24）：续接领取记录。
   * 理由：只写 `continuation/claims.json`（领取 ID/请求 ID/项目/任务/版本/token/期限），
   * 不含正文；过期领取仅从数组移除。
   */
  "core/src/orchestration/continuation-controller.ts": {
    tokens: ["writeFile"],
    reason: "续接领取的元数据写入（状态目录，不含正文/凭据）",
  },  /**
   * COORD-05-04/05（2026-11-30）：请示的用户呈交/决定写回回执。
   * 理由：只写状态目录下的**元数据**（请求 ID/状态/版本/问题摘要/时间），不含凭据与文档正文；
   * 同一请求重复写入覆盖同一文件（幂等），不产生重复条目。
   */
  "core/src/orchestration/escalation-user-channel-store.ts": {
    tokens: ["writeFile"],
    reason: "请示呈交/写回回执的元数据写入（状态目录，不含正文/凭据，按请求幂等覆盖）",
  },
  "core/src/orchestration/continuation-receipt-store.ts": {
    tokens: ["writeFile"],
    reason: "恢复意图回执的元数据写入（状态目录，不含正文/凭据）",
  },  /**
   * astarray-dev（2026-12-11）：原始请求/返回日志的有界保留。
   * 只删自身 `devtools/raw-exchanges/` 下**按保留策略过期/超量**的 JSONL
   * （本机诊断数据，非用户内容）；写入用 appendFile 追加，不覆盖既有行。
   */
  "core/src/orchestration/raw-exchange-store.ts": {
    tokens: ["rm"],
    reason: "原始请求/返回诊断日志的保留裁剪：仅删自身日志目录的过期/超量 JSONL（非用户内容）",
  },
  /**
   * ADR-0211（2026-12-12）：项目痕迹搬迁。
   * 理由：copyFile 只写**目标侧**临时文件（随即由 atomic-json 的 rename 提交，
   * 临时文件清理复用同模块纪律）；rm 只删除**已成功搬迁且写后字节校验一致**的
   * 源侧痕迹文件（含目标侧已有字节一致副本的冗余源文件）；冲突文件双方都不动。
   * 不覆盖任何目标已有内容，不触碰项目源码与 envs/ 运行环境。
   */
  "core/src/orchestration/project-trace-relocation-service.ts": {
    tokens: ["copyFile", "rm"],
    reason:
      "项目痕迹搬迁：copyFile 仅写目标侧临时文件；rm 仅删已搬迁并字节校验一致的源侧痕迹（冲突不动）",
  },  "core/src/bridge/mcp-egress-authorization-store.ts": {
    tokens: ["writeFile"],
    reason: "MCP 连接授权绑定与撤销状态的元数据写入（状态目录，不含项目内容）",
  },
  /**
   * purgeProjectRuntimeState（9e882000）：项目运行态级联清理。
   * 理由：rm 只作用于**软件自有状态目录内该项目自己的运行态路径**
   * （missions/central-tasks/会话索引等，见 removeIfExists 的显式目标枚举），
   * 不触碰项目工作区与用户文件；删除前逐一 stat 确认存在。
   */
  "core/src/orchestration/project-state-purge.ts": {
    tokens: ["rm"],
    reason:
      "项目运行态级联清理：rm 仅删除软件自有状态目录内该项目自身的运行态路径，不触碰项目工作区",
  },  "core/src/infra/atomic-json.ts": {
    tokens: ["writeFile", "rm", "rename", "copyFile"],
    reason: "底层原子写/备份/陈旧临时文件清理白名单模块（atomic temp→rename、.bak copy、.tmp rm）",
  },
  /**
   * PAINT-01（2026-12-13）：图像合成工具。
   * 理由：writeFile 一律带 `flag: "wx"`（排他新建），目标已存在即拒绝，
   * 不覆盖任何既有内容；产物新建到工作区，中间态写软件自有状态目录。
   */
  "core/src/tools/paint-tool.ts": {
    tokens: ["writeFile"],
    reason: "图像合成产物排他新建（flag wx，已存在即拒，不覆盖既有内容）",
  },
  /**
   * 元工具隔离单元 workspaceCopy（2026-12-14，研究文档 §5 触发器/隔离联动）：
   * 副本建在软件自有状态目录（<state>/temp/isolated-copies/），rm 主要用于清理
   * 该隔离区与失败时丢弃副本；mergeBack=on-success 成功时才回写声明路径
   * （先复制到临时名再 rename 提交），失败一律 discardCopy 只弃副本、原件不动。
   */
  "core/src/tools/temporary-tools.ts": {
    tokens: ["rm", "rename"],
    reason:
      "工作区副本隔离：rm 清理状态目录隔离区/失败弃副本；mergeBack 成功回写走临时名 rename（失败不动原件）",
  },
  "core/src/infra/task-call-budget-ledger.ts": {
    tokens: ["writeFileSync", "renameSync"],
    reason:
      "任务链调用预算计数账本（T07E L27 / ADR-0017）：临时文件→同目录原子 rename；" +
      "仅存一个整数计数，无用户内容，故不需要备份；未使用 rm/copyFile",
  },

  "core/src/infra/mission-lease-store.ts": {
    tokens: ["writeFile", "rm"],
    reason: "跨进程租约：排他创建内容写入 + 瞬时租约文件释放 rm（T12-01，非用户内容）",
  },
  "core/src/orchestration/coordination-partition-lease.ts": {
    tokens: ["unlink"],
    /**
     * 2026-11-16：协调分区租约的**接管守卫文件**释放。
     *
     * 该文件只存在于"接管写租约"的临界区内（毫秒级），内容为空、不含用户数据；
     * 不释放会让后续接管永久 blocked。陈旧守卫（持有者崩溃，>5s）同样在此清理。
     */
    reason: "协调分区租约接管守卫：临界区空文件释放 + 陈旧守卫清理（非用户内容）",
  },
  "core/src/tools/backup-vault.ts": {
    tokens: ["writeFile", "rm"],
    reason: "特权备份保管库自身（pre-image/恢复/隔离文件读写），受 ProtectedStoragePolicy 保护",
  },
  "core/src/tools/builtins.ts": {
    tokens: ["writeFile"],
    reason: "内置工具文件写入：wx 排他创建或经自动 pre-image 后的受控写；无删除/改名",
  },
  "core/src/tools/permission-profile-store.ts": {
    tokens: ["copyFile", "rm"],
    reason: "权限组存储管理自身 .bak 与清理；正文写入走原子写（此文件仅 copy/rm）",
  },
  "core/src/toolkit/promotion-fixtures.ts": {
    tokens: ["writeFile"],
    reason:
      "TOOLKIT-01-03 隔离项目 fixture：只在**调用方传入的临时目录**下创建 fixture 文件，" +
      "不删除、不覆盖既有内容（仅 writeFile，无 rm/rename/copyFile）",
  },
  "core/src/toolkit/lossless-context-manager.ts": {
    tokens: ["writeFile"],
    reason:
      "NODECTX-01-02 无损暂存：只在**调用方给定的暂存目录**内按 node@revision 写出原文，" +
      "落盘成功后才改可见性（磁盘失败状态不变）；不删除、不改写原文、无 rm/rename/copyFile",
  },
  "core/src/toolkit/tool-package-reauthorization-record-store.ts": {
    tokens: ["writeFile"],
    reason:
      "TOOLKIT-01-04 重新授权记录：把'新增副作用须重新授权'的依据从调用方自述的裸布尔值" +
      "换成**本地签发的可核验记录**（绑定项目/包/from→to/新增副作用 + 一次性消费）。" +
      "只写自己那一个 JSON 文件（`tool-package-reauthorizations.json`），" +
      "不删除、不改名、不复制既有内容（无 rm/rename/copyFile）",
  },
  "core/src/orchestration/agent-parent-binding-store.ts": {
    tokens: ["writeFile"],
    reason:
      "COMM-01-02 唯一上级归属：持久化'谁是谁的唯一上级'与释放/回收标记" +
      "（卡内缺口原文：'无统一持久化父子归属字段与跨实例唯一性约束'）。" +
      "只写自己那一个 JSON 文件（`agent-parent-bindings.json`）；" +
      "释放与回收均**追加标记、不删除历史**（供报告追溯'当初是谁收的'），" +
      "故无 rm/rename/copyFile",
  },
  "core/src/toolkit/tool-upgrade-authorization-grant.ts": {
    tokens: ["writeFile"],
    reason:
      "TOOLKIT-01-04 工具升级重新授权的**签发资格**记录：把'谁能签发'从" +
      "调用方自述的**自由字符串**改为**本地可核验的能力授予**" +
      "（默认只有用户持有；可向下级逐层分发且**不得放大**；撤销/到期即失效）。" +
      "只写自己那一个 JSON 文件（`tool-upgrade-authorization-grants.json`）；" +
      "撤销采用**追加标记**而不删除历史，故无 rm/rename/copyFile",
  },
  "core/src/tools/controlled-cross-project-resource-io.ts": {
    tokens: ["writeFile"],
    reason:
      "PROJECT-01-03 **受控**跨项目资源端口：它是「包装层」而非「绕过层」——" +
      "每次读写/建目录/存在性检查都**先过** `WorkspaceBoundary`（越界拒绝）与" +
      "`ProtectedStoragePolicy`（保管库/审计拒绝，词法 + realpath 双重比对），" +
      "**先判再写**，拒绝时不触达磁盘。写只用在这一条已授权的规范路径上；" +
      "不删除、不改名、不复制（无 rm/rename/copyFile）",
  },
  "core/src/tools/session-permission-elevation.ts": {
    tokens: ["rm", "writeFile"],
    reason: "会话提升记录持久化（writeFile + 失效记录清理 rm）",
  },  "core/src/tools/session-shutdown-and-export.ts": {
    tokens: ["copyFile", "writeFile"],
    reason: "权限导出覆盖前 .bak 备份后写入（copyFile→writeFile）",
  },
  "core/src/tools/tool-documentation-recall.ts": {
    tokens: ["writeFile"],
    reason: "工具说明回执存储写入（单文件内容写入）",
  },
  "core/src/orchestration/agent-individual-memory.ts": {
    tokens: ["copyFile", "writeFile"],
    reason: "个体记忆归档写入：.bak 复制后写入",
  },
  "core/src/orchestration/main-agent-report-archive.ts": {
    tokens: ["copyFile", "writeFile"],
    reason: "主 Agent 报告索引写入：.bak 复制后写入",
  },
  "core/src/orchestration/project-reconnaissance-digest-store.ts": {
    tokens: ["copyFile", "writeFile"],
    reason: "侦察摘要存储：备份后写入",
  },
  "core/src/orchestration/craftsman-disclosure-store.ts": {
    tokens: ["copyFile", "writeFile"],
    reason: "工匠披露存储：备份后写入",
  },
  "core/src/orchestration/tertiary-lifecycle.ts": {
    tokens: ["copyFile", "writeFile"],
    reason: "三级生命周期阶段存储：备份后写入",
  },
  "core/src/orchestration/task-chain-cumulative-budget.ts": {
    tokens: ["writeFile"],
    reason: "任务链累计预算持久化写入",
  },
  "core/src/orchestration/stale-write-guard.ts": {
    tokens: ["writeFile"],
    reason: "陈旧写入保全（patch 保留内容写入）",
  },
  "core/src/orchestration/human-worktree-observer.ts": {
    tokens: ["writeFile"],
    reason: "人工变化 journal 写入",
  },
  "core/src/orchestration/human-verification-controller.ts": {
    tokens: ["writeFile", "rm"],
    reason:
      "待追认条目的落盘（writeFile）与**失效条目的清除**（rm）：" +
      "否决重开节点使图 revision 前进后，原条目绑定的是旧 revision，追认必然 stale-revision，" +
      "故必须清除以免留下死条目；只删该节点名下的 deferred 条目，不触碰产物与用户文件",
  },
  "core/src/orchestration/recovery-checkpoint-store.ts": {
    tokens: ["writeFile", "copyFile", "rename"],
    reason: "检查点原子写（临时文件→rename）+ 损坏回退 .bak copy",
  },
  "core/src/orchestration/git-recovery-point-service.ts": {
    tokens: ["copyFile", "writeFile"],
    reason: "Git 恢复点 pre-image 保存（copyFile→writeFile）",
  },
  "core/src/orchestration/local-preservation-service.ts": {
    tokens: ["writeFile", "rename"],
    reason:
      "GIT-PRESERVE-02 本地保全：临时目录内写入快照/清单→rename 原子发布；不删除（.tmp- 残留被 list 过滤，不标 ready）",
  },
  "tui/src/cli/commands.ts": {
    tokens: ["writeFile", "rm", "copyFile"],
    reason: "CLI：doctor 探针 wx 创建/唯一名清理、config init 写入、导出前 .bak 复制",
  },
  "tui/src/cli/provider-cli.ts": {
    tokens: ["writeFile", "rm", "rename"],
    reason:
      "Provider 凭据写入（经受控备份路径）+ 受保护凭据写入：受限权限临时文件写入后 rename 原子替换，写完即删临时文件（唯一额外持有敏感值的中间文件）",
  },
  "core/src/feedback-process/transport.ts": {
    tokens: ["rm", "writeFile", "rename"],
    reason:
      "反馈进程 IPC 传输：临时请求/响应文件排他写入 + rename 原子发布 + 用完即删；不含用户正文（正文走既有受控通道）",
  },
  /**
   * 2026-11-21（用户裁决 C）：死信的人工重放/清除。
   * 理由：只删除**状态目录**下已归档的死信文件（重放成功后删除原件；
   * `remove` 需显式文件名且文件名限于 64 位哈希），不触碰项目源码；
   * 删除失败按 false 返回，不静默称成功。
   */
  "core/src/feedback-process/dead-letter.ts": {
    tokens: ["rm"],
    reason: "死信归档的人工重放/清除：仅删除状态目录内的死信文件，文件名限哈希，不触碰项目源码",
  },
  "core/src/orchestration/goal-dispatch-verdict-journal.ts": {
    tokens: ["rename", "unlink"],
    reason:
      "目标派发裁决日志：临时文件 rename 原子替换 + 超限旧日志清理（只保留有限历史，不删除当前账本）",
  },
  "core/src/orchestration/goal-invariant-archive.ts": {
    tokens: ["rename", "rm", "writeFile"],
    reason:
      "目标不变量归档：快照临时写→rename 发布，归档目录清理仅针对自身生成的临时/过期归档",
  },
  "core/src/orchestration/scoped-settings-store.ts": {
    tokens: ["writeFile", "unlink"],
    reason:
      "GUI-04-02：覆盖前 recovery 历史追加 + 跨进程锁文件 token 校验后释放（只删自己持有的锁；配置写入仍走原子写）",
  },
  "core/src/orchestration/tertiary-lifecycle-hooks.ts": {
    tokens: ["writeFile"],
    reason:
      "三级生命周期钩子：把钩子执行结果写入自身状态文件（不含删除/改名/复制覆盖）",
  },
  "core/src/orchestration/work-window-deferred-mission-store.ts": {
    tokens: ["writeFile", "unlink"],
    reason:
      "GUI-04-06：因休息被挡 mission 的登记文件写入 + rest→working 恢复锁 token 校验后释放（配置/登记写入走原子写）",
  },
  "core/src/toolkit/tool-package-zip-installer.ts": {
    tokens: ["rmSync"],
    reason:
      "工具包 zip 安装：仅清理自己解压出的临时目录（rmSync 递归删临时目录），安装内容经既有校验后原子落位",
  },
  "tui/src/cli/goal-mode-command.ts": {
    tokens: ["writeFile"],
    reason:
      "CLI 目标模式：按用户显式输入创建/更新目标定义文件（单文件写入，不删除/改名/复制覆盖）",
  },
};

export function detectDestructiveFileApiCalls(sourceCode: string): Set<string> {
  const found = new Set<string>();
  for (const match of sourceCode.matchAll(TOKEN_PATTERN)) {
    const capturedToken = match[1];
    if (capturedToken !== undefined) {
      found.add(capturedToken);
    }
  }
  return found;
}

async function collectSourceFiles(): Promise<string[]> {
  const roots = [
    path.join(process.cwd(), "packages", "core", "src"),
    path.join(process.cwd(), "packages", "tui", "src"),
  ];
  const files: string[] = [];
  for (const root of roots) {
    const entries = await fs.readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        files.push(...(await collectUnder(root, entry.name)));
      } else if (entry.name.endsWith(".ts")) {
        files.push(path.join(root, entry.name));
      }
    }
  }
  return files;
}

async function collectUnder(root: string, relativeDirectory: string): Promise<string[]> {
  const files: string[] = [];
  const directoryPath = path.join(root, relativeDirectory);
  const entries = await fs.readdir(directoryPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(directoryPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectUnder(root, `${relativeDirectory}/${entry.name}`)));
    } else if (entry.name.endsWith(".ts")) {
      files.push(fullPath);
    }
  }
  return files;
}

describe("破坏性文件 API 静态架构守卫（T12-05）", () => {
  it("扫描器能捕获新引入的违规调用（rmSync/unlink/writeFile 覆盖）", () => {
    const dirtySource =
      "import { rmSync } from 'node:fs';\nrmSync('/tmp/x');\nawait fs.unlink('/tmp/y');\nawait fs.writeFile('/tmp/z', 'x');\n";
    const found = detectDestructiveFileApiCalls(dirtySource);
    expect(found.has("rmSync")).toBe(true);
    expect(found.has("unlink")).toBe(true);
    expect(found.has("writeFile")).toBe(true);
    const cleanLocalFunctionSource =
      "function truncate(text: string) { return text.slice(0, 100); }";
    expect(detectDestructiveFileApiCalls(cleanLocalFunctionSource).size).toBe(0);
  });

  it("全部生产源码的破坏性调用都落在带理由的白名单模块内，且未使用超集令牌", async () => {
    const sourceFiles = await collectSourceFiles();
    const violations: string[] = [];
    for (const sourceFile of sourceFiles) {
      const relativePath = sourceFile.replace(path.join(process.cwd(), "packages") + path.sep, "").split(path.sep).join("/");
      const foundTokens = detectDestructiveFileApiCalls(
        await fs.readFile(sourceFile, "utf8"),
      );
      if (foundTokens.size === 0) {
        continue;
      }
      const allowEntry = ALLOWED_MODULES[relativePath];
      if (allowEntry === undefined) {
        violations.push(
          `${relativePath}: 不在白名单却使用破坏性 API ${[...foundTokens].join(",")}`,
        );
        continue;
      }
      const allowedSet = new Set(allowEntry.tokens);
      const unexpected = [...foundTokens].filter((token) => !allowedSet.has(token));
      if (unexpected.length > 0) {
        violations.push(
          `${relativePath}: 使用白名单外的令牌 ${unexpected.join(",")}（允许: ${[...allowedSet].join(",")}）`,
        );
      }
    }
    expect(violations).toEqual([]);
  }, 60_000);
});
