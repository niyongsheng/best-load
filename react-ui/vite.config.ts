import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri 开发约定：固定端口 1420 + strictPort（tauri.conf.json 的 devUrl 指向这里）
export default defineConfig({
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
