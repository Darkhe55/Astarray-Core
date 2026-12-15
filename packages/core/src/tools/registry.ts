/**
 * 工具注册表（T06）。
 * 主 Agent 只获得预览（名称+摘要）；次级 Agent 获得完整描述；
 * 三级 Agent 只获得任务所需工具子集。
 * shell、删除、安装、发布、付款类工具默认不注册（未注册 = 不可调用）。
 */
import type {
  ToolDescriptor,
  ToolDescriptorPreview,
} from "../core/types.js";
import { DESTRUCTIVE_TOOL_MUTATION_KINDS } from "../core/types.js";
import { PermissionCapabilityCatalog } from "./permission-capability-catalog.js";

export class ToolRegistry {
  private readonly descriptorsByName = new Map<string, ToolDescriptor>();
  /** 不进入主 Agent 预览、但仍可按允许列表执行的工具（如目标提议）。 */
  private readonly previewHiddenToolNames = new Set<string>();
  /**
   * 不进入完整描述面的工具（META-TOOL-01 分期四期：已降级的临时工具）。
   * 降级工具仍注册在案（权限映射/审计不受影响），但从所有描述面隐藏，
   * 调用时由执行层抛出 temp-tool-degraded 并指向替代工具。
   */
  private readonly fullHiddenToolNames = new Set<string>();
  /**
   * 默认不向模型暴露的工具（TOOL-GROUP-01：元工具等"默认非直接调用"类）。
   * 与 fullHidden（事故语义）不同，这是**设计语义**：工具仍注册在案、仍可被
   * 运行时装配层以显式允许列表调用（如程序化路径），但不进任何模型描述面
   * （预览/完整/任务子集），提示词随之天然剔除 —— 工具面增长不再直接转化
   * 为上下文损耗。
   */
  private readonly modelHiddenToolNames = new Set<string>();
  /**
   * 代表元别名（META-TOOL-01 分期二期）：别名 → 代表元工具名。
   * 别名只是指向已注册工具的另一把钥匙：不生成 Descriptor、不进
   * 预览/完整描述面/listRegisteredNames，调用时在包装层解析为代表元，
   * 权限裁决与审计一律以代表元记。
   */
  private readonly aliasesByName = new Map<string, string>();
  /** T06F：权限目录（工具注册校验；未映射工具拒绝注册/执行）。 */
  private readonly capabilityCatalog: PermissionCapabilityCatalog;

  constructor(capabilityCatalog?: PermissionCapabilityCatalog) {
    this.capabilityCatalog = capabilityCatalog ?? new PermissionCapabilityCatalog();
  }

  register(
    descriptor: ToolDescriptor,
    options?: { isHiddenFromPreview?: boolean; isHiddenFromFull?: boolean; isHiddenFromModel?: boolean },
  ): void {
    if (this.descriptorsByName.has(descriptor.name)) {
      throw new Error(`工具重复注册: ${descriptor.name}`);
    }
    // T06F：未映射任何可配置权限的工具拒绝注册（未分类工具拒绝执行）
    this.capabilityCatalog.assertToolMapped(descriptor);
    if (
      DESTRUCTIVE_TOOL_MUTATION_KINDS.includes(
        descriptor.mutationKind as (typeof DESTRUCTIVE_TOOL_MUTATION_KINDS)[number],
      ) &&
      descriptor.mutationKind !== "delete-protected-backup" &&
      descriptor.backupPolicy !== "automatic-preimage"
    ) {
      throw new Error(`破坏性工具未提供自动备份，拒绝注册: ${descriptor.name}`);
    }
    if (
      descriptor.mutationKind === "delete-protected-backup" &&
      descriptor.backupPolicy !== "protected-vault-deletion"
    ) {
      throw new Error(`删除备份工具未使用特权删除策略，拒绝注册: ${descriptor.name}`);
    }
    if (
      descriptor.mutationKind === "delete-protected-backup" &&
      descriptor.authorizationPolicy !== "backup-deletion"
    ) {
      throw new Error(`删除备份工具未使用专用授权策略，拒绝注册: ${descriptor.name}`);
    }
    this.descriptorsByName.set(descriptor.name, descriptor);
    if (options?.isHiddenFromPreview === true) {
      this.previewHiddenToolNames.add(descriptor.name);
    }
    if (options?.isHiddenFromFull === true) {
      this.fullHiddenToolNames.add(descriptor.name);
    }
    if (options?.isHiddenFromModel === true) {
      this.modelHiddenToolNames.add(descriptor.name);
    }
  }

  registerMany(descriptors: ToolDescriptor[]): void {
    for (const descriptor of descriptors) {
      this.register(descriptor);
    }
  }

  /**
   * WEB-SEARCH-01：模型可见性热切换（设置保存后免重启生效）。
   * 只动 modelHidden 集合；注册关系、权限映射、审计均不变。
   * 工具未注册时抛错（fail-closed，不静默当已切换）。
   */
  setHiddenFromModel(toolName: string, isHidden: boolean): void {
    if (!this.descriptorsByName.has(toolName)) {
      throw new Error(`切换模型可见性的工具未注册: ${toolName}`);
    }
    if (isHidden) {
      this.modelHiddenToolNames.add(toolName);
    } else {
      this.modelHiddenToolNames.delete(toolName);
    }
  }

  /** 全部已注册工具名（含预览隐藏工具；不含别名；供设置页/诊断只读查询）。 */
  listRegisteredNames(): string[] {
    return [...this.descriptorsByName.keys()].sort();
  }

  isRegistered(toolName: string): boolean {
    return this.descriptorsByName.has(toolName);
  }

  /**
   * 登记代表元别名。canonicalName 必须已注册；别名不得撞已注册工具名，
   * 重复登记同一映射幂等、改指向即拒（别名归属一旦公开不可漂移）。
   */
  registerAlias(aliasName: string, canonicalName: string): void {
    if (!this.descriptorsByName.has(canonicalName)) {
      throw new Error(`别名指向未注册工具: ${aliasName} -> ${canonicalName}`);
    }
    if (this.descriptorsByName.has(aliasName)) {
      throw new Error(`别名与已注册工具冲突: ${aliasName}`);
    }
    const existing = this.aliasesByName.get(aliasName);
    if (existing !== undefined) {
      if (existing === canonicalName) return;
      throw new Error(`别名重复注册: ${aliasName}（已指向 ${existing}）`);
    }
    this.aliasesByName.set(aliasName, canonicalName);
  }

  /** 别名 → 代表元工具名；非别名返回 undefined。 */
  resolveAlias(toolName: string): string | undefined {
    return this.aliasesByName.get(toolName);
  }

  /** 全部别名映射（只读查询，按别名排序）。 */
  listAliases(): ReadonlyArray<{ aliasName: string; canonicalName: string }> {
    return [...this.aliasesByName.entries()]
      .map(([aliasName, canonicalName]) => ({ aliasName, canonicalName }))
      .sort((entryA, entryB) => (entryA.aliasName < entryB.aliasName ? -1 : 1));
  }

  getDescriptor(toolName: string): ToolDescriptor | undefined {
    return this.descriptorsByName.get(toolName);
  }

  getPreviewDescriptors(): ToolDescriptorPreview[] {
    return [...this.descriptorsByName.values()]
      .filter(
        (descriptor) =>
          !this.previewHiddenToolNames.has(descriptor.name) &&
          !this.fullHiddenToolNames.has(descriptor.name) &&
          !this.modelHiddenToolNames.has(descriptor.name),
      )
      .map((descriptor) => ({
        name: descriptor.name,
        summary: descriptor.summary,
      }));
  }

  getFullDescriptors(): ToolDescriptor[] {
    return [...this.descriptorsByName.values()].filter(
      (descriptor) =>
        !this.fullHiddenToolNames.has(descriptor.name) &&
        !this.modelHiddenToolNames.has(descriptor.name),
    );
  }

  /** 三级 Agent 最小工具集：仅支持该任务类型的工具。 */
  getSubsetForTask(taskType: string): ToolDescriptor[] {
    return [...this.descriptorsByName.values()].filter(
      (descriptor) =>
        descriptor.supportedTaskTypes.includes(taskType) &&
        !this.fullHiddenToolNames.has(descriptor.name) &&
        !this.modelHiddenToolNames.has(descriptor.name),
    );
  }

  /** 估算工具描述注入的 token 数（按 4 字符/token 近似）。 */
  static estimateDescriptorTokenCount(
    descriptors: Array<Pick<ToolDescriptor, "name" | "summary" | "inputSchema">>,
  ): number {
    const serializedLength = descriptors.reduce(
      (totalLength, descriptor) =>
        totalLength +
        descriptor.name.length +
        descriptor.summary.length +
        JSON.stringify(descriptor.inputSchema).length,
      0,
    );
    return Math.ceil(serializedLength / 4);
  }
}
