import { describe, expect, it } from "vitest";

import { createRunStreamSink } from "../../../packages/tui/src/cli/run-command.js";

describe("CLI 流式徽标跨 chunk 尾部暂存", () => {
  it("① 占位符被切成三段（含前缀拆开）→ 显示合成完整徽标，留档原样不变", () => {
    const displayed: string[] = [];
    const sink = createRunStreamSink({ writeDisplayText: (text) => displayed.push(text) });
    const parts = ["密钥 ", "[[SEC", "RET:file:private-key:", "1]", "]", " 已打码"];
    for (const part of parts) sink.append(part);

    expect(displayed.join("")).toBe("密钥 ⟨file:private-key:1⟩ 已打码");
    expect(sink.answerChunks.join("")).toBe(parts.join(""));
    expect(sink.answerChunks.join("")).toContain("[[SECRET:file:private-key:1]]");
  });

  it("② 残缺或不闭合尾巴不丢字：flush 幂等冲刷，且冲刷后不影响下一回合渲染", () => {
    const displayed: string[] = [];
    const sink = createRunStreamSink({ writeDisplayText: (text) => displayed.push(text) });
    sink.append("前文 [[SECRET:api-key");
    sink.flush();
    sink.flush();
    expect(displayed.join("")).toBe("前文 [[SECRET:api-key");

    sink.append("[[SECRET:b:2]]");
    expect(displayed.join("")).toBe("前文 [[SECRET:api-key⟨b:2⟩");

    // 非占位符的 [[（普通文本）不进入长时间暂存，当次即可见。
    const displayed2: string[] = [];
    const sink2 = createRunStreamSink({ writeDisplayText: (text) => displayed2.push(text) });
    sink2.append("普通数组 [[1,2] 文本");
    expect(displayed2.join("")).toBe("普通数组 [[1,2] 文本");
    sink2.flush();
    expect(displayed2.join("")).toBe("普通数组 [[1,2] 文本");
  });
});
