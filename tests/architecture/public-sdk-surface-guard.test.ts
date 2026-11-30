/**
 * P2 门面表面守卫（2026-11-30，NEXT60 R19）。
 *
 * 由来：本轮尝试把 `readCrossProjectResource` / `importCrossProjectResource` 迁入 facet 时，
 * 边界标记命中错误，**一次性删掉了大段公开方法**（escalation/applyUserDecision/collaboration 等），
 * 被 typecheck 立刻拦下并已整体回滚。为防同类"拆分丢方法"再次发生，这里加一个**表面守卫**：
 * 关键公开方法名必须存在于门面源码中。
 *
 * 守卫自身也做反例自测：喂入删掉方法的合成源码，必须**报出缺失**（不是恒绿的空壳）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const CRITICAL_PUBLIC_METHODS = [
  "openEscalation",
  "handleEscalation",
  "queryEscalation",
  "applyUserDecision",
  "submitDecisionSummary",
  "sendCollaborationRequest",
  "grantCrossProjectAuthorizationForAcceptance",
  "listCrossProjectAuthorizations",
  "listCrossProjectCopyReceipts",
  "readCrossProjectResource",
  "importCrossProjectResource",
  "applyChatSettingChange",
] as const;

/** 纯函数：返回源码中缺失的关键方法名（空数组 = 全部存在）。 */
function findMissingFacadeMethods(
  source: string,
  methodNames: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return methodNames.filter((name) => !new RegExp(`\\b${name}\\s*\\(`).test(source));
}

describe("P2 门面表面守卫", () => {
  it("① 当前 public-sdk.ts 含全部关键公开方法（拆分不得丢方法）", async () => {
    const facadePath = path.join(
      process.cwd(),
      "packages",
      "core",
      "src",
      "public-sdk.ts",
    );
    const source = await fs.readFile(facadePath, "utf8");
    expect(findMissingFacadeMethods(source, CRITICAL_PUBLIC_METHODS)).toEqual([]);
  });

  it("② 守卫自测：合成源码删掉方法 ⇒ 必须报缺失（不是恒绿）", () => {
    const full = CRITICAL_PUBLIC_METHODS.map((name) => `async ${name}(input: unknown) {}`).join("\n");
    expect(findMissingFacadeMethods(full, CRITICAL_PUBLIC_METHODS)).toEqual([]);
    const broken = full.replace(/async applyUserDecision\(input: unknown\) \{\}\n/, "");
    expect(findMissingFacadeMethods(broken, CRITICAL_PUBLIC_METHODS)).toEqual(["applyUserDecision"]);
  });
});
