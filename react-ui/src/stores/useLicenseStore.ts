import { create } from "zustand";
import { api } from "../api/client";
import type { LicenseStatus } from "../types/bindings";

/**
 * 激活状态 store：以本地 server（SQLite）为权威，刻意不 persist 到 localStorage
 * （本地存储可被手改，激活判定由 server 按机器指纹验签激活码兜底）。
 * refresh 失败不阻塞应用：status 保持 null，前端不主动禁用，由 server 403 兜底。
 */
interface LicenseState {
  status: LicenseStatus | null;
  refresh: () => Promise<void>;
  activate: (code: string) => Promise<LicenseStatus>;
}

export const useLicenseStore = create<LicenseState>((set) => ({
  status: null,
  refresh: async () => {
    set({ status: await api.licenseStatus() });
  },
  activate: async (code) => {
    const status = await api.activateLicense(code);
    set({ status });
    return status;
  },
}));

/** 试用期总天数（与 server 的 TRIAL_DURATION_DAYS 保持一致）。 */
const TRIAL_DAYS = 14;
const DAY_SECS = 86400;

/**
 * 剩余试用次数（未激活时展示用；status 缺失按 0 处理不主动禁用）。
 * 次数与时长任一触底都需激活（server 端 403 为准，此处仅展示与禁用按钮）。
 */
export function selectTrialRemainingCount(s: LicenseState): number {
  const st = s.status;
  if (!st) return 0;
  return Math.max(st.trial_limit - st.trial_used, 0);
}

/**
 * 剩余试用天数（未激活且未到期时展示用）。
 * server 返回 unix 秒（到期时间），本机毫秒需 /1000 再比较；
 * 到期时间缺失（未开始）→ 完整试用期。
 */
export function selectTrialRemainingDays(s: LicenseState): number {
  const st = s.status;
  if (!st || st.activated) return 0;
  if (st.trial_expires_at == null) return TRIAL_DAYS; // 未开始 → 完整试用期
  const left = st.trial_expires_at - Math.floor(Date.now() / 1000);
  return Math.max(0, Math.ceil(left / DAY_SECS));
}

/** 试用受限（未激活且次数用尽或已过到期时间）→ 前端禁用装箱按钮并引导激活。 */
export function selectTrialBlocked(s: LicenseState): boolean {
  const st = s.status;
  return (
    st != null &&
    !st.activated &&
    (st.trial_used >= st.trial_limit ||
      (st.trial_expires_at != null && Math.floor(Date.now() / 1000) >= st.trial_expires_at))
  );
}
