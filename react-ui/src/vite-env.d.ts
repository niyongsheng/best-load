/// <reference types="vite/client" />

/** 构建时由 vite define 注入的当前应用版本号（来源于 crates/tauri-shell/tauri.conf.json），如 "0.1.0" */
declare const __APP_VERSION__: string;
