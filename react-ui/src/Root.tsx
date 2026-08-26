import { useEffect } from "react";
import { ConfigProvider, theme as antdTheme } from "antd";
import zhCN from "antd/locale/zh_CN";
import enUS from "antd/locale/en_US";
import App from "./App";
import { useSettingsStore } from "./stores/useSettingsStore";

/**
 * 应用根:订阅设置 store,驱动 antd 主题(亮/暗)与组件 locale(中/英)。
 * 语言/主题只改 context,页面组件常驻挂载,页内状态不受切换影响。
 */
export default function Root() {
  const theme = useSettingsStore((s) => s.theme);
  const locale = useSettingsStore((s) => s.locale);

  // 与 antd locale 保持一致:html lang 供无障碍/拼写检查,colorScheme 让原生滚动条等随主题
  useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
    document.documentElement.style.colorScheme = theme;
  }, [locale, theme]);

  return (
    <ConfigProvider
      locale={locale === "zh" ? zhCN : enUS}
      theme={{ algorithm: theme === "dark" ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm }}
    >
      <App />
    </ConfigProvider>
  );
}
