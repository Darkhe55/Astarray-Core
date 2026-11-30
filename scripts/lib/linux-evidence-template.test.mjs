/**
 * P9（2026-11-30，NEXT60 R43）：Linux 证据模板反例。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildLinuxEvidenceTemplate,
  findMissingEvidenceSections,
  LINUX_EVIDENCE_REQUIRED_SECTIONS,
} from "./linux-evidence-template.mjs";

describe("Linux 证据模板", () => {
  it("① 生成模板含全部必填小节与源提交", () => {
    const template = buildLinuxEvidenceTemplate({ dateIso: "2026-11-30", sourceSha: "abc123" });
    assert.deepEqual(findMissingEvidenceSections(template), []);
    assert.match(template, /abc123/);
    assert.match(template, /pass 71 \/ fail 0/);
  });

  it("② 反例：删掉任一小节 ⇒ 必须报缺失（不是恒绿）", () => {
    const template = buildLinuxEvidenceTemplate({ dateIso: "2026-11-30", sourceSha: "abc123" });
    const broken = template.replace("## 3. 覆盖率", "## 覆盖率");
    assert.deepEqual(findMissingEvidenceSections(broken), ["## 3. 覆盖率"]);
  });

  it("③ 必填小节数量固定为 5（结构变更需显式同步）", () => {
    assert.equal(LINUX_EVIDENCE_REQUIRED_SECTIONS.length, 5);
  });
});
