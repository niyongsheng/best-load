import { useEffect } from "react";
import { App as AntdApp, Layout, Spin, Tabs, Typography } from "antd";
import logoUrl from "./assets/logo.svg";
import { useAppStore } from "./stores/useAppStore";
import { PackingPage } from "./components/PackingPage";
import { BinManager } from "./components/BinManager";
import { ItemManager } from "./components/ItemManager";

export default function App() {
  const refresh = useAppStore((s) => s.refresh);
  const loaded = useAppStore((s) => s.loaded);

  useEffect(() => {
    refresh().catch((e) => console.error("加载本地数据失败：", e));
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
            优载 · 装箱规划
          </Typography.Title>
        </Layout.Header>
        <Layout.Content style={{ padding: 16 }}>
          {!loaded ? (
            <div style={{ textAlign: "center", marginTop: 120 }}>
              <Spin size="large" />
              <div style={{ marginTop: 12, color: "#888" }}>连接本地服务…</div>
            </div>
          ) : (
            <Tabs
              defaultActiveKey="packing"
              items={[
                { key: "packing", label: "装箱规划", children: <PackingPage /> },
                { key: "bins", label: "箱型管理", children: <BinManager /> },
                { key: "items", label: "货物管理", children: <ItemManager /> },
              ]}
            />
          )}
        </Layout.Content>
      </Layout>
    </AntdApp>
  );
}
