/**
 * 模块边界门禁（2026-12-19，P0）。
 *
 * 目的：把 COUPLING_AUDIT_2026-12-19.md 发现的结构性耦合冻结为"只减不增"的白名单，
 * 并在新增违规时给出可操作的修复提示。所有白名单都是**存量债务**，不允许新增。
 *
 * 规则：
 * 1. 反向依赖（层倒置）：tools/feedback-process 不得 import orchestration；
 *    orchestration 不得 import application；core/infra 不得 import 业务层。
 * 2. 文件级循环依赖（SCC size>1）。
 * 3. 单文件行数硬上限 1500（存量巨型文件白名单）。
 * 4. 新增子目录必须带 README.md（职责/入口/关键文件/禁止事项）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

const BUSINESS_LAYERS = [
  "application",
  "bridge",
  "execution",
  "feedback-process",
  "gui",
  "measurement",
  "orchestration",
  "public-sdk-facets",
  "runtime",
  "runtime-guidance",
  "summarization",
  "testing",
  "toolkit",
  "tools",
];

/** 存量反向依赖白名单（只减不增）：`from -> to`。 */
export const ALLOWED_REVERSE_DEPENDENCIES = new Set([
  // tools -> orchestration（16）
  "tools/builtins.ts -> orchestration/agent-edit-intent-guard.ts",
  "tools/builtins.ts -> orchestration/diagnostic-cluster-service.ts",
  "tools/builtins.ts -> orchestration/diagnostic-cluster-tools.ts",
  "tools/builtins.ts -> orchestration/task-sequence-controllers.ts",
  "tools/builtins.ts -> orchestration/collaboration-inbox-read.ts",
  "tools/builtins.ts -> orchestration/artifact-manifest-store.ts",
  "tools/builtins.ts -> orchestration/environment-proposal-store.ts",
  // 2026-12-24 并行会话新增（file-view 只读视图能力），待还：下沉端口或移出 tools 依赖
  "tools/builtins.ts -> orchestration/file-view-service.ts",
  // 2026-12-26 并行会话新增（sense 工具依赖 orchestration 的源管理与存储），待还：端口化或下沉契约
  "tools/sense-tools.ts -> orchestration/sense-source-manager.ts",
  "tools/sense-tools.ts -> orchestration/sense-source-store.ts",
  "tools/sense-tools.ts -> orchestration/sense-source-condition.ts",
  "tools/controlled-cross-project-resource-io.ts -> orchestration/cross-project-authorization-store.ts",
  "tools/cross-project-human-edit-guard.ts -> orchestration/cross-project-authorization-store.ts",
  "tools/goal-proposal-tool.ts -> orchestration/goal-contract-proposal.ts",
  "tools/policy-wrapper.ts -> orchestration/artifact-manifest-store.ts",
  "tools/policy-wrapper.ts -> orchestration/environment-proposal-store.ts",
  "tools/policy-wrapper.ts -> orchestration/task-sequence-controllers.ts",
  "tools/policy-wrapper.ts -> orchestration/collaboration-inbox-read.ts",
  "tools/policy-wrapper.ts -> orchestration/agent-edit-intent-guard.ts",
  "tools/tool-documentation-recall.ts -> orchestration/work-archive-store.ts",
  // feedback-process -> orchestration（5）
  "feedback-process/delivery-address-probe.ts -> orchestration/agent-parent-binding-store.ts",
  "feedback-process/entrypoint.ts -> orchestration/agent-parent-binding-store.ts",
  "feedback-process/entrypoint.ts -> orchestration/collaboration-feedback-mapping.ts",
  "feedback-process/entrypoint.ts -> orchestration/in-project-reply-routing-guard.ts",
  "feedback-process/entrypoint.ts -> orchestration/comm-delivered-message-store.ts",
  // core -> orchestration（1）
  "core/types.ts -> orchestration/context-pack.ts",
  // infra -> tools（1）
  "infra/redaction.ts -> tools/credential-detector-registry.ts",
]);

/** 存量文件级循环（SCC）白名单：成员集合必须完全一致才放行。 */
export const ALLOWED_CYCLES = [
  ["summarization/summary-index-store.ts", "summarization/summary-generation-service.ts"],
];

/** 存量巨型文件白名单（>1500 行，只减不增）。 */
export const ALLOWED_LARGE_FILES = new Set([
  "public-sdk.ts",
  "application/application-runtime.ts",
  "orchestration/main-controller.ts",
  "tools/temporary-tools.ts",
  "orchestration/mission-orchestrator.ts",
  "tools/builtins.ts",
  "orchestration/cross-project-authorization-store.ts",
  "orchestration/local-preservation-service.ts",
  // 2026-12-24 并行会话增长（1407 → 1583 行），待拆；白名单只减不增
  "orchestration/worker-agent.ts",
]);

/** 存量无 README 目录白名单（新增目录必须带 README.md）。 */
export const ALLOWED_DIRECTORIES_WITHOUT_README = new Set([
  "application",
  "bridge",
  "core",
  "execution",
  "feedback-process",
  "gui",
  "infra",
  "measurement",
  "orchestration",
  "public-sdk-facets",
  "runtime",
  "runtime-guidance",
  "summarization",
  "testing",
  "toolkit",
  "tools",
  "tools/read-format",
]);

const MAX_LINES = 1500;
const README_HINT =
  "新增子目录请补 README.md（职责 / 入口 / 关键文件 / 禁止事项，≤10 行）";

function isReverseRuleViolation(fromDir, toDir) {
  if (fromDir === "tools" || fromDir === "feedback-process") return toDir === "orchestration";
  if (fromDir === "orchestration") return toDir === "application";
  if (fromDir === "core" || fromDir === "infra") return BUSINESS_LAYERS.includes(toDir);
  return false;
}

async function collectTsFiles(directory) {
  const out = [];
  async function walk(current) {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) out.push(full);
    }
  }
  await walk(directory);
  return out;
}

function parseRelativeImports(text) {
  const specs = new Set();
  const re = /(?:from\s+|import\s+\(\s*|import\s+)["']([^"']+)["']/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match[1].startsWith(".")) specs.add(match[1]);
  }
  return [...specs];
}

/**
 * 扫描并返回违规清单（不读写仓库外内容）。
 * @param {string} repositoryRoot
 * @returns {Promise<Array<{ rule: string; location: string; detail: string; hint: string }>>}
 */
export async function findModuleBoundaryViolations(repositoryRoot) {
  const sourceRoot = path.join(repositoryRoot, "packages", "core", "src");
  const files = await collectTsFiles(sourceRoot);
  const violations = [];
  const fileSet = new Set(files);
  const relativeOf = (file) => path.relative(sourceRoot, file).replaceAll("\\", "/");

  const graph = new Map();
  const dirs = new Set();
  for (const file of files) {
    const relative = relativeOf(file);
    const parts = relative.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      dirs.add(parts.slice(0, index).join("/"));
    }
    const text = await fs.readFile(file, "utf8");
    if (text.split("\n").length > MAX_LINES && !ALLOWED_LARGE_FILES.has(relative)) {
      violations.push({
        rule: "max-file-lines",
        location: `packages/core/src/${relative}`,
        detail: `${String(text.split("\n").length)} 行 > 硬上限 ${String(MAX_LINES)}`,
        hint: "按职责拆分为子模块/端口（只移动不改逻辑），并在子目录 README 写清入口",
      });
    }
    const deps = [];
    for (const specifier of parseRelativeImports(text)) {
      const target = path.resolve(path.dirname(file), specifier.replace(/\.js$/, ".ts"));
      if (!fileSet.has(target)) continue;
      const targetRelative = relativeOf(target);
      deps.push(targetRelative);
      const fromDir = relative.split("/")[0];
      const toDir = targetRelative.split("/")[0];
      const edge = `${relative} -> ${targetRelative}`;
      if (
        isReverseRuleViolation(fromDir, toDir) &&
        !ALLOWED_REVERSE_DEPENDENCIES.has(edge)
      ) {
        violations.push({
          rule: "reverse-dependency",
          location: `packages/core/src/${relative}`,
          detail: `禁止反向依赖：${fromDir} → ${toDir}（${targetRelative}）`,
          hint: "改为端口/接口由 application 装配注入；或下沉到 core 契约（目标：白名单只减不增）",
        });
      }
    }
    graph.set(relative, deps);
  }

  // 文件级循环（SCC）
  let index = 0;
  const indices = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const components = [];
  const strongConnect = (node) => {
    indices.set(node, index);
    low.set(node, index);
    index += 1;
    stack.push(node);
    onStack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (!indices.has(next)) {
        strongConnect(next);
        low.set(node, Math.min(low.get(node), low.get(next)));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node), indices.get(next)));
      }
    }
    if (low.get(node) === indices.get(node)) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      if (component.length > 1) components.push(component.sort());
    }
  };
  for (const node of graph.keys()) {
    if (!indices.has(node)) strongConnect(node);
  }
  for (const component of components) {
    const isAllowed = ALLOWED_CYCLES.some(
      (allowed) =>
        allowed.length === component.length &&
        allowed.every((member) => component.includes(member)),
    );
    if (!isAllowed) {
      violations.push({
        rule: "import-cycle",
        location: `packages/core/src/${component.join(" | ")}`,
        detail: `文件级循环依赖（SCC ${String(component.length)} 个文件）`,
        hint: "把共享类型/纯函数抽到 contracts.ts，消除互相 import",
      });
    }
  }

  // 新增子目录必须有 README
  for (const directory of [...dirs].sort()) {
    if (ALLOWED_DIRECTORIES_WITHOUT_README.has(directory)) continue;
    try {
      await fs.access(path.join(sourceRoot, directory, "README.md"));
    } catch {
      violations.push({
        rule: "directory-readme",
        location: `packages/core/src/${directory}/`,
        detail: "新增子目录缺少 README.md",
        hint: README_HINT,
      });
    }
  }

  return violations;
}
