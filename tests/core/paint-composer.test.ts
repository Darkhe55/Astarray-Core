/**
 * PAINT-01（2026-12-13）：实验「图像合成与作画」的引擎与工具测试。
 *
 * 覆盖：
 * ① 矢量模式：合法场景渲染 SVG；白名单外属性/几何注入面 fail-closed；
 * ② 像素块模式：建画布 → 逐块放（调色板索引编码）→ finalize 出合法 PNG；
 *    排他新建不覆盖；inspect 如实报告缺失块；
 * ③ 笔触部件：组合校验 fail-closed；同参渲染确定性（同种子同像素）；
 *    putStroke 改变画布内容；
 * ④ 外部笔触兜底：合法定义登记；坏 schema 拒绝；登记后可按标识调用。
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { SideEffectNoneError } from "../../packages/core/src/core/errors.js";
import {
  PAINT_PRESET_STROKES,
  PAINT_STROKE_PARTS,
  composeCanvasPixels,
  encodeRgbaToPng,
  parseExternalStrokeDefinition,
  renderVectorSceneToSvg,
  validateStrokeComposition,
} from "../../packages/core/src/tools/paint-composer.js";
import {
  executePaintCompose,
  listRegisteredExternalStrokes,
  readPaintCanvasForInspection,
  type PaintComposeToolContext,
} from "../../packages/core/src/tools/paint-tool.js";
import { WorkspaceBoundary } from "../../packages/core/src/tools/workspace-boundary.js";

const directories: string[] = [];
afterEach(async () => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true });
    }
  }
});

async function makeContext(): Promise<PaintComposeToolContext & { workspaceRoot: string }> {
  const workspaceRoot = await mkdtemp(path.join(tmpdir(), "paint-workspace-"));
  const stateDirectory = await mkdtemp(path.join(tmpdir(), "paint-state-"));
  directories.push(workspaceRoot, stateDirectory);
  return {
    workspaceRoot,
    workspaceBoundary: new WorkspaceBoundary(workspaceRoot),
    stateDirectory,
  };
}

async function call(
  context: PaintComposeToolContext,
  args: Record<string, unknown>,
) {
  return await executePaintCompose(JSON.stringify(args), context);
}

describe("PAINT-01 ① 矢量模式", () => {
  it("合法场景渲染为 SVG，形状与属性齐全", async () => {
    const context = await makeContext();
    const result = await call(context, {
      action: "renderVector",
      outputPath: "out/scene.svg",
      scene: {
        width: 100,
        height: 80,
        background: "#f5f7fa",
        shapes: [
          { kind: "rect", attributes: { x: 4, y: 4, width: 40, height: 30, fill: "#8899aa" } },
          { kind: "circle", attributes: { cx: 60, cy: 40, r: 12, stroke: "none", fill: "rgb(10,20,30)" } },
          { kind: "path", attributes: { d: "M 0 0 L 10 10 z", stroke: "#000000", fill: "none" } },
        ],
      },
    });
    expect(result.isSideEffectFree).toBe(false);
    const svg = await readFile(path.join(context.workspaceRoot, "out", "scene.svg"), "utf8");
    expect(svg).toContain("<rect");
    expect(svg).toContain("<circle");
    expect(svg).toContain("<path");
    expect(svg).toContain('d="M 0 0 L 10 10 z"');
    expect(result.producedArtifacts?.[0]?.artifactType).toBe("paint-vector-svg");
  });

  it("白名单外属性与几何注入面 fail-closed", () => {
    expect(() =>
      renderVectorSceneToSvg({
        width: 10,
        height: 10,
        shapes: [{ kind: "rect", attributes: { x: 0, y: 0, width: 1, height: 1, onclick: "alert(1)" } }],
      }),
    ).toThrowError(/白名单/);
    expect(() =>
      renderVectorSceneToSvg({
        width: 10,
        height: 10,
        shapes: [{ kind: "path", attributes: { d: "M0 0<script>" } }],
      }),
    ).toThrowError(/非法字符/);
    expect(() =>
      renderVectorSceneToSvg({
        width: 10,
        height: 10,
        shapes: [{ kind: "script", attributes: {} } as never],
      }),
    ).toThrowError(/未知矢量形状/);
  });

  it("排他新建：同路径第二次渲染被拒绝且确定无副作用", async () => {
    const context = await makeContext();
    const scene = { width: 8, height: 8, shapes: [{ kind: "rect", attributes: { x: 0, y: 0, width: 8, height: 8 } }] };
    await call(context, { action: "renderVector", outputPath: "dup.svg", scene });
    await expect(call(context, { action: "renderVector", outputPath: "dup.svg", scene }))
      .rejects.toBeInstanceOf(SideEffectNoneError);
  });
});

describe("PAINT-01 ② 像素块模式", () => {
  async function createSmallCanvas(context: PaintComposeToolContext, identifier = "cv-a") {
    await call(context, {
      action: "createCanvas",
      canvasIdentifier: identifier,
      width: 8,
      height: 8,
      tileSize: 4,
      background: "ffffffff",
      palette: ["ffffffff", "000000ff"],
    });
  }

  it("调色板索引块 → finalize 出合法 PNG；inspect 如实报告进度", async () => {
    const context = await makeContext();
    await createSmallCanvas(context);
    const before = await call(context, { action: "inspect", canvasIdentifier: "cv-a" });
    expect(before.outputText).toContain("0/4");
    await call(context, {
      action: "putTile",
      canvasIdentifier: "cv-a",
      tileX: 0,
      tileY: 0,
      encoding: "palette-index",
      rows: ["1111", "1001", "1001", "1111"],
    });
    const after = await call(context, { action: "inspect", canvasIdentifier: "cv-a" });
    expect(after.outputText).toContain("1/4");
    expect(after.outputText).toContain("0,1");
    const finalized = await call(context, {
      action: "finalize",
      canvasIdentifier: "cv-a",
      outputPath: "art/board.png",
    });
    const png = await readFile(path.join(context.workspaceRoot, "art", "board.png"));
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(png.readUInt32BE(16)).toBe(8); // IHDR width
    expect(png.readUInt32BE(20)).toBe(8); // IHDR height
    expect(finalized.outputText).toContain("1/4");
    expect(finalized.producedArtifacts?.[0]?.artifactType).toBe("paint-canvas-png");
  });

  it("非法块编码/越界坐标 fail-closed；画布重复创建报无副作用", async () => {
    const context = await makeContext();
    await createSmallCanvas(context);
    await expect(
      call(context, {
        action: "putTile",
        canvasIdentifier: "cv-a",
        tileX: 9,
        tileY: 0,
        encoding: "palette-index",
        rows: ["0000", "0000", "0000", "0000"],
      }),
    ).rejects.toThrowError(/越界/);
    await expect(
      call(context, {
        action: "putTile",
        canvasIdentifier: "cv-a",
        tileX: 0,
        tileY: 0,
        encoding: "palette-index",
        rows: ["zzzz", "0000", "0000", "0000"],
      }),
    ).rejects.toThrowError(/调色板索引越界/);
    await expect(createSmallCanvas(context)).rejects.toBeInstanceOf(SideEffectNoneError);
  });

  it("encodeRgbaToPng 拒绝尺寸不符的缓冲（fail-closed）", () => {
    expect(() => encodeRgbaToPng(4, 4, new Uint8Array(3))).toThrowError(/尺寸/);
  });
});

describe("PAINT-01 ③ 笔触部件组合", () => {
  it("组合校验：缺笔核、未知部件、类别错位一律拒绝", () => {
    expect(() => validateStrokeComposition({ kernel: "kernel-nope" })).toThrowError(/未知笔触部件/);
    expect(() =>
      validateStrokeComposition({ kernel: "body-uniform" }),
    ).toThrowError(/不能放在 kernel/);
    expect(() =>
      validateStrokeComposition({ kernel: "kernel-round", textures: ["kernel-square"] }),
    ).toThrowError(/不能放在 textures/);
    const ok = validateStrokeComposition({
      kernel: "kernel-round",
      body: "body-dry",
      capOut: "cap-taper",
      textures: ["tex-flywhite"],
    });
    expect(ok.kernel).toBe("kernel-round");
  });

  it("预设样式全部通过组合校验（skill 默认调用的面必须始终可用）", () => {
    for (const preset of PAINT_PRESET_STROKES) {
      expect(() => validateStrokeComposition(preset.composition)).not.toThrow();
    }
    const partIds = new Set(PAINT_STROKE_PARTS.map((part) => part.partIdentifier));
    for (const preset of PAINT_PRESET_STROKES) {
      const composition = preset.composition;
      for (const identifier of [
        composition.kernel,
        composition.body,
        composition.capIn,
        composition.capOut,
        ...(composition.textures ?? []),
      ].filter((value): value is string => value !== undefined)) {
        expect(partIds.has(identifier), `${preset.styleIdentifier} 引用未登记部件 ${identifier}`).toBe(true);
      }
    }
  });

  it("putStroke 改变画布内容且同参确定（同种子同像素）", async () => {
    const context = await makeContext();
    for (const identifier of ["stroke-a", "stroke-b"]) {
      await call(context, {
        action: "createCanvas",
        canvasIdentifier: identifier,
        width: 32,
        height: 16,
        tileSize: 8,
        background: "ffffffff",
      });
      await call(context, {
        action: "putStroke",
        canvasIdentifier: identifier,
        points: [{ x: 4, y: 8 }, { x: 28, y: 8 }],
        size: 6,
        color: "102030ff",
        styleRef: "dry-flywhite",
      });
    }
    const a = await readPaintCanvasForInspection(context.stateDirectory, "stroke-a");
    const b = await readPaintCanvasForInspection(context.stateDirectory, "stroke-b");
    expect(Object.keys(a.tiles).length).toBeGreaterThan(0);
    expect(a.tiles).toEqual(b.tiles); // 确定性：同参数同结果
    const pixels = composeCanvasPixels(a);
    const hasDarkPixel = Array.from({ length: pixels.length / 4 }, (_, index) => pixels[index * 4]!)
      .some((channel) => channel < 200);
    expect(hasDarkPixel, "笔触应在画布上留下深色像素").toBe(true);
  });

  it("带笔触的 putTile：块内容与笔触同时落盘", async () => {
    const context = await makeContext();
    await call(context, {
      action: "createCanvas",
      canvasIdentifier: "cv-tile-stroke",
      width: 8,
      height: 8,
      tileSize: 4,
      background: "ffffffff",
    });
    const result = await call(context, {
      action: "putTile",
      canvasIdentifier: "cv-tile-stroke",
      tileX: 1,
      tileY: 1,
      encoding: "rgba-hex",
      rows: ["ff0000ff,ff0000ff,ff0000ff,ff0000ff", "ff0000ff,ff0000ff,ff0000ff,ff0000ff", "ff0000ff,ff0000ff,ff0000ff,ff0000ff", "ff0000ff,ff0000ff,ff0000ff,ff0000ff"],
      color: "000000ff",
      styleRef: "dab-moss",
    });
    expect(result.outputText).toContain("按笔触合成");
    const document = await readPaintCanvasForInspection(context.stateDirectory, "cv-tile-stroke");
    expect(document.tiles["1,1"]).toBeDefined();
  });
});

describe("PAINT-01 ④ 外部笔触兜底", () => {
  const validDefinition = {
    schemaVersion: 1,
    strokeIdentifier: "ext-splash",
    displayName: "泼墨",
    kernelMatrix: {
      width: 2,
      height: 2,
      cells: [1, 0.5, 0.5, 0],
    },
  };

  it("坏 schema 拒绝（cells 越界/尺寸不符/缺字段）", () => {
    expect(() => parseExternalStrokeDefinition(null)).toThrowError(/必须是对象/);
    expect(() =>
      parseExternalStrokeDefinition({ ...validDefinition, kernelMatrix: { width: 2, height: 2, cells: [1, 2, 0, 0] } }),
    ).toThrowError(/0\.\.1/);
    expect(() =>
      parseExternalStrokeDefinition({ ...validDefinition, kernelMatrix: { width: 3, height: 2, cells: [0, 0, 0, 0] } }),
    ).toThrowError(/cells 数量非法/);
    expect(() => parseExternalStrokeDefinition({ ...validDefinition, displayName: "" }))
      .toThrowError(/displayName/);
  });

  it("登记后可按 externalStrokeIdentifier 调用；同名重复登记拒绝", async () => {
    const context = await makeContext();
    const registered = await call(context, { action: "loadExternalStroke", definition: validDefinition });
    expect(registered.outputText).toContain("ext-splash");
    expect(await listRegisteredExternalStrokes(context.stateDirectory)).toEqual(["ext-splash"]);
    await expect(call(context, { action: "loadExternalStroke", definition: validDefinition }))
      .rejects.toBeInstanceOf(SideEffectNoneError);

    await call(context, {
      action: "createCanvas",
      canvasIdentifier: "cv-ext",
      width: 16,
      height: 16,
      tileSize: 8,
      background: "ffffffff",
    });
    await call(context, {
      action: "putStroke",
      canvasIdentifier: "cv-ext",
      points: [{ x: 8, y: 8 }],
      size: 8,
      color: "000000ff",
      externalStrokeIdentifier: "ext-splash",
    });
    const document = await readPaintCanvasForInspection(context.stateDirectory, "cv-ext");
    expect(Object.keys(document.tiles).length).toBeGreaterThan(0);
    // 矩阵右下格 alpha=0 ⇒ 中心点右下像素应保持背景白
    const pixels = composeCanvasPixels(document);
    const bottomRightOffset = (9 * 16 + 9) * 4;
    expect(pixels[bottomRightOffset]).toBe(255);
    const listed = await call(context, { action: "listStrokes" });
    expect(listed.outputText).toContain("ext-splash");
  });

  it("未登记的外部笔触标识调用即拒（fail-closed）", async () => {
    const context = await makeContext();
    await call(context, {
      action: "createCanvas",
      canvasIdentifier: "cv-miss",
      width: 8,
      height: 8,
      tileSize: 4,
      background: "ffffffff",
    });
    await expect(
      call(context, {
        action: "putStroke",
        canvasIdentifier: "cv-miss",
        points: [{ x: 4, y: 4 }],
        size: 4,
        color: "000000ff",
        externalStrokeIdentifier: "never-registered",
      }),
    ).rejects.toThrowError(/未登记/);
  });

  it("listStrokeParts 输出部件目录与组合规则", async () => {
    const context = await makeContext();
    const result = await call(context, { action: "listStrokeParts" });
    expect(result.outputText).toContain("kernel-round");
    expect(result.outputText).toContain("tex-flywhite");
    expect(result.outputText).toContain("kernel 恰好 1 个");
  });
});

describe("PAINT-01 ⑤ 油画厚涂 / 浮雕 / 矢量渐变", () => {
  it("厚涂与浮雕预设通过组合校验，且渲染结果与普通中锋不同（光照确实生效）", async () => {
    const context = await makeContext();
    const rendered: Record<string, string> = {};
    for (const styleRef of ["center-tip", "impasto-oil", "emboss-relief"]) {
      const canvasIdentifier = `light-${styleRef}`;
      await call(context, {
        action: "createCanvas", canvasIdentifier,
        width: 64, height: 16, tileSize: 8, background: "f7f5f0ff",
      });
      await call(context, {
        action: "putStroke", canvasIdentifier,
        points: [{ x: 8, y: 8 }, { x: 56, y: 8 }],
        size: 10, color: "3a5a8cff", styleRef,
      });
      const document = await readPaintCanvasForInspection(context.stateDirectory, canvasIdentifier);
      rendered[styleRef] = JSON.stringify(document.tiles);
    }
    expect(rendered["impasto-oil"]).not.toBe(rendered["center-tip"]);
    expect(rendered["emboss-relief"]).not.toBe(rendered["center-tip"]);
    expect(rendered["impasto-oil"]).not.toBe(rendered["emboss-relief"]);
    // 厚涂（圆核 + tex-impasto）：笔触上沿（迎光）应比下沿更亮
    await call(context, {
      action: "createCanvas", canvasIdentifier: "light-impasto-round",
      width: 64, height: 16, tileSize: 8, background: "f7f5f0ff",
    });
    await call(context, {
      action: "putStroke", canvasIdentifier: "light-impasto-round",
      points: [{ x: 8, y: 8 }, { x: 56, y: 8 }],
      size: 10, color: "3a5a8cff",
      composition: { kernel: "kernel-round", textures: ["tex-impasto"] },
    });
    const impasto = await readPaintCanvasForInspection(context.stateDirectory, "light-impasto-round");
    const pixels = composeCanvasPixels(impasto);
    const channelAt = (x: number, y: number) => pixels[(y * 64 + x) * 4]!;
    // 同覆盖率的对称点（ny=-0.5/+0.5）：上沿迎光提亮、下沿背光压暗
    expect(channelAt(32, 5)).toBeGreaterThan(channelAt(32, 10));
  });

  it("linearGradient：声明后可引用，未声明引用/重复标识/单点色标均拒绝", () => {
    const svg = renderVectorSceneToSvg({
      width: 100, height: 60,
      gradients: [{
        identifier: "sky",
        from: [0, 0],
        to: [0, 60],
        stops: [
          { offset: 0, color: "#31456e" },
          { offset: 1, color: "#dfe8f2", opacity: 0.9 },
        ],
      }],
      shapes: [{ kind: "rect", attributes: { x: 0, y: 0, width: 100, height: 60, fill: "url(#sky)" } }],
    });
    expect(svg).toContain("<linearGradient");
    expect(svg).toContain('fill="url(#sky)"');
    expect(() =>
      renderVectorSceneToSvg({
        width: 10, height: 10,
        shapes: [{ kind: "rect", attributes: { x: 0, y: 0, width: 1, height: 1, fill: "url(#ghost)" } }],
      }),
    ).toThrowError(/未声明的渐变/);
    expect(() =>
      renderVectorSceneToSvg({
        width: 10, height: 10,
        gradients: [
          { identifier: "dup", from: [0, 0], to: [1, 1], stops: [{ offset: 0, color: "#000000" }, { offset: 1, color: "#ffffff" }] },
          { identifier: "dup", from: [0, 0], to: [1, 1], stops: [{ offset: 0, color: "#000000" }, { offset: 1, color: "#ffffff" }] },
        ],
        shapes: [{ kind: "rect", attributes: { x: 0, y: 0, width: 1, height: 1 } }],
      }),
    ).toThrowError(/渐变标识重复/);
    expect(() =>
      renderVectorSceneToSvg({
        width: 10, height: 10,
        gradients: [{ identifier: "thin", from: [0, 0], to: [1, 1], stops: [{ offset: 0, color: "#000000" }] }],
        shapes: [{ kind: "rect", attributes: { x: 0, y: 0, width: 1, height: 1 } }],
      }),
    ).toThrowError(/至少需要两个色标/);
    expect(() =>
      renderVectorSceneToSvg({
        width: 10, height: 10,
        shapes: [{ kind: "rect", attributes: { x: 0, y: 0, width: 1, height: 1, fill: "url(javascript:1)" } }],
      }),
    ).toThrowError(/url 引用格式/);
  });
});

describe("PAINT-01 ⑥ 部件扩展：皴法/点彩/排线/木刻/金箔/喷溅等", () => {
  it("全部预设引用的部件均已登记、类别归位，标识符不重复", () => {
    const partIdentifiers = new Set(PAINT_STROKE_PARTS.map((part) => part.partIdentifier));
    expect(partIdentifiers.size).toBe(PAINT_STROKE_PARTS.length);
    const styleIdentifiers = new Set(PAINT_PRESET_STROKES.map((preset) => preset.styleIdentifier));
    expect(styleIdentifiers.size).toBe(PAINT_PRESET_STROKES.length);
    for (const preset of PAINT_PRESET_STROKES) {
      expect(() => validateStrokeComposition(preset.composition)).not.toThrow();
    }
    // 新部件按类别齐全：4 新笔核 / 5 新行笔 / 11 新肌理
    for (const kernel of ["kernel-dot-hard", "kernel-flat", "kernel-drop", "kernel-chisel"]) {
      expect(PAINT_STROKE_PARTS.find((part) => part.partIdentifier === kernel)?.kind).toBe("kernel");
    }
    for (const body of ["body-bristle", "body-pressure-wave", "body-dab", "body-splash", "body-gradient"]) {
      expect(PAINT_STROKE_PARTS.find((part) => part.partIdentifier === body)?.kind).toBe("body");
    }
    for (const texture of [
      "tex-hatch", "tex-stipple", "tex-canvas", "tex-gold-leaf", "tex-woodgrain",
      "tex-craquelure", "tex-hard-edge", "tex-soft-edge", "tex-fresco", "tex-spray", "tex-scumble",
    ]) {
      expect(PAINT_STROKE_PARTS.find((part) => part.partIdentifier === texture)?.kind).toBe("texture");
    }
  });

  async function renderPreset(context: Awaited<ReturnType<typeof makeContext>>, styleRef: string, canvasIdentifier: string) {
    await call(context, {
      action: "createCanvas", canvasIdentifier,
      width: 64, height: 16, tileSize: 8, background: "f7f5f0ff",
    });
    await call(context, {
      action: "putStroke", canvasIdentifier,
      points: [{ x: 8, y: 8 }, { x: 56, y: 8 }],
      size: 10, color: "3a5a8cff", styleRef,
    });
    const document = await readPaintCanvasForInspection(context.stateDirectory, canvasIdentifier);
    return { document, pixels: composeCanvasPixels(document) };
  }

  it("新预设渲染均与中锋不同，且同参重渲染逐字节一致（确定性）", async () => {
    const context = await makeContext();
    const baseline = JSON.stringify((await renderPreset(context, "center-tip", "base")).document.tiles);
    const newStyles = [
      "yousi-line", "axe-cut-cun", "hemp-fiber-cun", "boneless-wash", "splash-ink",
      "flat-mineral", "outline-fill", "gold-mineral", "tremble-wave", "bristle-fan",
      "sketch-hatch", "engrave-line", "woodcut", "tempera-hatch", "fresco-mineral",
      "byzantine-gold", "pointillism", "broken-color", "pastel-soft", "scumble-drybrush",
      "hard-edge-flat", "spray-graffiti", "drip-pour", "gradient-wash",
    ];
    const fingerprints = new Set<string>();
    for (const styleRef of newStyles) {
      const first = await renderPreset(context, styleRef, `p3-${styleRef}-a`);
      const second = await renderPreset(context, styleRef, `p3-${styleRef}-b`);
      const fingerprint = JSON.stringify(first.document.tiles);
      expect(JSON.stringify(second.document.tiles)).toBe(fingerprint);
      expect(fingerprint).not.toBe(baseline);
      fingerprints.add(fingerprint);
    }
    // 24 个新预设至少产出 20 种不同指纹（允许少数家族成员观感相近）
    expect(fingerprints.size).toBeGreaterThanOrEqual(20);
  });

  it("金箔罩色：同位置红色通道提升、蓝色通道压低", async () => {
    const context = await makeContext();
    const plain = await renderPreset(context, "center-tip", "gold-plain");
    const gilded = await renderPreset(context, "gold-mineral", "gold-gilded");
    // 笔触中脊附近取满覆盖点
    const offsetAt = (pixels: Uint8Array, x: number, y: number) => (y * 64 + x) * 4;
    const plainOffset = offsetAt(plain.pixels, 32, 8);
    const gildedOffset = offsetAt(gilded.pixels, 32, 8);
    expect(gilded.pixels[gildedOffset]!).toBeGreaterThan(plain.pixels[plainOffset]!);
    expect(gilded.pixels[gildedOffset + 2]!).toBeLessThan(plain.pixels[plainOffset + 2]!);
  });

  it("断续点染的覆盖率显著低于匀行；硬边二值化后像素非背景即纯色", async () => {
    const context = await makeContext();
    const countCovered = (pixels: Uint8Array) => {
      let covered = 0;
      for (let index = 3; index < pixels.length; index += 4) {
        // 背景 f7f5f0 上的覆盖像素：alpha 满且颜色偏离背景
        if (pixels[index]! === 255 && pixels[index - 3]! < 200) covered += 1;
      }
      return covered;
    };
    const dabbed = await renderPreset(context, "pointillism", "p3-dab");
    const uniform = await renderPreset(context, "center-tip", "p3-uniform");
    expect(countCovered(dabbed.pixels)).toBeLessThan(countCovered(uniform.pixels) * 0.8);

    const hardEdged = await renderPreset(context, "hard-edge-flat", "p3-hard");
    const colors = new Set<string>();
    for (let index = 0; index < hardEdged.pixels.length; index += 4) {
      colors.add(`${hardEdged.pixels[index]},${hardEdged.pixels[index + 1]},${hardEdged.pixels[index + 2]}`);
    }
    // 硬边平涂：整幅只有背景色与笔触色两种（无中间过渡色）
    expect(colors.size).toBe(2);
  });
});
