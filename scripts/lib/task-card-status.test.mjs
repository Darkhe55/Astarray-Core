/**
 * P10（2026-11-30，NEXT60 R31）：任务卡状态解析反例。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { classifyTaskCardStatus, parseTaskCardStatus } from "./task-card-status.mjs";

describe("任务卡状态解析", () => {
  it("① 反引号状态 + 标题", () => {
    const source = `# OBS-01：性能与诊断\n\n日期：2026-10-01。**状态：\`implemented-unverified\`**。\n`;
    assert.deepEqual(parseTaskCardStatus(source), {
      title: "OBS-01：性能与诊断",
      status: "implemented-unverified",
      evidenceLine: "日期：2026-10-01。**状态：`implemented-unverified`**。",
    });
  });

  it("② 无反引号状态 ⇒ 取到中文分号为止", () => {
    const source = `# CARD\n\n状态：in_progress（2026-11-22 对账）；其余 done\n`;
    assert.equal(parseTaskCardStatus(source).status, "in_progress（2026-11-22 对账）");
  });

  it("③ 无状态行 ⇒ status=null（不猜）", () => {
    assert.equal(parseTaskCardStatus("# CARD\n\n正文").status, null);
  });

  it("④ 分类：superseded 优先于 done 子串", () => {
    assert.equal(classifyTaskCardStatus("superseded（GUI 接管）"), "superseded");
    assert.equal(classifyTaskCardStatus("implemented-unverified"), "implemented-unverified");
    assert.equal(classifyTaskCardStatus("in_progress"), "in_progress");
    assert.equal(classifyTaskCardStatus("blocked（平台）"), "blocked");
    assert.equal(classifyTaskCardStatus("done"), "done");
    assert.equal(classifyTaskCardStatus(null), "missing");
    assert.equal(classifyTaskCardStatus("奇怪状态"), "other");
    /** 2026-12-09：pending 独立成桶（此前被归入 other）。 */
    assert.equal(classifyTaskCardStatus("pending（待开始）"), "pending");
    assert.equal(classifyTaskCardStatus("pending"), "pending");
    assert.equal(classifyTaskCardStatus("re-verifying"), "other");
  });
});
