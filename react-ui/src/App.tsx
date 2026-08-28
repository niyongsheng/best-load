import { useEffect, type ComponentType } from "react";
import { App as AntdApp, Button, Layout, Radio, Spin, Typography } from "antd";
import { SettingOutlined } from "@ant-design/icons";
import logoUrl from "./assets/logo.svg";
import { useAppStore, type PageKey } from "./stores/useAppStore";
import { useLicenseStore } from "./stores/useLicenseStore";
import { useT } from "./i18n/useT";
import { describeApiError, type MessageKey } from "./i18n";
import { PackingPage } from "./components/PackingPage";
import { BinManager } from "./components/BinManager";
import { ItemManager } from "./components/ItemManager";
import { SettingsDrawer } from "./components/SettingsDrawer";

/** 页面注册表:label 存翻译 key,渲染时经 t() 取当前语言;组件按引用挂载(常驻,保留页内状态) */
const PAGES: { key: PageKey; labelKey: MessageKey; Comp: ComponentType }[] = [
  { key: "packing", labelKey: "page.packing", Comp: PackingPage },
  { key: "bins", labelKey: "page.bins", Comp: BinManager },
  { key: "items", labelKey: "page.items", Comp: ItemManager },
];

export default function App() {
  const t = useT();
  const refresh = useAppStore((s) => s.refresh);
  const loaded = useAppStore((s) => s.loaded);
  const page = useAppStore((s) => s.currentPage);
  const setPage = useAppStore((s) => s.setCurrentPage);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const refreshLicense = useLicenseStore((s) => s.refresh);

  useEffect(() => {
    refresh().catch((e) => console.error(t("error.loadFailed"), e));
    // 激活状态：启动拉取一次，失败不阻塞应用（status 保持 null，server 403 兜底）
    refreshLicense().catch((e) => console.error("license status fetch failed", e));
    // 仅初始加载一次;不随 t 变化重试(语言切换时保留旧数据即可)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  return (
    <AntdApp>
      <Layout style={{ minHeight: "100vh" }}>
        <Layout.Header style={{ display: "flex", alignItems: "center", padding: "0 16px" }}>
          <img
            src={logoUrl}
            alt="优载"
            style={{ width: 30, height: 30, marginRight: 10 }}
          />
          <Typography.Title level={4} style={{ color: "#fff", margin: 0 }}>
            {t("app.title")}
          </Typography.Title>
          {/* 设置入口:text 按钮文字色继承 colorText,浅色主题下在深蓝 Header 上不可见,需显式白色 */}
          <Button
            type="text"
            icon={<SettingOutlined />}
            onClick={() => setSettingsOpen(true)}
            aria-label={t("settings.title")}
            style={{ marginLeft: "auto", color: "#fff" }}
          />
        </Layout.Header>
        <Layout.Content style={{ padding: 16 }}>
          {!loaded ? (
            <div style={{ textAlign: "center", marginTop: 120 }}>
              <Spin size="large" />
              <div style={{ marginTop: 12, color: "#888" }}>{t("app.loading")}</div>
            </div>
          ) : (
            <>
              {/* 页面切换：Radio.Button 样式；各页常驻挂载（display 切换），保留页内状态 */}
              <Radio.Group
                value={page}
                onChange={(e) => setPage(e.target.value as PageKey)}
                style={{ marginBottom: 12 }}
              >
                {PAGES.map((p) => (
                  <Radio.Button key={p.key} value={p.key}>
                    {t(p.labelKey)}
                  </Radio.Button>
                ))}
              </Radio.Group>
              {PAGES.map((p) => (
                <div key={p.key} style={{ display: page === p.key ? "block" : "none" }}>
                  <p.Comp />
                </div>
              ))}
            </>
          )}
        </Layout.Content>
      </Layout>
      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </AntdApp>
  );
}
