/**
 * 跨项目访问目标守卫（2026-12-30，从 cross-project-authorization-store.ts 拆出）。
 *
 * 授权范围与真实访问对象绑定：真实访问路径必须正是"项目根 + 声明路径"解析出的对象，且落在授权范围前缀内；
 * 缺根/缺绝对路径/逃出项目根一律 fail-closed 拒绝。函数行为逐字保留。
 * cross-project-authorization-store.ts 继续重导出 assertCrossProjectAccessTargetIsAuthorized，既有导入路径不变。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

export async function assertAccessTargetMatchesDeclaredResource(input: {
  projectRootPath: string | undefined;
  relativeResourcePath: string;
  absoluteResourcePath: string | undefined;
  /**
   * 授权范围前缀（相对项目根）。给出时**额外**要求真实访问对象落在这些范围内。
   *
   * 为什么必须校验它（2026-10-13 实测教训）：只比较"真实对象 vs 声明路径解析结果"时，
   * 若声明路径本身含 `..`（如 `docs/../sibling.md`），两者会**同时**指向那个越界文件，
   * 于是比较"通过"——而该文件其实在授权范围 `docs/` **之外**。
   * 范围前缀是**授权**给的，必须按同一个根解析后一并校验。
   */
  scopePathPrefixes?: string[];
  label: string;
}): Promise<
  { isAllowed: true; resolvedAbsolutePath: string } | { isAllowed: false; detail: string }
> {
  if (input.projectRootPath === undefined || input.projectRootPath === "") {
    return {
      isAllowed: false,
      detail:
        `${input.label}缺少项目根（projectRootPath）：无法证明真实访问对象与授权范围是同一个文件，` +
        "已 fail-closed 拒绝（不触达资源）",
    };
  }
  if (input.absoluteResourcePath === undefined || input.absoluteResourcePath === "") {
    return {
      isAllowed: false,
      detail: `${input.label}缺少绝对路径：无法真实访问（不伪装已执行）`,
    };
  }

  // 项目根可能尚不存在（导入会新建目标项目根）：用"最近存在祖先"解析，避免误拒正常导入。
  const canonicalProjectRootPath = await resolveCanonicalPathWithNearestExistingAncestor(
    input.projectRootPath,
  );
  if (canonicalProjectRootPath === null) {
    return {
      isAllowed: false,
      detail: `${input.label}项目根不可解析：${input.projectRootPath}`,
    };
  }

  const expectedAbsolutePath = path.resolve(canonicalProjectRootPath, input.relativeResourcePath);
  if (!isPathWithinDirectory(canonicalProjectRootPath, expectedAbsolutePath)) {
    return {
      isAllowed: false,
      detail:
        `${input.label}声明路径逃出项目根（path-escape-attempt）：` +
        `${input.relativeResourcePath} → ${expectedAbsolutePath}`,
    };
  }

  const canonicalActualPath = path.resolve(input.absoluteResourcePath);

  /**
   * 顺序很关键（2026-10-13 实测）：**先**用词法（不触盘）校验"真实访问对象是否落在
   * 授权范围内"，**再**做容忍符号链接的 realpath 比对。否则在比对那一步会 realpath
   * 到那个越界文件本身（即"为了拒绝而先读它"），构成 TOCTOU 式越界触达。
   */
  const scopePathPrefixes = input.scopePathPrefixes ?? [];
  if (scopePathPrefixes.length > 0) {
    const isWithinSomeAuthorizedScope = scopePathPrefixes.some((prefix) => {
      const scopeAbsolutePath = path.resolve(canonicalProjectRootPath, prefix.replace(/\/$/, ""));
      return isPathWithinDirectory(scopeAbsolutePath, canonicalActualPath);
    });
    if (!isWithinSomeAuthorizedScope) {
      return {
        isAllowed: false,
        detail:
          `${input.label}真实访问对象不在授权范围内（access-target-outside-scope）：` +
          `${canonicalActualPath}（授权范围 ${scopePathPrefixes.join(", ")}）`,
      };
    }
  }

  // 词法一致即可放行（调用方通常正是这样构造的）；
  // 否则再用 realpath 比对一次，容忍项目根或目标为符号链接的情形。
  if (canonicalActualPath !== expectedAbsolutePath) {
    let realExpectedPath: string | null;
    try {
      realExpectedPath = await fs.realpath(expectedAbsolutePath);
    } catch {
      /**
       * 被声明路径解析出的文件**尚不存在**是正常情况（副本导入的目标本来就要新建）。
       * 此时不能仅因"realpath 失败"就拒绝；改做"完整规范路径"比对（见下）。
       */
      realExpectedPath = null;
    }

    if (realExpectedPath === null) {
      const expectedParentPath = path.dirname(expectedAbsolutePath);
      // 父目录也可能尚不存在（导入会新建）：同样用"最近存在祖先"解析。
      const realExpectedParentPath =
        await resolveCanonicalPathWithNearestExistingAncestor(expectedParentPath);
      if (realExpectedParentPath === null) {
        return {
          isAllowed: false,
          detail: `${input.label}被声明路径不可解析：${expectedParentPath}`,
        };
      }
      /**
       * 关键（2026-10-13 实测）：目标尚不存在时，**不能只比父目录** ——
       * 同一目录下的**另一个文件名**（如声明 docs/copy.md 却写 docs/other.md）
       * 父目录完全相同，只比父目录会放行，等于漏掉"目标被换名"这一类越权。
       * 故比较**完整规范路径**：实际路径按"最近存在祖先"规范化后，必须等于
       * "规范父目录 + 声明文件名"。
       */
      const canonicalizedActualPath =
        (await resolveCanonicalPathWithNearestExistingAncestor(canonicalActualPath)) ??
        canonicalActualPath;
      const expectedCanonicalTargetPath = path.join(
        realExpectedParentPath,
        path.basename(expectedAbsolutePath),
      );
      if (canonicalizedActualPath !== expectedCanonicalTargetPath) {
        return {
          isAllowed: false,
          detail:
            `${input.label}真实访问对象与被授权对象不是同一个文件（access-target-mismatch）：` +
            `声明 ${input.relativeResourcePath} ⇒ ${expectedCanonicalTargetPath}，实际 ${canonicalizedActualPath}`,
        };
      }
      return { isAllowed: true, resolvedAbsolutePath: canonicalizedActualPath };
    }

    let realActualPath: string;
    try {
      realActualPath = await fs.realpath(canonicalActualPath);
    } catch {
      return {
        isAllowed: false,
        detail: `${input.label}真实访问对象不存在：${canonicalActualPath}`,
      };
    }
    if (realActualPath !== realExpectedPath) {
      return {
        isAllowed: false,
        detail:
          `${input.label}真实访问对象与被授权对象不是同一个文件（access-target-mismatch）：` +
          `声明 ${input.relativeResourcePath} ⇒ ${expectedAbsolutePath}，实际 ${canonicalActualPath}`,
      };
    }
  }

  return { isAllowed: true, resolvedAbsolutePath: canonicalActualPath };
}

export function isPathWithinDirectory(directoryPath: string, candidatePath: string): boolean {
  const relativePath = path.relative(directoryPath, candidatePath);
  return (
    relativePath === "" ||
    (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))
  );
}

export async function resolveCanonicalPathWithNearestExistingAncestor(
  targetPath: string,
): Promise<string | null> {
  const pendingSegments: string[] = [];
  let currentPath = path.resolve(targetPath);
  for (;;) {
    try {
      const canonicalAncestorPath = await fs.realpath(currentPath);
      return path.join(canonicalAncestorPath, ...pendingSegments.reverse());
    } catch {
      const parentPath = path.dirname(currentPath);
      if (parentPath === currentPath) {
        return null;
      }
      pendingSegments.push(path.basename(currentPath));
      currentPath = parentPath;
    }
  }
}

export async function assertCrossProjectAccessTargetIsAuthorized(input: {
  projectRootPath: string | undefined;
  relativeResourcePath: string;
  absoluteResourcePath: string | undefined;
  scopePathPrefixes?: string[];
  label?: string;
}): Promise<
  { isAllowed: true; resolvedAbsolutePath: string } | { isAllowed: false; detail: string }
> {
  return assertAccessTargetMatchesDeclaredResource({
    projectRootPath: input.projectRootPath,
    relativeResourcePath: input.relativeResourcePath,
    absoluteResourcePath: input.absoluteResourcePath,
    scopePathPrefixes: input.scopePathPrefixes,
    label: input.label ?? "跨项目访问：",
  });
}
