import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 应用版本号单一来源：tauri-shell 的 tauri.conf.json（与桌面打包产物一致）
const appVersion = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../crates/tauri-shell/tauri.conf.json", import.meta.url)),
    "utf-8",
  ),
).version as string;

// Tauri 开发约定：固定端口 1420 + strictPort（tauri.conf.json 的 devUrl 指向这里）
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/target/**", "**/crates/**"],
    },
  },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
