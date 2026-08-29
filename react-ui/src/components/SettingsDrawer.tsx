import { useEffect, useState, type ReactNode } from "react";
/* 关于分区已隐藏：三个图标 import 一并注释保留（AboutLinkCard 与其注释均未删除）*/
// import { DeploymentUnitOutlined, GithubOutlined, HeartOutlined } from "@ant-design/icons";
import { open } from "@tauri-apps/plugin-shell";
import {
  Alert,
  Button,
  Drawer,
  Input,
  message,
  Modal,
  Segmented,
  Space,
  theme,
  Typography,
} from "antd";
import { useSettingsStore, type ThemeMode } from "../stores/useSettingsStore";
import { selectTrialRemainingCount, selectTrialRemainingDays, useLicenseStore } from "../stores/useLicenseStore";
import { useT } from "../i18n/useT";
import { describeApiError, type Locale } from "../i18n";

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
}

/** 在系统默认浏览器中打开外链。
 * 桌面应用内走 tauri-plugin-shell 的 open 命令(需要 shell:allow-open 权限),
 * 浏览器开发环境无 Tauri IPC,open 会拒绝,回退到 window.open。 */
function openExternal(url: string) {
  open(url).catch(() => window.open(url, "_blank"));
}

/** 链接卡片（关于分区）：图标 + 标题 + 描述，点击在系统浏览器打开外部链接。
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
    <div
      role="button"
      tabIndex={0}
      aria-label={title}
      onClick={() => openExternal(href)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openExternal(href);
        }
      }}
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
        padding: "12px 16px",
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        background: token.colorBgContainer,
        cursor: "pointer",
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
    </div>
  );
}

/** 设置抽屉：主题(亮/暗) + 语言(中/英) + 版本 + 激活，选择立即生效并持久化。 */

/** 展示格式：XXXXX-XXXXX-XXXXX-XXXXX-XXXXX（复制时仍用无分隔规范串）。 */
function formatFingerprint(fp: string): string {
  return fp.match(/.{1,5}/g)?.join("-") ?? fp;
}

/** 分段数字比较版本号（如 0.2.0 vs 0.10.1），返回 > 0 表示 a 更新。 */
function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export function SettingsDrawer({ open, onClose }: SettingsDrawerProps) {
  const t = useT();
  const theme = useSettingsStore((s) => s.theme);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const locale = useSettingsStore((s) => s.locale);
  const setLocale = useSettingsStore((s) => s.setLocale);
  const [checking, setChecking] = useState(false);

  /** 激活：状态以 server 为准（SQLite 权威，非 localStorage），开抽屉时刷新一次。 */
  const status = useLicenseStore((s) => s.status);
  const refreshLicense = useLicenseStore((s) => s.refresh);
  const activateLicense = useLicenseStore((s) => s.activate);
  const remainingCount = useLicenseStore(selectTrialRemainingCount);
  const remainingDays = useLicenseStore(selectTrialRemainingDays);
  const [code, setCode] = useState("");
  const [activating, setActivating] = useState(false);

  useEffect(() => {
    if (open) {
      refreshLicense().catch(() => message.warning(t("license.statusError")));
    }
    // 仅开抽屉时刷新，不随函数身份变化重试
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** 提交激活：格式/有效性由 server 权威校验（错误原文透传），成功清空输入并同步状态。 */
  const onActivate = async () => {
    if (!code.trim()) return;
    setActivating(true);
    try {
      await activateLicense(code.trim());
      setCode("");
      message.success(t("license.activated"));
    } catch (e) {
      // server 分支透传后端原文（如"激活码无效，请核对后重试"）
      message.error(describeApiError(e, t));
    } finally {
      setActivating(false);
    }
  };

  /** 检查 GitHub Release 最新版本：更新→提示下载；已是最新→成功；失败(网络/限流/仓库暂无 Release)→警告。 */
  const checkUpdate = async () => {
    setChecking(true);
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 8000);
      const res = await fetch("https://api.github.com/repos/niyongsheng/best-load/releases/latest", {
        signal: controller.signal,
        headers: { Accept: "application/vnd.github+json" },
      });
      window.clearTimeout(timer);
      if (!res.ok) throw new Error(`GitHub API ${res.status}`);
      const data: { tag_name?: string } = await res.json();
      const latest = (data.tag_name ?? "").replace(/^v/i, "");
      if (latest && compareVersions(latest, __APP_VERSION__) > 0) {
        Modal.confirm({
          title: t("version.new.title"),
          content: t("version.new.content", { current: __APP_VERSION__, latest }),
          okText: t("version.gotoReleases"),
          cancelText: t("common.no"),
          onOk: () => openExternal("https://github.com/niyongsheng/best-load/releases"),
        });
      } else {
        message.success(t("version.latest"));
      }
    } catch {
      message.warning(t("version.checkFailed"));
    } finally {
      setChecking(false);
    }
  };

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
          <Typography.Text strong>{t("settings.version")}</Typography.Text>
          <div
            style={{
              marginTop: 8,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Typography.Text type="secondary">v{__APP_VERSION__}</Typography.Text>
            <Button size="small" loading={checking} onClick={checkUpdate}>
              {t("version.check")}
            </Button>
          </div>
        </div>

        {/* ===== 激活分区：机器指纹 → 发给供应商 → 粘贴激活码 → 永久解锁 ===== */}
        <div>
          <Typography.Text strong>{t("settings.license")}</Typography.Text>
          <Space direction="vertical" size={8} style={{ width: "100%", marginTop: 8 }}>
            {status ? (
              status.activated ? (
                <Alert type="success" showIcon message={t("license.activated")} />
              ) : remainingCount > 0 && remainingDays > 0 ? (
                <Alert
                  type="warning"
                  showIcon
                  message={t("license.trial", { n: remainingCount, m: remainingDays })}
                  description={
                    <Space direction="vertical" size={0}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t("license.trialHint")}
                      </Typography.Text>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {status.trial_expires_at != null &&
                          t("license.trialUntil", {
                            date: new Date(status.trial_expires_at * 1000).toLocaleDateString(),
                          })}
                      </Typography.Text>
                    </Space>
                  }
                />
              ) : (
                <Alert type="error" showIcon message={t("license.trialExhausted")} />
              )
            ) : (
              <Alert type="info" showIcon message={t("license.statusError")} />
            )}
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12, display: "block" }}>
                {t("license.fingerprint")}
              </Typography.Text>
              {/* copyable 复制无分隔规范串；展示分组格式便于肉眼核对 */}
              <Typography.Text
                copyable={{ text: status?.machine_fingerprint ?? "" }}
                style={{ fontFamily: "monospace", letterSpacing: 1, wordBreak: "break-all" }}
              >
                {formatFingerprint(status?.machine_fingerprint ?? "")}
              </Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 12, display: "block" }}>
                {t("license.fingerprintTip")}
              </Typography.Text>
            </div>
            <Input
              placeholder={t("license.code.placeholder")}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              disabled={status?.activated}
              onPressEnter={() => void onActivate()}
            />
            <Button
              type="primary"
              block
              loading={activating}
              disabled={status?.activated || !code.trim()}
              onClick={() => void onActivate()}
            >
              {t("license.activate")}
            </Button>
          </Space>
        </div>

        {/* ===== 关于分区已隐藏（需求：设置页不展示）；以下代码与注释原样保留，
             恢复时取消注释本块并启用上方图标 import ===== */}
        {/* <div>
          <Typography.Text strong>{t("settings.about")}</Typography.Text>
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
        </div> */}
      </Space>
    </Drawer>
  );
}
