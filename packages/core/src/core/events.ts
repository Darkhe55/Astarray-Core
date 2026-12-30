/**
 * Agent 运行事件流（AgentRuntime.run 的产出）。
 * UI 与 headless CLI 消费同一事件流；领域层不依赖 UI。
 */

export type AgentEvent =
  | {
      kind: "runStarted";
      agentId: string;
      missionId: string | null;
      startedAtIso: string;
    }
  | {
      kind: "textDelta";
      deltaText: string;
    }
  | {
      /** 2026-12-02：Provider 的推理/思考增量（与最终回复分开记录）。 */
      kind: "reasoningDelta";
      deltaText: string;
    }
  | {
      kind: "toolCallRequested";
      callId: string;
      toolName: string;
      argumentsJson: string;
      /** 可选：模型/适配器给出的该工具预计耗时（毫秒）。 */
      estimatedDurationMilliseconds?: number;
      /** 可选：本调用依赖的同轮其他调用（callId）；依赖失败则本调用不执行。 */
      dependsOn?: string[];
      /** 可选：输入自动导入——把同轮 callId 的输出注入本调用参数。 */
      inputFrom?: {
        callId: string;
        parameter: string;
        path?: string;
      };
    }
  | {
      kind: "toolCallFinished";
      callId: string;
      result: "success" | "error";
      outputSummary: string;
      /** 工具入参原文 JSON（供完成一致性门禁提取委派目标等事实字段）。 */
      argumentsJson?: string;
      /** 未截断的工具输出原文（成功为 outputText，失败为 errorMessage）。 */
      outputText?: string;
      /** 工具执行失败时的稳定错误码（如 permission-ask-pending）。 */
      errorCode?: string;
    }
  | {
      kind: "statusChanged";
      agentId: string;
      previousStatus: "idle" | "busy" | "blocked";
      nextStatus: "idle" | "busy" | "blocked";
    }
  | {
      kind: "runFinished";
      agentId: string;
      reason:
        | "success"
        | "tool-calls"
        | "tool-failure-threshold"
        | "ambiguous"
        | "max-iterations"
        | "cancelled"
        | "error";
      detail: string;
    }
  | {
      kind: "errorOccurred";
      errorCode: string;
      errorMessage: string;
    };
