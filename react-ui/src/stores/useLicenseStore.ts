import { create } from "zustand";
import { api } from "../api/client";
import type { LicenseStatus } from "../types/bindings";

/**
 * 激活状态 store：以本地 server（SQLite）为权威，刻意不 persist 到 localStorage
 * （本地存储可被手改，激活判定由 server 每次按机器指纹重算兜底）。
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

/** 剩余试用次数（未激活且未耗尽时展示用；status 缺失时按 0 处理不主动禁用）。 */
export function selectTrialRemaining(s: LicenseState): number {
  const st = s.status;
  return st ? Math.max(st.trial_limit - st.trial_used, 0) : 0;
}

/** 试用已耗尽（未激活且用满上限）→ 前端禁用装箱按钮并引导激活。 */
export function selectTrialBlocked(s: LicenseState): boolean {
  const st = s.status;
  return st != null && !st.activated && st.trial_used >= st.trial_limit;
}
