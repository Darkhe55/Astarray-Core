/**
 * 2026-12-03（T4）：把分层授权执行器接到沙箱命令端口。
 *
 * 端口由装配层提供（弱档/强档/安装环境）；这里只做命令透传与回执字段映射。
 */
import type {
  TieredCommandRunner,
  TieredCommandRunnerResult,
} from "./tiered-authorization-executor.js";
import type { ExecutionAuthorizationRequest } from "./tiered-authorization.js";

export interface TieredSandboxCommandPort {
  execute(input: {
    readonly command: string;
    readonly workingDirectory: string;
    readonly timeoutMilliseconds: number;
  }): Promise<{
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
    readonly artifacts?: ReadonlyArray<string>;
    readonly evidence?: ReadonlyArray<string>;
  }>;
}

export class TieredSandboxCommandRunner implements TieredCommandRunner {
  private readonly port: TieredSandboxCommandPort;
  private readonly workingDirectory: string;
  private readonly timeoutMilliseconds: number;

  constructor(input: {
    readonly port: TieredSandboxCommandPort;
    readonly workingDirectory: string;
    readonly timeoutMilliseconds?: number;
  }) {
    this.port = input.port;
    this.workingDirectory = input.workingDirectory;
    this.timeoutMilliseconds = input.timeoutMilliseconds ?? 300_000;
  }

  async run(input: {
    readonly command: string;
    readonly commandIndex: number;
    readonly request: ExecutionAuthorizationRequest;
  }): Promise<TieredCommandRunnerResult> {
    const result = await this.port.execute({
      command: input.command,
      workingDirectory: this.workingDirectory,
      timeoutMilliseconds: this.timeoutMilliseconds,
    });
    return {
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      ...(result.artifacts === undefined ? {} : { artifacts: result.artifacts }),
      ...(result.evidence === undefined ? {} : { evidence: result.evidence }),
      executedCommand: input.command,
    };
  }
}
