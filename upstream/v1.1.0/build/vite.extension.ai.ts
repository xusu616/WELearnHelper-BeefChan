import { defineConfig } from "vite";
import { extensionConfig, generateBuildOptions } from "./vite.common";

export default defineConfig({
    ...extensionConfig,
    build: generateBuildOptions({ fileName: "ai", filePath: "src/ai/page.ts" }),
});
