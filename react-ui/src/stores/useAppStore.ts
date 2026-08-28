import { create } from "zustand";
import { api } from "../api/client";
import type { Bin, Item, PackOutput, PackStrategy } from "../types/bindings";

/** 页面标识（App 与 PackingPage 共用：隐藏页的 3D Canvas 停止渲染） */
export type PageKey = "packing" | "bins" | "items";

interface AppState {
  bins: Bin[];
  items: Item[];
  loaded: boolean;

  /** 当前页面（切换时 PackingPage 据此暂停/恢复 3D 渲染） */
  currentPage: PageKey;

  /** 设置抽屉开关（App 与 PackingPage 共用：试用耗尽引导「前往激活」） */
  settingsOpen: boolean;
  setSettingsOpen: (v: boolean) => void;

  /** 装箱规划页：勾选状态 */
  selectedBinIds: string[];
  selectedItemIds: string[];
  strategy: PackStrategy;

  /** 装箱计算 */
  output: PackOutput | null;
  packing: boolean;
  /** 计算中请求的 AbortController（「中断」按钮触发 abort） */
  packAbort: AbortController | null;

  refresh: () => Promise<void>;

  saveBin: (b: Bin) => Promise<void>;
  deleteBin: (id: string) => Promise<void>;
  saveItem: (it: Item) => Promise<void>;
  deleteItem: (id: string) => Promise<void>;

  setSelectedBinIds: (ids: string[]) => void;
  setSelectedItemIds: (ids: string[]) => void;
  setStrategy: (s: PackStrategy) => void;
  setCurrentPage: (page: PageKey) => void;

  runPack: () => Promise<void>;
  abortPack: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  bins: [],
  items: [],
  loaded: false,
  currentPage: "packing",
  settingsOpen: false,
  setSettingsOpen: (v) => set({ settingsOpen: v }),

  selectedBinIds: [],
  selectedItemIds: [],
  strategy: { bigger_first: true, put_type: 1 },

  output: null,
  packing: false,
  packAbort: null,

  refresh: async () => {
    const [bins, items] = await Promise.all([api.listBins(), api.listItems()]);
    set({ bins, items, loaded: true });
  },

  saveBin: async (b) => {
    if (b.id) {
      await api.updateBin(b.id, b);
    } else {
      await api.createBin(b);
    }
    await get().refresh();
  },
  deleteBin: async (id) => {
    await api.deleteBin(id);
    const { selectedBinIds } = get();
    set({ selectedBinIds: selectedBinIds.filter((x) => x !== id) });
    await get().refresh();
  },

  saveItem: async (it) => {
    if (it.id) {
      await api.updateItem(it.id, it);
    } else {
      await api.createItem(it);
    }
    await get().refresh();
  },
  deleteItem: async (id) => {
    await api.deleteItem(id);
    const { selectedItemIds } = get();
    set({ selectedItemIds: selectedItemIds.filter((x) => x !== id) });
    await get().refresh();
  },

  setSelectedBinIds: (ids) => set({ selectedBinIds: ids }),
  setSelectedItemIds: (ids) => set({ selectedItemIds: ids }),
  setStrategy: (s) => set({ strategy: s }),
  setCurrentPage: (page) => set({ currentPage: page }),

  runPack: async () => {
    const { bins, items, selectedBinIds, selectedItemIds, strategy, packing } = get();
    if (packing) return;
    const selBins = bins.filter((b) => selectedBinIds.includes(b.id));
    const selItems = items.filter((it) => selectedItemIds.includes(it.id));
    const abort = new AbortController();
    set({ packing: true, packAbort: abort });
    try {
      const output = await api.arithmetic(
        { bins: selBins, items: selItems, strategy },
        abort.signal,
      );
      set({ output, packing: false, packAbort: null });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        // 用户主动中断：保留旧结果
        set({ packing: false, packAbort: null });
        return;
      }
      set({ packing: false, packAbort: null });
      throw e;
    }
  },
  abortPack: () => {
    get().packAbort?.abort();
  },
}));

/** 选中货物的总件数（count 展开后），用于 >500 软提示。 */
export function selectTotalCount(s: AppState): number {
  return s.items
    .filter((it) => s.selectedItemIds.includes(it.id))
    .reduce((sum, it) => sum + it.count, 0);
}
