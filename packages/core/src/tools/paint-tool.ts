/**
 * PAINT-01（实验「图像合成与作画」）：paintCompose 工具描述符与执行器。
 *
 * 一个工具、九个 action：
 * - renderVector：受限 JSON 场景 → SVG（排他新建到工作区）
 * - createCanvas / putTile / putStroke / inspect / finalize：像素块作画
 *   （画布中间态存软件自有目录 stateDirectory/paint-canvases，不占项目空间；
 *    finalize 才把合成 PNG 排他新建到工作区）
 * - listStrokeParts / listStrokes：笔触部件与样式目录（skill 默认从这里取部件组合）
 * - loadExternalStroke：组合不出来的笔触，用外部完全定义（alpha 矩阵）登记兜底
 *
 * 安全：所有写工作区一律 WorkspaceBoundary 解析 + `wx` 排他新建（不覆盖）；
 * 画布 ID 白名单字符；输入全部 fail-closed 校验。
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { DomainError, SideEffectNoneError } from "../core/errors.js";
import type { ToolDescriptor } from "../core/types.js";
import {
  backupExistingFile,
  readJsonWithBackupRecovery,
  writeAtomicJson,
} from "../infra/atomic-json.js";
import type { WorkspaceBoundary } from "./workspace-boundary.js";
import {
  PAINT_CANVAS_MAX_EDGE,
  PAINT_PRESET_STROKES,
  PAINT_STROKE_PARTS,
  PAINT_TILE_SIZES,
  composeCanvasPixels,
  decodeTileRows,
  encodeRgbaToPng,
  encodeTileToRows,
  inspectCanvasProgress,
  parseExternalStrokeDefinition,
  renderStrokeOntoPixels,
  renderVectorSceneToSvg,
  validateStrokeComposition,
  type PaintCanvasDocument,
  type PaintStrokeComposition,
  type PaintTileEncoding,
  type PaintTileSize,
  type VectorScene,
} from "./paint-composer.js";

export const PAINT_COMPOSE_TOOL_NAME = "paintCompose";

export const PAINT_COMPOSE_TOOL_DESCRIPTOR: ToolDescriptor = {
  name: PAINT_COMPOSE_TOOL_NAME,
  summary:
    "实验·图像合成与作画：矢量场景渲染 SVG，或按 4/8/16/32 像素块逐块合成 PNG；" +
    "可套用预设笔触部件组合（中锋/飞白/晕染/双钩等），组合不够的笔触可登记外部完全定义兜底",
  category: "restricted",
  toolGroup: "paint",
  mutationKind: "create-only",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["doc", "code", "data", "design"],
  isIdempotent: true,
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: [
          "renderVector",
          "createCanvas",
          "putTile",
          "putStroke",
          "inspect",
          "finalize",
          "listStrokeParts",
          "listStrokes",
          "loadExternalStroke",
        ],
      },
      outputPath: { type: "string" },
      scene: { type: "object" },
      canvasIdentifier: { type: "string" },
      width: { type: "number" },
      height: { type: "number" },
      tileSize: { type: "number" },
      background: { type: "string" },
      palette: { type: "array", items: { type: "string" } },
      tileX: { type: "number" },
      tileY: { type: "number" },
      encoding: { type: "string", enum: ["palette-index", "rgba-hex"] },
      rows: { type: "array", items: { type: "string" } },
      points: {
        type: "array",
        items: {
          type: "object",
          properties: {
            x: { type: "number" },
            y: { type: "number" },
            pressure: { type: "number" },
          },
          required: ["x", "y"],
        },
      },
      size: { type: "number" },
      color: { type: "string" },
      styleRef: { type: "string" },
      composition: { type: "object" },
      externalStrokeIdentifier: { type: "string" },
      definition: { type: "object" },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

export interface PaintComposeToolContext {
  readonly workspaceBoundary: WorkspaceBoundary;
  /** 软件自有状态目录：画布与外部笔触登记都在这下面，不写项目目录。 */
  readonly stateDirectory: string;
}

export interface PaintComposeToolResult {
  readonly outputText: string;
  readonly isSideEffectFree: boolean;
  readonly producedArtifacts?: Array<{ path: string; artifactType: string; displayName: string }>;
}

const CANVAS_IDENTIFIER_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

function assertCanvasIdentifier(value: unknown): string {
  if (typeof value !== "string" || !CANVAS_IDENTIFIER_PATTERN.test(value)) {
    throw new DomainError("paint-invalid-canvas", "canvasIdentifier 必须是 1..64 位字母数字/下划线/连字符");
  }
  return value;
}

function canvasFilePath(stateDirectory: string, canvasIdentifier: string): string {
  return path.join(stateDirectory, "paint-canvases", `${canvasIdentifier}.json`);
}

async function readCanvasDocument(
  stateDirectory: string,
  canvasIdentifier: string,
): Promise<PaintCanvasDocument> {
  const filePath = canvasFilePath(stateDirectory, canvasIdentifier);
  const recovery = await readJsonWithBackupRecovery(filePath, filePath + ".bak");
  const document = (recovery?.content ?? null) as PaintCanvasDocument | null;
  if (document === null) {
    throw new DomainError("paint-canvas-missing", `画布不存在（先 createCanvas）: ${canvasIdentifier}`);
  }
  if (document.schemaVersion !== 1) {
    throw new DomainError("paint-canvas-corrupted", `画布 schema 版本不支持: ${canvasIdentifier}`);
  }
  return document;
}

async function writeCanvasDocument(document: PaintCanvasDocument, stateDirectory: string): Promise<void> {
  const filePath = canvasFilePath(stateDirectory, document.canvasIdentifier);
  await backupExistingFile(filePath, filePath + ".bak");
  await writeAtomicJson(filePath, document);
}

/** 排他新建写工作区文件（不覆盖；EEXIST 报确定无副作用）。 */
async function writeWorkspaceFileExclusive(
  context: PaintComposeToolContext,
  requestedPath: string,
  content: Buffer | string,
): Promise<string> {
  const resolvedPath = await context.workspaceBoundary.resolveWithinWorkspace(requestedPath);
  await mkdir(path.dirname(resolvedPath), { recursive: true });
  try {
    await writeFile(resolvedPath, content, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new SideEffectNoneError(`paintCompose 拒绝覆盖已存在文件: ${requestedPath}`, { cause: error });
    }
    throw error;
  }
  return resolvedPath;
}

interface ResolvedStroke {
  readonly composition: PaintStrokeComposition;
  readonly externalKernel?: { readonly width: number; readonly height: number; readonly cells: readonly number[] };
}

/** 笔触解析优先级：styleRef（预设）→ externalStrokeIdentifier（外部兜底）→ composition（部件组合）。 */
async function resolveStroke(
  args: Readonly<Record<string, unknown>>,
  context: PaintComposeToolContext,
): Promise<ResolvedStroke> {
  if (typeof args["styleRef"] === "string") {
    const preset = PAINT_PRESET_STROKES.find((candidate) => candidate.styleIdentifier === args["styleRef"]);
    if (preset === undefined) {
      throw new DomainError(
        "paint-invalid-stroke",
        `未知预设笔触: ${args["styleRef"]}（listStrokes 可查全部预设与已登记外部笔触）`,
      );
    }
    return { composition: validateStrokeComposition(preset.composition) };
  }
  if (typeof args["externalStrokeIdentifier"] === "string") {
    const external = await readExternalStroke(context.stateDirectory, args["externalStrokeIdentifier"]);
    if (external === null) {
      throw new DomainError(
        "paint-invalid-stroke",
        `外部笔触未登记（先 loadExternalStroke）: ${args["externalStrokeIdentifier"]}`,
      );
    }
    // 外部完全定义：矩阵核兜底（composition 里的 kernel 被矩阵取代，先剥离再校验其余可叠加字段）
    const { kernel: _ignoredKernel, ...overlays } = (args["composition"] ?? {}) as PaintStrokeComposition;
    void _ignoredKernel;
    return {
      composition: validateStrokeComposition({ ...overlays, kernel: "kernel-round" }),
      externalKernel: external.kernelMatrix,
    };
  }
  if (args["composition"] !== undefined && typeof args["composition"] === "object") {
    return { composition: validateStrokeComposition(args["composition"] as PaintStrokeComposition) };
  }
  // 缺省：中锋
  return { composition: validateStrokeComposition(PAINT_PRESET_STROKES[0]!.composition) };
}

function externalStrokeDirectory(stateDirectory: string): string {
  return path.join(stateDirectory, "paint-strokes");
}

async function readExternalStroke(stateDirectory: string, strokeIdentifier: string) {
  if (!CANVAS_IDENTIFIER_PATTERN.test(strokeIdentifier)) {
    throw new DomainError("paint-invalid-stroke", "外部笔触标识字符非法");
  }
  const filePath = path.join(externalStrokeDirectory(stateDirectory), `${strokeIdentifier}.json`);
  const recovery = await readJsonWithBackupRecovery(filePath, filePath + ".bak");
  return ((recovery?.content ?? null) as ReturnType<typeof parseExternalStrokeDefinition> | null);
}

function parsePoints(raw: unknown): Array<{ x: number; y: number; pressure?: number }> {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new DomainError("paint-invalid-stroke", "points 必须是非空数组");
  }
  return raw.map((entry) => {
    const point = entry as { x?: unknown; y?: unknown; pressure?: unknown };
    if (typeof point.x !== "number" || typeof point.y !== "number" ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new DomainError("paint-invalid-stroke", "points 元素必须是有限数值坐标");
    }
    if (point.pressure !== undefined &&
        (typeof point.pressure !== "number" || point.pressure <= 0 || point.pressure > 4)) {
      throw new DomainError("paint-invalid-stroke", "pressure 必须在 (0,4] 区间");
    }
    return point.pressure === undefined
      ? { x: point.x, y: point.y }
      : { x: point.x, y: point.y, pressure: point.pressure };
  });
}

/** 把笔触改动回写到受影响块（bbox 内的块整体重编码；新覆盖到的空块也落盘）。 */
async function bakeStrokeIntoTiles(input: {
  readonly document: PaintCanvasDocument;
  readonly pixels: Uint8Array;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}): Promise<PaintCanvasDocument> {
  const { document, pixels } = input;
  const tileSize = document.tileSize;
  const minTileX = Math.max(0, Math.floor(input.minX / tileSize));
  const minTileY = Math.max(0, Math.floor(input.minY / tileSize));
  const maxTileX = Math.min(Math.ceil(document.width / tileSize) - 1, Math.floor(input.maxX / tileSize));
  const maxTileY = Math.min(Math.ceil(document.height / tileSize) - 1, Math.floor(input.maxY / tileSize));
  const tiles: Record<string, string[]> = { ...document.tiles };
  for (let tileY = minTileY; tileY <= maxTileY; tileY += 1) {
    for (let tileX = minTileX; tileX <= maxTileX; tileX += 1) {
      const tileRgba = new Uint8Array(tileSize * tileSize * 4);
      for (let y = 0; y < tileSize; y += 1) {
        const pixelY = tileY * tileSize + y;
        for (let x = 0; x < tileSize; x += 1) {
          const pixelX = tileX * tileSize + x;
          const targetOffset = (y * tileSize + x) * 4;
          if (pixelX < document.width && pixelY < document.height) {
            tileRgba.set(
              pixels.subarray((pixelY * document.width + pixelX) * 4, (pixelY * document.width + pixelX) * 4 + 4),
              targetOffset,
            );
          }
        }
      }
      tiles[`${tileX},${tileY}`] = encodeTileToRows(tileRgba, tileSize);
    }
  }
  return { ...document, tiles, revision: document.revision + 1 };
}

export async function executePaintCompose(
  argumentsJson: string,
  context: PaintComposeToolContext,
): Promise<PaintComposeToolResult> {
  const args = JSON.parse(argumentsJson) as Record<string, unknown>;
  const action = args["action"];
  if (typeof action !== "string") {
    throw new DomainError("paint-invalid-action", "paintCompose 缺少 action");
  }
  switch (action) {
    case "renderVector": {
      if (typeof args["outputPath"] !== "string" || args["outputPath"].length === 0) {
        throw new DomainError("paint-invalid-scene", "renderVector 需要 outputPath");
      }
      const svg = renderVectorSceneToSvg(args["scene"] as VectorScene);
      const resolvedPath = await writeWorkspaceFileExclusive(context, args["outputPath"], svg);
      return {
        outputText: `矢量场景已渲染为 SVG: ${args["outputPath"]}`,
        isSideEffectFree: false,
        producedArtifacts: [{ path: resolvedPath, artifactType: "paint-vector-svg", displayName: args["outputPath"] }],
      };
    }
    case "createCanvas": {
      const canvasIdentifier = assertCanvasIdentifier(args["canvasIdentifier"]);
      const width = args["width"];
      const height = args["height"];
      const tileSize = args["tileSize"];
      if (!Number.isInteger(width) || !Number.isInteger(height) ||
          (width as number) <= 0 || (height as number) <= 0 ||
          (width as number) > PAINT_CANVAS_MAX_EDGE || (height as number) > PAINT_CANVAS_MAX_EDGE) {
        throw new DomainError("paint-invalid-canvas", `宽高必须是 1..${PAINT_CANVAS_MAX_EDGE} 的整数`);
      }
      if (!PAINT_TILE_SIZES.includes(tileSize as PaintTileSize)) {
        throw new DomainError("paint-invalid-canvas", `tileSize 必须是 ${PAINT_TILE_SIZES.join("/")} 之一`);
      }
      if ((width as number) % (tileSize as number) !== 0 || (height as number) % (tileSize as number) !== 0) {
        throw new DomainError("paint-invalid-canvas", "宽高必须能被 tileSize 整除（块边界不切割像素）");
      }
      const canvasPath = canvasFilePath(context.stateDirectory, canvasIdentifier);
      const existingRecovery = await readJsonWithBackupRecovery(canvasPath, canvasPath + ".bak");
      if (existingRecovery !== null) {
        throw new SideEffectNoneError(`画布已存在（换个标识或先 finalize）: ${canvasIdentifier}`);
      }
      const palette = args["palette"];
      const document: PaintCanvasDocument = {
        schemaVersion: 1,
        canvasIdentifier,
        width: width as number,
        height: height as number,
        tileSize: tileSize as PaintTileSize,
        background: typeof args["background"] === "string" ? args["background"] : "ffffffff",
        palette: Array.isArray(palette) ? (palette as string[]) : null,
        tiles: {},
        revision: 1,
      };
      // 背景/调色板先过一遍解析，非法颜色在建画布时就拒（fail-closed）
      composeCanvasPixels(document);
      await writeCanvasDocument(document, context.stateDirectory);
      return {
        outputText: `画布已建：${canvasIdentifier}（${width}x${height}，块 ${tileSize}，共 ${Math.ceil((width as number) / (tileSize as number)) * Math.ceil((height as number) / (tileSize as number))} 块）`,
        isSideEffectFree: false,
      };
    }
    case "putTile": {
      const canvasIdentifier = assertCanvasIdentifier(args["canvasIdentifier"]);
      const document = await readCanvasDocument(context.stateDirectory, canvasIdentifier);
      const tileX = args["tileX"];
      const tileY = args["tileY"];
      if (!Number.isInteger(tileX) || !Number.isInteger(tileY) ||
          (tileX as number) < 0 || (tileY as number) < 0 ||
          (tileX as number) >= Math.ceil(document.width / document.tileSize) ||
          (tileY as number) >= Math.ceil(document.height / document.tileSize)) {
        throw new DomainError("paint-invalid-tile", "块坐标越界");
      }
      const encoding = args["encoding"];
      if (encoding !== "palette-index" && encoding !== "rgba-hex") {
        throw new DomainError("paint-invalid-tile", "encoding 必须是 palette-index 或 rgba-hex");
      }
      if (!Array.isArray(args["rows"])) {
        throw new DomainError("paint-invalid-tile", "rows 必须是字符串数组");
      }
      const payload = { encoding: encoding as PaintTileEncoding, rows: args["rows"] as string[] };
      // 先解码校验（非法编码在落盘前拒绝），再按是否带笔触决定写路径
      const tileRgba = decodeTileRows({ payload, tileSize: document.tileSize, palette: document.palette });
      const usesStroke = args["styleRef"] !== undefined ||
        args["composition"] !== undefined ||
        args["externalStrokeIdentifier"] !== undefined;
      if (!usesStroke) {
        const tiles = { ...document.tiles, [`${tileX},${tileY}`]: encodeTileToRows(tileRgba, document.tileSize) };
        await writeCanvasDocument({ ...document, tiles, revision: document.revision + 1 }, context.stateDirectory);
        return { outputText: `块已落盘：${canvasIdentifier} (${tileX},${tileY})`, isSideEffectFree: false };
      }
      // 带笔触：块先落进整幅像素，再在块中心按笔触压一次（模仿该笔触的合成处理）
      if (typeof args["color"] !== "string") {
        throw new DomainError("paint-invalid-stroke", "带笔触的 putTile 需要 color（笔触用色）");
      }
      const stroke = await resolveStroke(args, context);
      const pixels = composeCanvasPixels(document);
      const originX = (tileX as number) * document.tileSize;
      const originY = (tileY as number) * document.tileSize;
      for (let y = 0; y < document.tileSize; y += 1) {
        for (let x = 0; x < document.tileSize; x += 1) {
          const sourceOffset = (y * document.tileSize + x) * 4;
          if (tileRgba[sourceOffset + 3] === 0) continue;
          pixels.set(tileRgba.subarray(sourceOffset, sourceOffset + 4),
            ((originY + y) * document.width + originX + x) * 4);
        }
      }
      renderStrokeOntoPixels({
        pixels,
        width: document.width,
        height: document.height,
        points: [{ x: originX + document.tileSize / 2, y: originY + document.tileSize / 2 }],
        size: document.tileSize,
        color: args["color"],
        composition: stroke.composition,
        ...(stroke.externalKernel === undefined ? {} : { externalKernel: stroke.externalKernel }),
      });
      const baked = await bakeStrokeIntoTiles({
        document, pixels,
        minX: originX, minY: originY,
        maxX: originX + document.tileSize - 1, maxY: originY + document.tileSize - 1,
      });
      await writeCanvasDocument(baked, context.stateDirectory);
      return {
        outputText: `块已按笔触合成：${canvasIdentifier} (${tileX},${tileY})`,
        isSideEffectFree: false,
      };
    }
    case "putStroke": {
      const canvasIdentifier = assertCanvasIdentifier(args["canvasIdentifier"]);
      const document = await readCanvasDocument(context.stateDirectory, canvasIdentifier);
      const points = parsePoints(args["points"]);
      const size = args["size"];
      if (typeof size !== "number") {
        throw new DomainError("paint-invalid-stroke", "putStroke 需要数值 size");
      }
      if (typeof args["color"] !== "string") {
        throw new DomainError("paint-invalid-stroke", "putStroke 需要 color");
      }
      const stroke = await resolveStroke(args, context);
      const pixels = composeCanvasPixels(document);
      renderStrokeOntoPixels({
        pixels,
        width: document.width,
        height: document.height,
        points,
        size,
        color: args["color"],
        composition: stroke.composition,
        ...(stroke.externalKernel === undefined ? {} : { externalKernel: stroke.externalKernel }),
      });
      const margin = size;
      const minX = Math.min(...points.map((point) => point.x)) - margin;
      const minY = Math.min(...points.map((point) => point.y)) - margin;
      const maxX = Math.max(...points.map((point) => point.x)) + margin;
      const maxY = Math.max(...points.map((point) => point.y)) + margin;
      const baked = await bakeStrokeIntoTiles({ document, pixels, minX, minY, maxX, maxY });
      await writeCanvasDocument(baked, context.stateDirectory);
      return {
        outputText: `笔触已合成：${canvasIdentifier}（${points.length} 个路径点，size ${size}）`,
        isSideEffectFree: false,
      };
    }
    case "inspect": {
      const canvasIdentifier = assertCanvasIdentifier(args["canvasIdentifier"]);
      const document = await readCanvasDocument(context.stateDirectory, canvasIdentifier);
      const progress = inspectCanvasProgress(document);
      return {
        outputText:
          `画布 ${progress.canvasIdentifier}：${progress.filledTileCount}/${progress.totalTileCount} 块已填` +
          (progress.missingTileKeys.length > 0 ? `，缺：${progress.missingTileKeys.join(" ")}` : "，全部完成"),
        isSideEffectFree: true,
      };
    }
    case "finalize": {
      const canvasIdentifier = assertCanvasIdentifier(args["canvasIdentifier"]);
      if (typeof args["outputPath"] !== "string" || args["outputPath"].length === 0) {
        throw new DomainError("paint-invalid-canvas", "finalize 需要 outputPath（.png）");
      }
      const document = await readCanvasDocument(context.stateDirectory, canvasIdentifier);
      const progress = inspectCanvasProgress(document);
      const pixels = composeCanvasPixels(document);
      const png = encodeRgbaToPng(document.width, document.height, pixels);
      const resolvedPath = await writeWorkspaceFileExclusive(context, args["outputPath"], png);
      return {
        outputText:
          `已合成 PNG：${args["outputPath"]}（${document.width}x${document.height}，` +
          `${progress.filledTileCount}/${progress.totalTileCount} 块，未填块保留背景色）`,
        isSideEffectFree: false,
        producedArtifacts: [{ path: resolvedPath, artifactType: "paint-canvas-png", displayName: args["outputPath"] }],
      };
    }
    case "listStrokeParts": {
      const lines = PAINT_STROKE_PARTS.map(
        (part) => `- [${part.kind}] ${part.partIdentifier}（${part.displayName}）：${part.description}`,
      );
      return {
        outputText:
          "笔触基础部件（组合规则：kernel 恰好 1 个；body/capIn/capOut 至多各 1 个；textures 任意多个）：\n" +
          lines.join("\n") +
          "\n组合不出来的笔触用 loadExternalStroke 登记完全定义（自带 alpha 矩阵）后按 externalStrokeIdentifier 调用。",
        isSideEffectFree: true,
      };
    }
    case "listStrokes": {
      const directory = externalStrokeDirectory(context.stateDirectory);
      const externalNames = await readdir(directory).catch(() => [] as string[]);
      const externalIdentifiers = externalNames
        .filter((name) => name.endsWith(".json"))
        .map((name) => name.slice(0, -".json".length))
        .sort();
      const presetLines = PAINT_PRESET_STROKES.map(
        (preset) => `- ${preset.styleIdentifier}（${preset.displayName}）：${JSON.stringify(preset.composition)}`,
      );
      return {
        outputText:
          "预设笔触（skill 默认调这些，全部可由基础部件组合）：\n" + presetLines.join("\n") +
          "\n已登记外部笔触：" + (externalIdentifiers.length > 0 ? externalIdentifiers.join(", ") : "（无）"),
        isSideEffectFree: true,
      };
    }
    case "loadExternalStroke": {
      if (args["definition"] === undefined || typeof args["definition"] !== "object") {
        throw new DomainError("paint-invalid-stroke", "loadExternalStroke 需要 definition（完全定义对象）");
      }
      const definition = parseExternalStrokeDefinition(args["definition"]);
      const directory = externalStrokeDirectory(context.stateDirectory);
      await mkdir(directory, { recursive: true });
      const filePath = path.join(directory, `${definition.strokeIdentifier}.json`);
      const existing = await readJsonWithBackupRecovery(filePath, filePath + ".bak");
      if (existing !== null) {
        throw new SideEffectNoneError(`外部笔触已登记（同名不覆盖）: ${definition.strokeIdentifier}`);
      }
      await writeAtomicJson(filePath, definition);
      return {
        outputText: `外部笔触已登记：${definition.strokeIdentifier}（${definition.displayName}，矩阵 ${definition.kernelMatrix.width}x${definition.kernelMatrix.height}），之后用 externalStrokeIdentifier 调用`,
        isSideEffectFree: false,
      };
    }
    default:
      throw new DomainError("paint-invalid-action", `未知 action: ${action}`);
  }
}

/** 供外部笔触登记目录的测试/诊断读取。 */
export async function listRegisteredExternalStrokes(stateDirectory: string): Promise<string[]> {
  const names = await readdir(externalStrokeDirectory(stateDirectory)).catch(() => [] as string[]);
  return names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length)).sort();
}

/** 测试辅助：读取画布文档（不暴露写路径）。 */
export async function readPaintCanvasForInspection(
  stateDirectory: string,
  canvasIdentifier: string,
): Promise<PaintCanvasDocument> {
  return await readCanvasDocument(stateDirectory, canvasIdentifier);
}
