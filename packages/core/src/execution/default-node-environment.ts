import { existsSync } from "node:fs";
import path from "node:path";

import type { RegisterExecutionEnvironmentInput } from "./execution-contract.js";

/** 宿主默认装配的受控 Node 环境标识（模型优先使用，不再猜 default/nodejs/sandbox）。 */
export const DEFAULT_NODE_ENVIRONMENT_IDENTIFIER = "node";

export interface NodeToolchainExecutables {
  readonly executables: Record<string, string>;
  readonly argumentPrefixes: Record<string, string[]>;
}

/**
 * 解析宿主 Node 工具链的真实二进制路径（模型永远看不到，只在登记策略内）。
 * `npm` 统一走 `node <npm-cli.js>`（绝对入口前缀），避免 Windows `.cmd` 批处理无法被 CreateProcess 直接执行。
 */
export function resolveNodeToolchainExecutables(): NodeToolchainExecutables {
  const nodePath = process.execPath;
  const nodeDir = path.dirname(nodePath);
  const npmCliCandidates = [
    path.join(nodeDir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.resolve(nodeDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  const executables: Record<string, string> = { node: nodePath };
  const argumentPrefixes: Record<string, string[]> = {};
  const npmCliPath = npmCliCandidates.find((candidate) => existsSync(candidate));
  if (npmCliPath !== undefined) {
    executables["npm"] = nodePath;
    argumentPrefixes["npm"] = [npmCliPath];
  }
  return { executables, argumentPrefixes };
}

/**
 * 宿主显式装配的标准受控 Node 环境登记输入（不是 Agent 临时创建）：
 * - 工作目录：项目相对根及其子目录（`"."`），后端实际 cwd 由宿主 workspaceRootPath 解析；
 * - 资源限额：CPU/超时上限、512MiB 内存、8 进程、256MiB 磁盘；
 * - 网络：关闭（与首版网络禁用语义一致）；
 * - 可执行标识：`node`（必有）与 `npm`（宿主存在 npm-cli.js 时，前缀固定为 npm-cli.js）。
 */
export function createDefaultNodeEnvironmentRegistration(input?: {
  readonly environmentIdentifier?: string;
}): RegisterExecutionEnvironmentInput {
  const { executables, argumentPrefixes } = resolveNodeToolchainExecutables();
  return {
    environmentIdentifier: input?.environmentIdentifier ?? DEFAULT_NODE_ENVIRONMENT_IDENTIFIER,
    toolchainVersion: `host-node-${process.versions.node}`,
    executableIdentifiers: executables,
    ...(Object.keys(argumentPrefixes).length > 0
      ? { executableArgumentPrefixes: argumentPrefixes }
      : {}),
    allowedInputProjectRelativePrefixes: ["."],
    allowedOutputProjectRelativePrefixes: ["."],
    resourcePolicy: {
      maximumCpuMilliseconds: 120_000,
      maximumMemoryBytes: 512 * 1024 * 1024,
      maximumProcessCount: 8,
      maximumDiskBytes: 256 * 1024 * 1024,
    },
    isNetworkAllowed: false,
  };
}

const NODE_DANGEROUS_EXACT_FLAGS = new Set([
  "-e",
  "--eval",
  "--print",
  "-p",
  "-r",
  "--require",
  "--import",
  "--loader",
  "--experimental-loader",
]);

const NPM_ALLOWED_SUBCOMMANDS = new Set([
  "run",
  "run-script",
  "test",
  "t",
  "ls",
  "list",
  "pack",
  "--version",
  "-v",
  "help",
]);

function isSafeProjectScriptPath(value: string | undefined): value is string {
  if (typeof value !== "string" || value.trim() === "" || value.startsWith("-")) return false;
  if (!/\.(?:cjs|mjs|js)$/u.test(value)) return false;
  if (value.startsWith("/") || value.startsWith("\\") || /^[a-zA-Z]:/u.test(value)) return false;
  return !value.split(/[\\/]/u).includes("..");
}

/**
 * 默认 `node` 环境的参数白名单（返回非 null 为拒绝原因）。
 * 非默认环境或其他可执行标识返回 null（不约束宿主自定义环境）。
 */
export function validateNodeEnvironmentArguments(input: {
  readonly environmentIdentifier: string;
  readonly executableIdentifier: string;
  readonly arguments: readonly string[];
}): string | null {
  if (input.environmentIdentifier !== DEFAULT_NODE_ENVIRONMENT_IDENTIFIER) return null;
  const args = input.arguments;
  if (input.executableIdentifier === "npm") {
    for (const arg of args) {
      const lower = arg.toLowerCase();
      if (
        lower === "-g" ||
        lower === "--global" ||
        lower.startsWith("--global=") ||
        lower === "--prefix" ||
        lower.startsWith("--prefix=") ||
        lower === "--location=global"
      ) {
        return `npm 参数白名单拒绝全局/--prefix 逃逸形态：${arg}`;
      }
    }
    const subcommand = args[0];
    if (typeof subcommand !== "string" || !NPM_ALLOWED_SUBCOMMANDS.has(subcommand)) {
      return `npm 子命令不在安全白名单（run/run-script/test/t/ls/list/pack/--version/help）：${String(subcommand)}`;
    }
    if (subcommand === "run" || subcommand === "run-script") {
      const scriptName = args[1];
      if (
        typeof scriptName !== "string" ||
        !/^[A-Za-z0-9:_-]+$/u.test(scriptName) ||
        scriptName.startsWith("-")
      ) {
        return `npm run 缺少合法脚本名（仅允许字母数字、:、_、-）：${String(scriptName)}`;
      }
    }
    return null;
  }

  if (input.executableIdentifier !== "node") return null;
  if (args.length === 0) {
    return "node 禁止无参数进入交互 REPL：请传 --version 或项目内 .js/.mjs/.cjs 脚本路径";
  }
  if ((args[0] === "--version" || args[0] === "-v") && args.length === 1) {
    return null;
  }
  for (const arg of args) {
    if (
      NODE_DANGEROUS_EXACT_FLAGS.has(arg) ||
      arg.startsWith("--inspect") ||
      arg.startsWith("--eval=") ||
      arg.startsWith("--require=") ||
      arg.startsWith("--import=")
    ) {
      return `node 参数白名单拒绝危险标志：${arg}`;
    }
  }
  if (args[0] === "--test") {
    for (const extra of args.slice(1)) {
      if (!isSafeProjectScriptPath(extra)) {
        return `node --test 仅接受项目相对 .js/.mjs/.cjs 测试脚本路径：${String(extra)}`;
      }
    }
    return null;
  }
  const scriptCandidate = args[0] === "--check" || args[0] === "-c" ? args[1] : args[0];
  if (!isSafeProjectScriptPath(scriptCandidate)) {
    return `node 仅允许 --version、--test 或项目相对 .js/.mjs/.cjs 脚本（拒绝 eval/绝对路径/越界路径）：${String(scriptCandidate)}`;
  }
  return null;
}
