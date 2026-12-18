import { defineConfig } from "vitest/config";

export default defineConfig({
  // GitHub Pages のサブパス（/three-talk/ など）でも動くよう、相対パスで出力する
  base: "./",
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
