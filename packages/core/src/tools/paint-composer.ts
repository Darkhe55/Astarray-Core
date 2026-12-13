/**
 * PAINT-01（实验「图像合成与作画」）：确定性图像合成引擎。
 *
 * 两条作画路径：
 * 1. 标准矢量图：模型输出受限 JSON 场景（rect/circle/ellipse/line/polyline/polygon/path），
 *    引擎渲染为 SVG。
 * 2. 像素块合成：画布被切成 4x4 / 8x8 / 16x16 / 32x32 的块，模型逐块输出像素编码
 *    （调色板索引串或 RRGGBB[AA] hex），引擎合成完整 PNG。
 *
 * 笔触系统：预设**基础部件**（笔核/行笔/起收笔/肌理）可确定性组合，覆盖中锋、悬针、
 * 侧锋、飞白、晕染、双钩、点苔等大部分笔触；skill 默认调用这些部件组合；
 * 组合不出来的笔触由 `parseExternalStrokeDefinition` 加载外部完全定义（自带 alpha 矩阵）兜底。
 *
 * 无第三方依赖：PNG 用 node:zlib 手写 chunk/CRC；所有"随机"肌理用确定性 hash，
 * 同参数必得同图（可测试、可复现）。
 */
import { deflateSync } from "node:zlib";

import { DomainError } from "../core/errors.js";

/* ──────────────────────────────── 矢量模式 ──────────────────────────────── */

export interface VectorShape {
  readonly kind: "rect" | "circle" | "ellipse" | "line" | "polyline" | "polygon" | "path";
  readonly attributes: Readonly<Record<string, string | number>>;
}

export interface VectorGradientStop {
  readonly offset: number;
  readonly color: string;
  readonly opacity?: number;
}

export interface VectorLinearGradient {
  readonly identifier: string;
  readonly from: readonly [number, number];
  readonly to: readonly [number, number];
  readonly stops: ReadonlyArray<VectorGradientStop>;
}

export interface VectorScene {
  readonly width: number;
  readonly height: number;
  readonly background?: string;
  /** 受限线性渐变（userSpaceOnUse 坐标）；形状的 fill/stroke 用 url(#id) 引用，未声明的引用拒绝。 */
  readonly gradients?: ReadonlyArray<VectorLinearGradient>;
  readonly shapes: ReadonlyArray<VectorShape>;
}

const VECTOR_SHAPE_KINDS = new Set(["rect", "circle", "ellipse", "line", "polyline", "polygon", "path"]);
/** SVG 属性白名单：只放几何与绘制属性，href/script/事件一律拒绝。 */
const VECTOR_ATTRIBUTE_ALLOWLIST = new Set([
  "x", "y", "width", "height", "rx", "ry", "cx", "cy", "r",
  "x1", "y1", "x2", "y2", "points", "d",
  "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "opacity", "fill-opacity", "stroke-opacity", "stroke-dasharray", "transform",
]);
/** path 的 d 与 points 只放几何字符，挡住 `<` `>` 等注入面。 */
const GEOMETRY_TEXT_PATTERN = /^[0-9eE.,\s\-+a-zA-Z]*$/;
const COLOR_TEXT_PATTERN = /^[#0-9a-zA-Z(),.\s%-]+$/;

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function assertSvgSafeAttribute(name: string, value: string, declaredGradientIds?: ReadonlySet<string>): void {
  if (!VECTOR_ATTRIBUTE_ALLOWLIST.has(name)) {
    throw new DomainError("paint-invalid-scene", `矢量形状属性不在白名单: ${name}`);
  }
  if (name === "d" || name === "points") {
    if (!GEOMETRY_TEXT_PATTERN.test(value)) {
      throw new DomainError("paint-invalid-scene", `几何属性含非法字符: ${name}`);
    }
    return;
  }
  if (name === "fill" || name === "stroke") {
    const gradientReference = /^url\(#([a-zA-Z0-9_-]+)\)$/.exec(value);
    if (gradientReference !== null) {
      if (declaredGradientIds === undefined || !declaredGradientIds.has(gradientReference[1]!)) {
        throw new DomainError("paint-invalid-scene", `引用了未声明的渐变: ${gradientReference[1]!}`);
      }
      return;
    }
    if (value.startsWith("url(")) {
      throw new DomainError("paint-invalid-scene", `非法的 url 引用格式: ${name}`);
    }
    if (value !== "none" && !COLOR_TEXT_PATTERN.test(value)) {
      throw new DomainError("paint-invalid-scene", `颜色属性含非法字符: ${name}`);
    }
    return;
  }
  if (/[<>]/.test(value)) {
    throw new DomainError("paint-invalid-scene", `属性含尖括号注入面: ${name}`);
  }
}

/** 渲染受限矢量场景为 SVG 文本；任何越白名单输入直接拒绝（fail-closed）。 */
export function renderVectorSceneToSvg(scene: VectorScene): string {
  if (!Number.isInteger(scene.width) || !Number.isInteger(scene.height) ||
      scene.width <= 0 || scene.height <= 0 || scene.width > 4096 || scene.height > 4096) {
    throw new DomainError("paint-invalid-scene", "画布宽高必须是 1..4096 的整数");
  }
  if (!Array.isArray(scene.shapes) || scene.shapes.length === 0) {
    throw new DomainError("paint-invalid-scene", "矢量场景至少需要一个形状");
  }
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${scene.width}" height="${scene.height}" viewBox="0 0 ${scene.width} ${scene.height}">`,
  ];
  const declaredGradientIds = new Set<string>();
  for (const gradient of scene.gradients ?? []) {
    if (!/^[a-zA-Z0-9_-]+$/.test(gradient.identifier)) {
      throw new DomainError("paint-invalid-scene", `渐变标识字符非法: ${gradient.identifier}`);
    }
    if (declaredGradientIds.has(gradient.identifier)) {
      throw new DomainError("paint-invalid-scene", `渐变标识重复: ${gradient.identifier}`);
    }
    if (!Array.isArray(gradient.stops) || gradient.stops.length < 2) {
      throw new DomainError("paint-invalid-scene", `渐变至少需要两个色标: ${gradient.identifier}`);
    }
    declaredGradientIds.add(gradient.identifier);
    const [fromX, fromY] = gradient.from;
    const [toX, toY] = gradient.to;
    const stops = gradient.stops.map((stop) => {
      if (typeof stop.offset !== "number" || stop.offset < 0 || stop.offset > 1) {
        throw new DomainError("paint-invalid-scene", `渐变色标 offset 必须在 0..1: ${gradient.identifier}`);
      }
      if (!COLOR_TEXT_PATTERN.test(stop.color)) {
        throw new DomainError("paint-invalid-scene", `渐变色标颜色非法: ${gradient.identifier}`);
      }
      const opacityAttribute = stop.opacity === undefined
        ? ""
        : ` stop-opacity="${Math.max(0, Math.min(1, stop.opacity))}"`;
      return `<stop offset="${stop.offset}" stop-color="${escapeXmlText(stop.color)}"${opacityAttribute}/>`;
    });
    parts.push(
      `<defs><linearGradient id="${escapeXmlText(gradient.identifier)}" gradientUnits="userSpaceOnUse" x1="${fromX}" y1="${fromY}" x2="${toX}" y2="${toY}">${stops.join("")}</linearGradient></defs>`,
    );
  }
  if (scene.background !== undefined) {
    assertSvgSafeAttribute("fill", scene.background, declaredGradientIds);
    parts.push(`<rect x="0" y="0" width="${scene.width}" height="${scene.height}" fill="${escapeXmlText(scene.background)}"/>`);
  }
  for (const shape of scene.shapes) {
    if (!VECTOR_SHAPE_KINDS.has(shape.kind)) {
      throw new DomainError("paint-invalid-scene", `未知矢量形状: ${String(shape.kind)}`);
    }
    const renderedAttributes: string[] = [];
    for (const [name, rawValue] of Object.entries(shape.attributes)) {
      const value = String(rawValue);
      assertSvgSafeAttribute(name, value, declaredGradientIds);
      renderedAttributes.push(`${name}="${escapeXmlText(value)}"`);
    }
    parts.push(`<${shape.kind} ${renderedAttributes.join(" ")}/>`);
  }
  parts.push("</svg>");
  return parts.join("\n");
}

/* ──────────────────────────────── PNG 编码 ──────────────────────────────── */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const lengthBuffer = Buffer.alloc(4);
  lengthBuffer.writeUInt32BE(data.length, 0);
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([lengthBuffer, typeBytes, data, crcBuffer]);
}

/** RGBA 像素缓冲 → PNG 字节（8bit RGBA，每扫描线 filter 0）。 */
export function encodeRgbaToPng(width: number, height: number, rgba: Uint8Array): Buffer {
  if (rgba.length !== width * height * 4) {
    throw new DomainError("paint-encode-failed", "像素缓冲尺寸与宽高不符");
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const scanlines = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const targetOffset = y * (1 + width * 4);
    scanlines[targetOffset] = 0;
    scanlines.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), targetOffset + 1);
  }
  const idat = deflateSync(scanlines, { level: 9 });
  return Buffer.concat([signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", new Uint8Array(0))]);
}

/* ──────────────────────────────── 像素块画布 ──────────────────────────────── */

export const PAINT_TILE_SIZES = [4, 8, 16, 32] as const;
export type PaintTileSize = (typeof PAINT_TILE_SIZES)[number];
export const PAINT_CANVAS_MAX_EDGE = 512;

export type PaintTileEncoding = "palette-index" | "rgba-hex";

export interface PaintCanvasDocument {
  readonly schemaVersion: 1;
  readonly canvasIdentifier: string;
  readonly width: number;
  readonly height: number;
  readonly tileSize: PaintTileSize;
  readonly background: string;
  readonly palette: string[] | null;
  /** "tileX,tileY" → 该块的行数据（rgba-hex 行，落盘统一规范化）。 */
  readonly tiles: Record<string, string[]>;
  readonly revision: number;
}

export interface PaintTilePayload {
  readonly encoding: PaintTileEncoding;
  readonly rows: string[];
}

const HEX_PIXEL_PATTERN = /^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

export function parseHexColor(value: string): [number, number, number, number] {
  if (!HEX_PIXEL_PATTERN.test(value)) {
    throw new DomainError("paint-invalid-color", `非法颜色（需 RRGGBB 或 RRGGBBAA）: ${value}`);
  }
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
    value.length === 8 ? parseInt(value.slice(6, 8), 16) : 255,
  ];
}

export function formatHexPixel(r: number, g: number, b: number, a: number): string {
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `${hex(r)}${hex(g)}${hex(b)}${hex(a)}`;
}

/** 解码一块的像素行 → RGBA（长度 tileSize*tileSize*4）。palette-index 每字符一个 0-9a-z 索引。 */
export function decodeTileRows(input: {
  readonly payload: PaintTilePayload;
  readonly tileSize: number;
  readonly palette: string[] | null;
}): Uint8Array {
  const { payload, tileSize, palette } = input;
  if (payload.rows.length !== tileSize) {
    throw new DomainError("paint-invalid-tile", `块行数 ${payload.rows.length} 与 tileSize ${tileSize} 不符`);
  }
  const rgba = new Uint8Array(tileSize * tileSize * 4);
  for (let y = 0; y < tileSize; y += 1) {
    const row = payload.rows[y]!;
    if (payload.encoding === "palette-index") {
      if (palette === null || palette.length === 0) {
        throw new DomainError("paint-invalid-tile", "palette-index 编码需要画布先定义调色板");
      }
      if (row.length !== tileSize) {
        throw new DomainError("paint-invalid-tile", `palette-index 行长度 ${row.length} 与 tileSize ${tileSize} 不符`);
      }
      for (let x = 0; x < tileSize; x += 1) {
        const index = parseInt(row[x]!, 36);
        if (Number.isNaN(index) || index >= palette.length) {
          throw new DomainError("paint-invalid-tile", `调色板索引越界: ${row[x]!}`);
        }
        rgba.set(parseHexColor(palette[index]!), (y * tileSize + x) * 4);
      }
      continue;
    }
    const cells = row.split(",");
    if (cells.length !== tileSize) {
      throw new DomainError("paint-invalid-tile", `rgba-hex 行像素数 ${cells.length} 与 tileSize ${tileSize} 不符`);
    }
    for (let x = 0; x < tileSize; x += 1) {
      rgba.set(parseHexColor(cells[x]!.trim()), (y * tileSize + x) * 4);
    }
  }
  return rgba;
}

/** RGBA 块 → 规范 rgba-hex 行（落盘统一格式）。 */
export function encodeTileToRows(rgba: Uint8Array, tileSize: number): string[] {
  const rows: string[] = [];
  for (let y = 0; y < tileSize; y += 1) {
    const cells: string[] = [];
    for (let x = 0; x < tileSize; x += 1) {
      const offset = (y * tileSize + x) * 4;
      cells.push(formatHexPixel(rgba[offset]!, rgba[offset + 1]!, rgba[offset + 2]!, rgba[offset + 3]!));
    }
    rows.push(cells.join(","));
  }
  return rows;
}

/** 整幅合成：背景打底 + 已落块覆盖（块内 alpha 直接替换，不做混合——合成语义确定）。 */
export function composeCanvasPixels(document: PaintCanvasDocument): Uint8Array {
  const rgba = new Uint8Array(document.width * document.height * 4);
  const background = parseHexColor(document.background);
  for (let offset = 0; offset < rgba.length; offset += 4) {
    rgba.set(background, offset);
  }
  for (const [key, rows] of Object.entries(document.tiles)) {
    const [tileXText, tileYText] = key.split(",");
    const tileX = Number(tileXText);
    const tileY = Number(tileYText);
    const tileRgba = decodeTileRows({ payload: { encoding: "rgba-hex", rows }, tileSize: document.tileSize, palette: null });
    for (let y = 0; y < document.tileSize; y += 1) {
      const pixelY = tileY * document.tileSize + y;
      if (pixelY >= document.height) continue;
      for (let x = 0; x < document.tileSize; x += 1) {
        const pixelX = tileX * document.tileSize + x;
        if (pixelX >= document.width) continue;
        const sourceOffset = (y * document.tileSize + x) * 4;
        const alpha = tileRgba[sourceOffset + 3]!;
        if (alpha === 0) continue; // 全透明像素保持背景
        const targetOffset = (pixelY * document.width + pixelX) * 4;
        if (alpha === 255) {
          rgba.set(tileRgba.subarray(sourceOffset, sourceOffset + 4), targetOffset);
        } else {
          // 半透明：对背景做正常 alpha 合成（over）
          const blend = alpha / 255;
          for (let channel = 0; channel < 3; channel += 1) {
            rgba[targetOffset + channel] = Math.round(
              tileRgba[sourceOffset + channel]! * blend + rgba[targetOffset + channel]! * (1 - blend),
            );
          }
          rgba[targetOffset + 3] = 255;
        }
      }
    }
  }
  return rgba;
}

export interface PaintCanvasProgress {
  readonly canvasIdentifier: string;
  readonly width: number;
  readonly height: number;
  readonly tileSize: number;
  readonly totalTileCount: number;
  readonly filledTileCount: number;
  readonly missingTileKeys: string[];
}

export function inspectCanvasProgress(document: PaintCanvasDocument): PaintCanvasProgress {
  const tilesAcross = Math.ceil(document.width / document.tileSize);
  const tilesDown = Math.ceil(document.height / document.tileSize);
  const missing: string[] = [];
  for (let tileY = 0; tileY < tilesDown; tileY += 1) {
    for (let tileX = 0; tileX < tilesAcross; tileX += 1) {
      const key = `${tileX},${tileY}`;
      if (document.tiles[key] === undefined) missing.push(key);
    }
  }
  return {
    canvasIdentifier: document.canvasIdentifier,
    width: document.width,
    height: document.height,
    tileSize: document.tileSize,
    totalTileCount: tilesAcross * tilesDown,
    filledTileCount: tilesAcross * tilesDown - missing.length,
    missingTileKeys: missing,
  };
}

/* ──────────────────────────────── 笔触部件库 ──────────────────────────────── */

/**
 * 基础部件分四类，组合规则（fail-closed 校验）：
 * - kernel（笔核）必选恰好 1 个：决定单点压痕形状；
 * - body（行笔）至多 1 个：决定沿路径的粗细/断续/晕化走向；
 * - cap（起收笔）至多各 1 个（capIn/capOut）：决定两端形态；
 * - texture（肌理）任意多个：叠加调制 alpha（飞白细纹/洇墨/纸纹/双钩边缘）。
 */
export type PaintStrokePartKind = "kernel" | "body" | "cap" | "texture";

export interface PaintStrokePart {
  readonly partIdentifier: string;
  readonly kind: PaintStrokePartKind;
  readonly displayName: string;
  readonly description: string;
}

export const PAINT_STROKE_PARTS: ReadonlyArray<PaintStrokePart> = [
  { partIdentifier: "kernel-round", kind: "kernel", displayName: "圆核", description: "圆形压痕，中锋/圆点的底" },
  { partIdentifier: "kernel-square", kind: "kernel", displayName: "方核", description: "方形压痕，碑刻方笔的底" },
  { partIdentifier: "kernel-slash", kind: "kernel", displayName: "侧锋椭圆核", description: "横向压扁椭圆，侧锋扫笔的底" },
  { partIdentifier: "kernel-vertical", kind: "kernel", displayName: "竖点核", description: "纵向椭圆，垂露竖点的底" },
  { partIdentifier: "kernel-dot-hard", kind: "kernel", displayName: "硬边圆点核", description: "边缘锐利的实心圆点，点彩/印刷网点的底" },
  { partIdentifier: "kernel-flat", kind: "kernel", displayName: "扁刷核", description: "宽扁椭圆，排刷平涂/没骨铺色的底" },
  { partIdentifier: "kernel-drop", kind: "kernel", displayName: "滴溅核", description: "边缘不规则的液滴团，泼墨/滴洒的底" },
  { partIdentifier: "kernel-chisel", kind: "kernel", displayName: "凿刻核", description: "斜口平行四边形，木刻刀/斧劈皴的底" },
  { partIdentifier: "body-uniform", kind: "body", displayName: "匀行", description: "全程等粗，中锋行笔" },
  { partIdentifier: "body-taper", kind: "body", displayName: "提按渐变", description: "由粗到细，悬针/撇捺的收束" },
  { partIdentifier: "body-dry", kind: "body", displayName: "枯笔", description: "墨量沿程衰减并带断续，飞白底" },
  { partIdentifier: "body-wash", kind: "body", displayName: "晕染", description: "边缘外扩的低浓度晕化" },
  { partIdentifier: "body-bristle", kind: "body", displayName: "散锋分叉", description: "笔锋岔成多丝并行，破笔/鬃刷的底" },
  { partIdentifier: "body-pressure-wave", kind: "body", displayName: "顿挫颤笔", description: "粗细沿程起伏，一波三折/颤笔" },
  { partIdentifier: "body-dab", kind: "body", displayName: "断续点染", description: "行程切成离散笔触单元，点彩/碎笔/短排的底" },
  { partIdentifier: "body-splash", kind: "body", displayName: "泼墨行笔", description: "粗细浓淡随机起伏，泼墨/泼彩的底" },
  { partIdentifier: "body-gradient", kind: "body", displayName: "渲染渐变", description: "横向由浓到淡，没骨渲染/水彩渐变的底" },
  { partIdentifier: "cap-round", kind: "cap", displayName: "圆起收", description: "端点圆头" },
  { partIdentifier: "cap-taper", kind: "cap", displayName: "尖起收", description: "端点尖锋（起笔露锋/收笔出锋）" },
  { partIdentifier: "tex-flywhite", kind: "texture", displayName: "飞白细纹", description: "沿行进方向的干擦丝纹" },
  { partIdentifier: "tex-bleed", kind: "texture", displayName: "洇墨", description: "边缘随机晕开的墨渍" },
  { partIdentifier: "tex-grain", kind: "texture", displayName: "纸纹跳笔", description: "随纸面纹理的细碎缺口" },
  { partIdentifier: "tex-edge", kind: "texture", displayName: "双钩边缘", description: "只留轮廓边线，中空" },
  { partIdentifier: "tex-impasto", kind: "texture", displayName: "厚涂脊线", description: "油画厚涂：颜料沿笔触堆出脊线，迎光面提亮、背光面压暗" },
  { partIdentifier: "tex-emboss", kind: "texture", displayName: "浮雕光照", description: "左上定向光：按笔触 alpha 的方向导数制造凹凸起伏" },
  { partIdentifier: "tex-hatch", kind: "texture", displayName: "排线", description: "把一笔拆成细密平行线，素描/铜版/蛋彩的排线底" },
  { partIdentifier: "tex-stipple", kind: "texture", displayName: "点刻颗粒", description: "覆盖转为均匀点阵，点彩派/铜版点刻的底" },
  { partIdentifier: "tex-canvas", kind: "texture", displayName: "画布织纹", description: "经纬交织的画布颗粒，油画/丙烯底" },
  { partIdentifier: "tex-gold-leaf", kind: "texture", displayName: "金箔罩色", description: "暖金偏色并带斑驳，拜占庭金底/描金/金碧山水" },
  { partIdentifier: "tex-woodgrain", kind: "texture", displayName: "木纹版痕", description: "波状平行纹理，木刻版画/木版的底" },
  { partIdentifier: "tex-craquelure", kind: "texture", displayName: "开裂纹", description: "网状细裂纹，古油画/蛋彩/壁画的岁月肌理" },
  { partIdentifier: "tex-hard-edge", kind: "texture", displayName: "硬边齐色", description: "alpha 二值化，硬边绘画/平涂/风格派的锐利边界" },
  { partIdentifier: "tex-soft-edge", kind: "texture", displayName: "柔边晕影", description: "边缘平方衰减，sfumato 式柔化过渡" },
  { partIdentifier: "tex-fresco", kind: "texture", displayName: "湿壁画矿物颗粒", description: "哑光矿物沉淀颗粒，湿壁画/岩彩的底" },
  { partIdentifier: "tex-spray", kind: "texture", displayName: "喷溅", description: "笔迹外圈散布飞沫点，喷涂/涂鸦/泼洒" },
  { partIdentifier: "tex-scumble", kind: "texture", displayName: "干擦罩染", description: "破碎低覆盖，干笔扫过底层露底" },
];

export interface PaintStrokeComposition {
  readonly kernel: string;
  readonly body?: string;
  readonly capIn?: string;
  readonly capOut?: string;
  readonly textures?: string[];
}

/** 预设笔触样式：全部由基础部件组合而成（skill 默认调这些）。 */
export const PAINT_PRESET_STROKES: ReadonlyArray<{ styleIdentifier: string; displayName: string; composition: PaintStrokeComposition }> = [
  { styleIdentifier: "center-tip", displayName: "中锋", composition: { kernel: "kernel-round", body: "body-uniform", capIn: "cap-round", capOut: "cap-round" } },
  { styleIdentifier: "suspending-needle", displayName: "悬针", composition: { kernel: "kernel-round", body: "body-taper", capIn: "cap-round", capOut: "cap-taper" } },
  { styleIdentifier: "dropping-dew", displayName: "垂露", composition: { kernel: "kernel-vertical", body: "body-uniform", capIn: "cap-taper", capOut: "cap-round" } },
  { styleIdentifier: "side-brush", displayName: "侧锋", composition: { kernel: "kernel-slash", body: "body-uniform", capIn: "cap-taper", capOut: "cap-taper" } },
  { styleIdentifier: "dry-flywhite", displayName: "飞白", composition: { kernel: "kernel-round", body: "body-dry", capIn: "cap-round", capOut: "cap-taper", textures: ["tex-flywhite"] } },
  { styleIdentifier: "wash-bleed", displayName: "晕染", composition: { kernel: "kernel-round", body: "body-wash", textures: ["tex-bleed"] } },
  { styleIdentifier: "double-outline", displayName: "双钩", composition: { kernel: "kernel-round", body: "body-uniform", textures: ["tex-edge"] } },
  { styleIdentifier: "dab-moss", displayName: "点苔", composition: { kernel: "kernel-round", textures: ["tex-grain"] } },
  { styleIdentifier: "square-stele", displayName: "方笔", composition: { kernel: "kernel-square", body: "body-uniform", capIn: "cap-taper", capOut: "cap-taper" } },
  { styleIdentifier: "grain-skip", displayName: "跳笔", composition: { kernel: "kernel-round", body: "body-uniform", textures: ["tex-grain"] } },
  { styleIdentifier: "impasto-oil", displayName: "油画厚涂", composition: { kernel: "kernel-slash", body: "body-uniform", textures: ["tex-impasto", "tex-grain"] } },
  { styleIdentifier: "emboss-relief", displayName: "浮雕", composition: { kernel: "kernel-round", body: "body-uniform", textures: ["tex-emboss"] } },
  /* ── 中国画体系 ── */
  { styleIdentifier: "yousi-line", displayName: "高古游丝描", composition: { kernel: "kernel-round", body: "body-uniform", capIn: "cap-taper", capOut: "cap-taper" } },
  { styleIdentifier: "axe-cut-cun", displayName: "斧劈皴", composition: { kernel: "kernel-chisel", body: "body-dry", textures: ["tex-flywhite"] } },
  { styleIdentifier: "hemp-fiber-cun", displayName: "披麻皴", composition: { kernel: "kernel-round", body: "body-taper", capIn: "cap-round", capOut: "cap-taper", textures: ["tex-flywhite"] } },
  { styleIdentifier: "boneless-wash", displayName: "没骨", composition: { kernel: "kernel-flat", body: "body-wash", textures: ["tex-bleed", "tex-soft-edge"] } },
  { styleIdentifier: "splash-ink", displayName: "泼墨", composition: { kernel: "kernel-drop", body: "body-dab", textures: ["tex-bleed"] } },
  { styleIdentifier: "splash-color", displayName: "泼彩", composition: { kernel: "kernel-drop", body: "body-dab", textures: ["tex-bleed", "tex-soft-edge"] } },
  { styleIdentifier: "flat-mineral", displayName: "青绿重彩平涂", composition: { kernel: "kernel-flat", body: "body-uniform", textures: ["tex-hard-edge", "tex-fresco"] } },
  { styleIdentifier: "outline-fill", displayName: "双钩填彩", composition: { kernel: "kernel-round", body: "body-uniform", textures: ["tex-edge", "tex-hard-edge"] } },
  { styleIdentifier: "gold-mineral", displayName: "金碧描金", composition: { kernel: "kernel-round", body: "body-uniform", textures: ["tex-gold-leaf"] } },
  { styleIdentifier: "tremble-wave", displayName: "颤笔", composition: { kernel: "kernel-round", body: "body-pressure-wave", capIn: "cap-taper", capOut: "cap-taper" } },
  { styleIdentifier: "bristle-fan", displayName: "散锋破笔", composition: { kernel: "kernel-round", body: "body-bristle", textures: ["tex-flywhite"] } },
  /* ── 素描 / 版画 / 古典西画 ── */
  { styleIdentifier: "sketch-hatch", displayName: "素描排线", composition: { kernel: "kernel-round", body: "body-taper", textures: ["tex-hatch"] } },
  { styleIdentifier: "engrave-line", displayName: "铜版刻线", composition: { kernel: "kernel-round", body: "body-uniform", capIn: "cap-taper", capOut: "cap-taper", textures: ["tex-hatch", "tex-hard-edge"] } },
  { styleIdentifier: "woodcut", displayName: "木刻", composition: { kernel: "kernel-chisel", body: "body-uniform", textures: ["tex-woodgrain", "tex-hard-edge"] } },
  { styleIdentifier: "tempera-hatch", displayName: "蛋彩排线", composition: { kernel: "kernel-round", body: "body-taper", capIn: "cap-taper", textures: ["tex-hatch", "tex-craquelure"] } },
  { styleIdentifier: "fresco-mineral", displayName: "湿壁画/岩彩", composition: { kernel: "kernel-flat", body: "body-wash", textures: ["tex-fresco", "tex-craquelure"] } },
  { styleIdentifier: "byzantine-gold", displayName: "金底圣像", composition: { kernel: "kernel-flat", body: "body-uniform", textures: ["tex-gold-leaf", "tex-hard-edge"] } },
  /* ── 印象派及以后 ── */
  { styleIdentifier: "pointillism", displayName: "点彩", composition: { kernel: "kernel-dot-hard", body: "body-dab", textures: ["tex-stipple"] } },
  { styleIdentifier: "broken-color", displayName: "印象派碎笔", composition: { kernel: "kernel-slash", body: "body-dab", textures: ["tex-canvas"] } },
  { styleIdentifier: "pastel-soft", displayName: "粉彩柔化", composition: { kernel: "kernel-round", body: "body-uniform", textures: ["tex-soft-edge", "tex-canvas"] } },
  { styleIdentifier: "scumble-drybrush", displayName: "干擦罩染", composition: { kernel: "kernel-slash", body: "body-dry", textures: ["tex-scumble", "tex-canvas"] } },
  { styleIdentifier: "hard-edge-flat", displayName: "硬边平涂", composition: { kernel: "kernel-flat", body: "body-uniform", textures: ["tex-hard-edge"] } },
  { styleIdentifier: "spray-graffiti", displayName: "喷涂", composition: { kernel: "kernel-round", body: "body-uniform", textures: ["tex-spray"] } },
  { styleIdentifier: "drip-pour", displayName: "滴洒", composition: { kernel: "kernel-drop", body: "body-dab", textures: ["tex-spray"] } },
  { styleIdentifier: "gradient-wash", displayName: "水彩渲染渐变", composition: { kernel: "kernel-flat", body: "body-gradient", textures: ["tex-soft-edge", "tex-bleed"] } },
];

/** 外部完全定义笔触（兜底）：自带 alpha 矩阵核，不依赖部件组合。 */
export interface PaintExternalStrokeDefinition {
  readonly schemaVersion: 1;
  readonly strokeIdentifier: string;
  readonly displayName: string;
  readonly kernelMatrix: { readonly width: number; readonly height: number; readonly cells: number[] };
}

const EXTERNAL_STROKE_MATRIX_MAX_EDGE = 64;

/** 校验并登记外部笔触定义；任何字段非法即拒（fail-closed）。 */
export function parseExternalStrokeDefinition(raw: unknown): PaintExternalStrokeDefinition {
  const candidate = raw as PaintExternalStrokeDefinition;
  if (candidate === null || typeof candidate !== "object") {
    throw new DomainError("paint-invalid-stroke", "外部笔触定义必须是对象");
  }
  if (candidate.schemaVersion !== 1 ||
      typeof candidate.strokeIdentifier !== "string" || candidate.strokeIdentifier.length === 0 ||
      typeof candidate.displayName !== "string" || candidate.displayName.length === 0) {
    throw new DomainError("paint-invalid-stroke", "外部笔触缺 schemaVersion/strokeIdentifier/displayName");
  }
  const matrix = candidate.kernelMatrix;
  if (matrix === null || typeof matrix !== "object" ||
      !Number.isInteger(matrix.width) || !Number.isInteger(matrix.height) ||
      matrix.width <= 0 || matrix.height <= 0 ||
      matrix.width > EXTERNAL_STROKE_MATRIX_MAX_EDGE || matrix.height > EXTERNAL_STROKE_MATRIX_MAX_EDGE ||
      !Array.isArray(matrix.cells) || matrix.cells.length !== matrix.width * matrix.height) {
    throw new DomainError("paint-invalid-stroke", "外部笔触 kernelMatrix 尺寸或 cells 数量非法");
  }
  for (const cell of matrix.cells) {
    if (typeof cell !== "number" || Number.isNaN(cell) || cell < 0 || cell > 1) {
      throw new DomainError("paint-invalid-stroke", "外部笔触 cells 必须是 0..1 的数");
    }
  }
  return candidate;
}

/** 组合校验：返回规范化组合；缺笔核/类别错位/未知部件一律拒绝。 */
export function validateStrokeComposition(
  composition: PaintStrokeComposition,
  availableParts: ReadonlyArray<PaintStrokePart> = PAINT_STROKE_PARTS,
): PaintStrokeComposition {
  const kindByIdentifier = new Map(availableParts.map((part) => [part.partIdentifier, part.kind]));
  const requireKind = (identifier: string, expected: PaintStrokePartKind, slot: string): void => {
    const kind = kindByIdentifier.get(identifier);
    if (kind === undefined) {
      throw new DomainError("paint-invalid-stroke", `未知笔触部件: ${identifier}（${slot}）`);
    }
    if (kind !== expected) {
      throw new DomainError("paint-invalid-stroke", `部件 ${identifier} 是 ${kind}，不能放在 ${slot}（需 ${expected}）`);
    }
  };
  requireKind(composition.kernel, "kernel", "kernel");
  if (composition.body !== undefined) requireKind(composition.body, "body", "body");
  if (composition.capIn !== undefined) requireKind(composition.capIn, "cap", "capIn");
  if (composition.capOut !== undefined) requireKind(composition.capOut, "cap", "capOut");
  for (const texture of composition.textures ?? []) requireKind(texture, "texture", "textures");
  return composition;
}

/* ──────────────────────────────── 笔触渲染 ──────────────────────────────── */

/** 确定性 hash（mulberry32）：同坐标同种子必得同值，保证可复现。 */
function deterministicNoise(x: number, y: number, seed: number): number {
  let state = (x * 0x9e3779b1 + y * 0x85ebca6b + seed * 0xc2b2ae35) >>> 0;
  state = Math.imul(state ^ (state >>> 16), 0x21f0aaad);
  state = Math.imul(state ^ (state >>> 15), 0x735a2d97);
  return ((state ^ (state >>> 15)) >>> 0) / 0xffffffff;
}

function kernelAlphaAt(
  kernel: string,
  normalizedX: number,
  normalizedY: number,
): number {
  const distanceSquared = normalizedX * normalizedX + normalizedY * normalizedY;
  switch (kernel) {
    case "kernel-round":
      return distanceSquared <= 1 ? Math.sqrt(Math.max(0, 1 - distanceSquared)) : 0;
    case "kernel-square":
      return Math.max(Math.abs(normalizedX), Math.abs(normalizedY)) <= 1 ? 1 : 0;
    case "kernel-slash": {
      const d = (normalizedX / 1) ** 2 + (normalizedY / 0.45) ** 2;
      return d <= 1 ? Math.sqrt(Math.max(0, 1 - d)) : 0;
    }
    case "kernel-vertical": {
      const d = (normalizedX / 0.45) ** 2 + (normalizedY / 1) ** 2;
      return d <= 1 ? Math.sqrt(Math.max(0, 1 - d)) : 0;
    }
    case "kernel-dot-hard": {
      // 硬边圆点：内部满覆盖、边缘陡落（点彩/印刷网点）
      const d = Math.sqrt(distanceSquared);
      return d <= 0.82 ? 1 : d <= 1 ? (1 - d) / 0.18 : 0;
    }
    case "kernel-flat": {
      // 扁刷：宽扁椭圆（排刷平涂/没骨铺色）
      const d = (normalizedX / 1.55) ** 2 + (normalizedY / 0.34) ** 2;
      return d <= 1 ? Math.sqrt(Math.max(0, 1 - d)) : 0;
    }
    case "kernel-drop": {
      // 滴溅：半径随角度起伏的不规则液滴团（确定性正弦扰动，同参可复现）
      const angle = Math.atan2(normalizedY, normalizedX);
      const wobble = 0.78 + 0.22 * Math.sin(angle * 5 + 1.3) + 0.12 * Math.sin(angle * 11 + 0.5);
      const d = Math.sqrt(distanceSquared);
      if (d > wobble) return 0;
      return Math.pow(Math.max(0, 1 - (d / wobble) ** 2), 0.8);
    }
    case "kernel-chisel": {
      // 凿刻：斜口平行四边形（木刻刀/斧劈皴）
      const u = normalizedX + 0.35 * normalizedY;
      return Math.abs(u) <= 1 && Math.abs(normalizedY) <= 0.55 ? 1 : 0;
    }
    default:
      throw new DomainError("paint-invalid-stroke", `未实现的笔核: ${kernel}`);
  }
}

export interface PaintStrokeRenderInput {
  readonly pixels: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** 路径采样点（像素坐标；单点即成"点"）。 */
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number; readonly pressure?: number }>;
  readonly size: number;
  readonly color: string;
  readonly composition: PaintStrokeComposition;
  /** 外部笔触矩阵核（兜底路径；给了它则忽略 composition.kernel）。 */
  readonly externalKernel?: { readonly width: number; readonly height: number; readonly cells: readonly number[] };
  readonly seed?: number;
}

/** 沿路径把笔触 alpha 叠进像素缓冲（正常 over 合成）。就地修改 pixels。 */
export function renderStrokeOntoPixels(input: PaintStrokeRenderInput): void {
  const { pixels, width, height, points, size, composition, externalKernel } = input;
  if (!Number.isFinite(size) || size <= 0 || size > PAINT_CANVAS_MAX_EDGE) {
    throw new DomainError("paint-invalid-stroke", `笔触尺寸非法: ${size}`);
  }
  if (points.length === 0) {
    throw new DomainError("paint-invalid-stroke", "笔触路径至少一个点");
  }
  const seed = input.seed ?? 7;
  const [red, green, blue, colorAlpha] = parseHexColor(input.color);
  // 沿折线按 ~size/3 间距重采样，压力线性插值；dx/dy 为采样点的行进方向（厚涂脊线/浮雕光照用）
  const samples: { x: number; y: number; pressure: number; t: number; dx: number; dy: number; distanceAlong: number }[] = [];
  const spacing = Math.max(1, size / 3);
  let accumulated = 0;
  let totalLength = 0;
  for (let index = 1; index < points.length; index += 1) {
    totalLength += Math.hypot(points[index]!.x - points[index - 1]!.x, points[index]!.y - points[index - 1]!.y);
  }
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    const next = points[Math.min(index + 1, points.length - 1)]!;
    const previousForDirection = points[Math.max(index - 1, 0)]!;
    const directionLength = Math.hypot(next.x - previousForDirection.x, next.y - previousForDirection.y);
    const dx = directionLength === 0 ? 1 : (next.x - previousForDirection.x) / directionLength;
    const dy = directionLength === 0 ? 0 : (next.y - previousForDirection.y) / directionLength;
    if (index === 0) {
      samples.push({ x: point.x, y: point.y, pressure: point.pressure ?? 1, t: 0, dx, dy, distanceAlong: 0 });
      continue;
    }
    const previous = points[index - 1]!;
    const segmentLength = Math.hypot(point.x - previous.x, point.y - previous.y);
    const steps = Math.max(1, Math.round(segmentLength / spacing));
    for (let step = 1; step <= steps; step += 1) {
      const ratio = step / steps;
      accumulated += segmentLength / steps;
      samples.push({
        x: previous.x + (point.x - previous.x) * ratio,
        y: previous.y + (point.y - previous.y) * ratio,
        pressure: (previous.pressure ?? 1) + ((point.pressure ?? 1) - (previous.pressure ?? 1)) * ratio,
        t: totalLength === 0 ? 0 : accumulated / totalLength,
        dx, dy,
        distanceAlong: accumulated,
      });
    }
  }
  const radius = size / 2;
  const textures = composition.textures ?? [];
  const hasEdgeTexture = textures.includes("tex-edge");
  const hasImpasto = textures.includes("tex-impasto");
  const hasEmboss = textures.includes("tex-emboss");
  const hasSpray = textures.includes("tex-spray");
  const hasGoldLeaf = textures.includes("tex-gold-leaf");
  const hasHardEdge = textures.includes("tex-hard-edge");
  /** 喷溅需要把采样半径外扩（飞沫落在笔核之外）。 */
  const radiusBoost = hasSpray ? 1.9 : 1;
  /** 定向光（左上）：厚涂脊线与浮雕共用同一光源，保证质感之间不打架。 */
  const LIGHT_X = -0.7071;
  const LIGHT_Y = -0.7071;
  const alphaAt = (normalizedX: number, normalizedY: number): number => {
    if (externalKernel !== undefined) {
      const matrixX = Math.floor(((normalizedX + 1) / 2) * externalKernel.width);
      const matrixY = Math.floor(((normalizedY + 1) / 2) * externalKernel.height);
      return matrixX < 0 || matrixY < 0 || matrixX >= externalKernel.width || matrixY >= externalKernel.height
        ? 0
        : externalKernel.cells[matrixY * externalKernel.width + matrixX]!;
    }
    return kernelAlphaAt(composition.kernel, normalizedX, normalizedY);
  };
  for (const sample of samples) {
    // 行笔调制：粗细（半径倍率）与不透明度
    let radiusScale = sample.pressure;
    let opacity = 1;
    if (composition.body === "body-taper") radiusScale *= 1 - 0.85 * sample.t;
    if (composition.body === "body-dry") {
      opacity *= 1 - 0.6 * sample.t;
      radiusScale *= 1 - 0.3 * sample.t;
    }
    if (composition.body === "body-pressure-wave") {
      // 顿挫颤笔：粗细沿程三次起伏
      radiusScale *= 0.72 + 0.28 * Math.sin(sample.t * Math.PI * 6);
    }
    if (composition.body === "body-splash") {
      // 泼墨：浓淡粗细随机起伏（确定性噪声，同参可复现）
      const distanceKey = Math.round(sample.distanceAlong * 4);
      radiusScale *= 0.75 + 0.55 * deterministicNoise(distanceKey, 0, seed + 3);
      opacity *= 0.5 + 0.5 * deterministicNoise(0, distanceKey, seed + 7);
    }
    if (composition.body === "body-dab") {
      // 断续点染：行程切成离散单元，单元间隔处不出墨
      const period = Math.max(size * 0.9, 2);
      const phase = (sample.distanceAlong % period) / period;
      if (phase >= 0.62) continue;
      radiusScale *= 1 - 0.2 * phase;
    }
    // 起收笔
    if (composition.capIn === "cap-taper") radiusScale *= Math.min(1, 0.2 + sample.t * 8);
    if (composition.capOut === "cap-taper") radiusScale *= Math.min(1, 0.2 + (1 - sample.t) * 8);
    if (radiusScale <= 0.02) continue;
    const sampleRadius = Math.max(0.5, radius * radiusScale);
    const boundingRadius = sampleRadius * radiusBoost;
    const minX = Math.max(0, Math.floor(sample.x - boundingRadius - 1));
    const maxX = Math.min(width - 1, Math.ceil(sample.x + boundingRadius + 1));
    const minY = Math.max(0, Math.floor(sample.y - boundingRadius - 1));
    const maxY = Math.min(height - 1, Math.ceil(sample.y + boundingRadius + 1));
    for (let pixelY = minY; pixelY <= maxY; pixelY += 1) {
      for (let pixelX = minX; pixelX <= maxX; pixelX += 1) {
        const normalizedX = (pixelX + 0.5 - sample.x) / sampleRadius;
        const normalizedY = (pixelY + 0.5 - sample.y) / sampleRadius;
        let alpha = alphaAt(normalizedX, normalizedY);
        if (alpha <= 0 && hasSpray) {
          // 喷溅：笔核之外（半径 boost 范围内）散布稀疏飞沫点
          const sprayDistance = Math.sqrt(normalizedX * normalizedX + normalizedY * normalizedY);
          if (sprayDistance <= radiusBoost) {
            const droplet = deterministicNoise(pixelX * 7 + 13, pixelY * 7 + 5, seed + 31);
            alpha = droplet < 0.05 ? 0.55 : 0;
          }
        }
        if (alpha <= 0) continue;
        if (composition.body === "body-wash") {
          // 晕染：边缘软衰减
          alpha *= Math.max(0, 1 - (normalizedX * normalizedX + normalizedY * normalizedY)) * 0.7;
        }
        // 横向局部坐标（相对行进方向）：排线/散锋/渲染渐变/厚涂脊线用
        const across = normalizedX * -sample.dy + normalizedY * sample.dx;
        if (composition.body === "body-bristle") {
          // 散锋：沿横向切成多丝，丝间漏底
          const bristleCount = Math.max(2, Math.round(size / 2.5));
          const stripe = across * bristleCount;
          const fraction = stripe - Math.floor(stripe);
          alpha *= fraction < 0.62 ? 1 : 0.12;
        }
        if (composition.body === "body-gradient") {
          // 渲染渐变：横向由浓到淡
          alpha *= Math.max(0, Math.min(1, 0.55 + across * 0.85));
        }
        if (hasEdgeTexture) {
          // 双钩：只留轮廓环带（窄环带让相邻戳记的环并入连续轮廓，不成串珠）
          const distance = Math.sqrt(normalizedX * normalizedX + normalizedY * normalizedY);
          alpha = distance > 0.72 && distance <= 1 ? alpha : 0;
        }
        for (const texture of textures) {
          if (texture === "tex-flywhite") {
            const streak = deterministicNoise(Math.floor(normalizedX * 2), pixelY, seed);
            alpha *= streak < 0.42 ? 0.15 : 1;
          } else if (texture === "tex-bleed") {
            alpha *= 0.55 + 0.45 * deterministicNoise(pixelX, pixelY, seed + 11);
          } else if (texture === "tex-grain") {
            alpha *= deterministicNoise(pixelX, pixelY, seed + 23) < 0.18 ? 0 : 1;
          } else if (texture === "tex-hatch") {
            // 排线：沿横向切成细密平行线（一笔变一排线）
            const bandCount = Math.max(3, Math.round(size / 2));
            alpha *= Math.sin(across * Math.PI * bandCount) > -0.2 ? 1 : 0.25;
          } else if (texture === "tex-stipple") {
            // 点刻颗粒：覆盖转为均匀点阵（点彩派）
            const grid = Math.max(2, Math.round(size / 4));
            const cellX = (((pixelX % grid) + grid) % grid) / grid - 0.5;
            const cellY = (((pixelY % grid) + grid) % grid) / grid - 0.5;
            alpha *= cellX * cellX + cellY * cellY <= 0.1 ? 1 : 0;
          } else if (texture === "tex-canvas") {
            // 画布织纹：经纬交织的哑光起伏
            alpha *= 0.8 + 0.2 *
              Math.abs(Math.sin((pixelX * Math.PI) / 2.5)) * Math.abs(Math.sin((pixelY * Math.PI) / 2.5));
          } else if (texture === "tex-woodgrain") {
            // 木纹版痕：波状平行纹理
            alpha *= Math.sin(pixelY * 0.9 + Math.sin(pixelX * 0.12) * 2.5) > 0.2 ? 1 : 0.55;
          } else if (texture === "tex-craquelure") {
            // 开裂纹：两组近阈噪声带叠成网状细裂
            const crackA = deterministicNoise(pixelX * 3, pixelY * 3, seed + 41);
            const crackB = deterministicNoise(pixelX * 5 + 17, pixelY * 5 + 3, seed + 43);
            alpha *= (crackA > 0.47 && crackA < 0.53) || (crackB > 0.485 && crackB < 0.515) ? 0.3 : 1;
          } else if (texture === "tex-soft-edge") {
            // 柔边晕影：平方衰减软化边缘（sfumato）
            alpha *= alpha;
          } else if (texture === "tex-fresco") {
            // 湿壁画：哑光矿物沉淀颗粒
            alpha *= 0.72 + 0.28 * deterministicNoise(pixelX, pixelY, seed + 53);
          } else if (texture === "tex-scumble") {
            // 干擦罩染：破碎低覆盖
            alpha *= 0.4 + 0.5 * deterministicNoise(pixelX * 2, pixelY * 2, seed + 61);
          } else if (texture === "tex-spray") {
            // 笔核内的喷涂：细颗粒雾化
            alpha *= 0.6 + 0.4 * deterministicNoise(pixelX * 3 + 1, pixelY * 3 + 9, seed + 31);
          }
        }
        if (hasHardEdge) {
          // 硬边：最后统一二值化（硬边绘画/平涂的锐利边界）
          alpha = alpha >= 0.35 ? 1 : 0;
        }
        alpha *= opacity;
        if (composition.body === "body-dry") {
          alpha *= deterministicNoise(pixelX, pixelY, seed + 5) < 0.3 * (0.4 + sample.t) ? 0 : 1;
        }
        if (alpha <= 0) continue;
        // 光照类肌理只调明暗不动 alpha：厚涂沿脊线堆料，浮雕按方向导数起伏
        let rgbScaleRed = 1;
        let rgbScaleGreen = 1;
        let rgbScaleBlue = 1;
        if (hasImpasto) {
          // 脊线在笔触中脊：沿法向偏离中脊越远越暗，迎光（左上）一侧提亮
          const facingLight = normalizedX * LIGHT_X + normalizedY * LIGHT_Y;
          const impastoScale = 1 + 0.45 * alpha * (facingLight - 0.3 * Math.abs(across));
          rgbScaleRed *= impastoScale;
          rgbScaleGreen *= impastoScale;
          rgbScaleBlue *= impastoScale;
        }
        if (hasEmboss) {
          const shifted = alphaAt(normalizedX - LIGHT_X * 0.35, normalizedY - LIGHT_Y * 0.35);
          const embossScale = 1 + 1.4 * (shifted - alphaAt(normalizedX, normalizedY));
          rgbScaleRed *= embossScale;
          rgbScaleGreen *= embossScale;
          rgbScaleBlue *= embossScale;
        }
        if (hasGoldLeaf) {
          // 金箔：暖金偏色（压蓝提红黄）并带斑驳
          const patch = 0.85 + 0.3 * deterministicNoise(pixelX * 2, pixelY * 2, seed + 71);
          rgbScaleRed *= 1.18 * patch;
          rgbScaleGreen *= 1.06 * patch;
          rgbScaleBlue *= 0.78 * patch;
        }
        const targetOffset = (pixelY * width + pixelX) * 4;
        const effectiveAlpha = (colorAlpha / 255) * alpha;
        const existingAlpha = pixels[targetOffset + 3]! / 255;
        const outAlpha = effectiveAlpha + existingAlpha * (1 - effectiveAlpha);
        if (outAlpha <= 0) continue;
        for (let channel = 0; channel < 3; channel += 1) {
          const baseChannel = channel === 0 ? red : channel === 1 ? green : blue;
          const channelScale = channel === 0 ? rgbScaleRed : channel === 1 ? rgbScaleGreen : rgbScaleBlue;
          const sourceChannel = Math.max(0, Math.min(255, Math.round(baseChannel * channelScale)));
          pixels[targetOffset + channel] = Math.round(
            (sourceChannel * effectiveAlpha + pixels[targetOffset + channel]! * existingAlpha * (1 - effectiveAlpha)) / outAlpha,
          );
        }
        pixels[targetOffset + 3] = Math.round(outAlpha * 255);
      }
    }
  }
}
