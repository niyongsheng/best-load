import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { Locale } from "../i18n";

export type ThemeMode = "light" | "dark";

interface SettingsState {
  /** 主题:antd ConfigProvider algorithm 切换 */
  theme: ThemeMode;
  /** 语言:应用文案 + antd 组件 locale */
  locale: Locale;

  setTheme: (t: ThemeMode) => void;
  setLocale: (l: Locale) => void;
}

/**
 * 用户设置(仅本机):持久化到 localStorage。
 * v5 persist 同步水合,稳定快于首帧绘制,不会有「先亮后暗」的闪烁。
 */
export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      theme: "light",
      locale: "zh",
      setTheme: (theme) => set({ theme }),
      setLocale: (locale) => set({ locale }),
    }),
    {
      name: "best-load-settings",
      version: 1,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
