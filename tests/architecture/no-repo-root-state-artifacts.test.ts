/**
 * 仓库根不得出现测试运行产生的状态目录（2026-12-11 修正）。
 *
 * 背景：历史上 `d336a3a8` / `411224b8` 把测试运行残留的
 * `instruction-window/instruction-window.json` 与
 * `undefined/parameter-authorization-settings.json` 带进了仓库。
 * 这类文件是测试把"仓库根"当状态目录写出的产物，不是正式代码。
 *
 * 防线：测试默认状态目录必须指向临时目录；已知残留目录一旦重新出现，
 * 本守卫立即变红（反例：任何在仓库根写状态目录的行为）。
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const KNOWN_TEST_ARTIFACT_DIRECTORIES = ["instruction-window", "undefined"];

describe("仓库根测试残留守卫", () => {
  it("已知测试残留目录不存在于仓库根", () => {
    for (const directoryName of KNOWN_TEST_ARTIFACT_DIRECTORIES) {
      const candidate = path.join(repositoryRoot, directoryName);
      expect(
        existsSync(candidate),
        `仓库根出现了测试残留目录：${directoryName}/（状态目录应指向临时目录）`,
      ).toBe(false);
    }
  });
});
