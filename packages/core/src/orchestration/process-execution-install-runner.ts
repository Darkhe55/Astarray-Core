/**
 * 2026-12-03（C4）：把已批准的安装命令交给受控执行控制器。
 *
 * 仍然只负责“执行 Agent 批准过的命令”；不推荐包，不判断版本。
 */
import type { ProcessExecutionOwnership } from "../execution/execution-contract.js";
import type { ProcessExecutionController } from "../execution/process-execution-controller.js";
import type { EnvironmentInstallRunner } from "./environment-installation-executor.js";

export class ProcessExecutionInstallRunner implements EnvironmentInstallRunner {
  private readonly controller: ProcessExecutionController;
  private readonly ownership: ProcessExecutionOwnership;
  private readonly environmentIdentifier: string;
  private readonly executableIdentifier: string;
  private readonly platform: NodeJS.Platform;

  constructor(input: {
    readonly controller: ProcessExecutionController;
    readonly ownership: ProcessExecutionOwnership;
    readonly environmentIdentifier: string;
    readonly executableIdentifier: string;
    readonly platform?: NodeJS.Platform;
  }) {
    this.controller = input.controller;
    this.ownership = input.ownership;
    this.environmentIdentifier = input.environmentIdentifier;
    this.executableIdentifier = input.executableIdentifier;
    this.platform = input.platform ?? process.platform;
  }

  async run(input: {
    readonly command: string;
    readonly workingDirectory: string;
    readonly timeoutMilliseconds: number;
  }): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    if (input.command.trim() === "") {
      throw new Error("安装命令不能为空。");
    }
    const argumentsList =
      this.platform === "win32" ? ["/c", input.command] : ["-c", input.command];
    const started = await this.controller.start({
      ownership: this.ownership,
      request: {
        environmentIdentifier: this.environmentIdentifier,
        executableIdentifier: this.executableIdentifier,
        arguments: argumentsList,
        workingDirectory: input.workingDirectory,
        timeoutMilliseconds: input.timeoutMilliseconds,
      },
    });
    let status = await this.controller.readStatus({
      requestingAgentInstanceIdentifier: this.ownership.agentInstanceIdentifier,
      executionId: started.executionId,
    });
    const deadline = Date.now() + input.timeoutMilliseconds + 5_000;
    while (
      status.status !== "succeeded" &&
      status.status !== "failed" &&
      status.status !== "timed-out" &&
      status.status !== "cancelled" &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      status = await this.controller.readStatus({
        requestingAgentInstanceIdentifier: this.ownership.agentInstanceIdentifier,
        executionId: started.executionId,
      });
    }
    const stdout = await this.controller.readOutput({
      requestingAgentInstanceIdentifier: this.ownership.agentInstanceIdentifier,
      executionId: started.executionId,
      stream: "stdout",
      fromCursorBytes: 0,
    });
    const stderr = await this.controller.readOutput({
      requestingAgentInstanceIdentifier: this.ownership.agentInstanceIdentifier,
      executionId: started.executionId,
      stream: "stderr",
      fromCursorBytes: 0,
    });
    return {
      exitCode: status.exitCode ?? (status.status === "succeeded" ? 0 : 1),
      stdout: stdout.text,
      stderr: stderr.text,
    };
  }
}
