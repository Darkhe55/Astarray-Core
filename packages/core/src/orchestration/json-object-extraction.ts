/**
 * 从首个 "{" 起做字符串/转义/花括号深度感知扫描，返回第一个完整配平的对象子串。
 * 字符串内部（含 \" 转义引号）的花括号不计深度；未配平或无 "{" 时返回 null。
 */
export function extractFirstJsonObject(text: string): string | null {
  const startIndex = text.indexOf("{");
  if (startIndex < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = startIndex; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(startIndex, index + 1);
      }
    }
  }
  return null;
}
