import type { ReactNode } from "react";
import { DeploymentUnitOutlined, GithubOutlined, HeartOutlined } from "@ant-design/icons";
import { Drawer, Segmented, Space, theme, Typography } from "antd";
import { useSettingsStore, type ThemeMode } from "../stores/useSettingsStore";
import { useT } from "../i18n/useT";
import type { Locale } from "../i18n";

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
}

/** 链接卡片（关于分区）：图标 + 标题 + 描述，点击新窗口打开外部链接。
 * 样式走 antd token，亮/暗主题自动适配。 */
function AboutLinkCard({
  href,
  icon,
  title,
  desc,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  desc: string;
}) {
  const { token } = theme.useToken();
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
        padding: "12px 16px",
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        background: token.colorBgContainer,
        textDecoration: "none",
        transition: "background 0.2s",
      }}
    >
      <span style={{ color: token.colorPrimary, marginTop: 2 }}>{icon}</span>
      <span style={{ flex: 1 }}>
        <Typography.Text strong style={{ display: "block", fontSize: 13 }}>
          {title}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {desc}
        </Typography.Text>
      </span>
    </a>
  );
}

/** 设置抽屉：主题(亮/暗) + 语言(中/英) + 关于，选择立即生效并持久化。 */
export function SettingsDrawer({ open, onClose }: SettingsDrawerProps) {
  const t = useT();
  const theme = useSettingsStore((s) => s.theme);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const locale = useSettingsStore((s) => s.locale);
  const setLocale = useSettingsStore((s) => s.setLocale);

  return (
    <Drawer title={t("settings.title")} open={open} onClose={onClose} width={360}>
      <Space direction="vertical" size="large" style={{ width: "100%" }}>
        <div>
          <Typography.Text strong>{t("settings.theme")}</Typography.Text>
          <div style={{ marginTop: 8 }}>
            <Segmented
              value={theme}
              onChange={(v) => setTheme(v as ThemeMode)}
              options={[
                { label: t("settings.theme.light"), value: "light" },
                { label: t("settings.theme.dark"), value: "dark" },
              ]}
            />
          </div>
        </div>
        <div>
          <Typography.Text strong>{t("settings.language")}</Typography.Text>
          <div style={{ marginTop: 8 }}>
            <Segmented
              value={locale}
              onChange={(v) => setLocale(v as Locale)}
              options={[
                { label: t("settings.lang.zh"), value: "zh" },
                { label: t("settings.lang.en"), value: "en" },
              ]}
            />
          </div>
        </div>
          
        <div>
          <Typography.Text strong>{t("settings.about")}</Typography.Text>
          <Typography.Paragraph type="secondary" style={{ marginTop: 4, marginBottom: 8 }}>
            {t("about.intro")}
          </Typography.Paragraph>
          <Space direction="vertical" size={8} style={{ width: "100%" }}>
            <AboutLinkCard
              href="https://ifdian.net/a/nico2026"
              icon={<HeartOutlined />}
              title={t("about.donate")}
              desc={t("about.donate.desc")}
            />
            <AboutLinkCard
              href="https://github.com/niyongsheng/best-load"
              icon={<GithubOutlined />}
              title={t("about.repo")}
              desc={t("about.repo.desc")}
            />
            <AboutLinkCard
              href="https://github.com/niyongsheng/SmartPacker"
              icon={<DeploymentUnitOutlined />}
              title={t("about.smartpacker")}
              desc={t("about.smartpacker.desc")}
            />
          </Space>
        </div>
      </Space>
    </Drawer>
  );
}
