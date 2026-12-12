import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    cli: "packages/tui/src/cli.tsx",
    "feedback-process-entry": "packages/core/src/feedback-process/child-bootstrap.ts",
    "public-sdk": "packages/core/src/public-sdk.ts",
  },
  format: ["esm"],
  target: "node20",
  platform: "node",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  dts: {
    // tsup 的 dts worker 内部会设置 baseUrl；TS6 将其列为弃用告警，这里只在声明构建期静默。
    compilerOptions: {
      ignoreDeprecations: "6.0",
    },
  },
  external: ["ink", "react", "react-dom"],
});
