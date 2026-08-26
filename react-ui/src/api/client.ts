/** 本地 HTTP 服务 client：Tauri webview 与浏览器均走同一接口（127.0.0.1:3787）。 */
import type { Bin, Item, PackInput, PackOutput } from "../types/bindings";

const BASE = "http://127.0.0.1:3787";

/** 带错误分类的请求错误;code 供 describeApiError 映射为当前语言提示 */
export type ApiErrorCode = "connection" | "http" | "server";

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status?: number;

  /** 默认 message 为中文回退;用户可见文案由 describeApiError 按语言生成 */
  constructor(code: ApiErrorCode, opts: { status?: number; serverMsg?: string } = {}) {
    let msg: string;
    switch (code) {
      case "connection":
        msg = "无法连接本地服务（127.0.0.1:3787），请确认应用已启动";
        break;
      case "http":
        msg = `请求失败：${opts.status ?? ""}`;
        break;
      case "server":
        msg = opts.serverMsg ?? "请求失败";
        break;
    }
    super(msg);
    this.name = "ApiError";
    this.code = code;
    this.status = opts.status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { "Content-Type": "application/json" },
      ...init,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError("connection");
  }
  if (!res.ok) {
    try {
      const body = (await res.json()) as { error?: string };
      // server 文案是后端原文,由 describeApiError 透传不翻译
      if (body?.error) throw new ApiError("server", { serverMsg: body.error });
    } catch (e) {
      if (e instanceof ApiError) throw e;
      /* body 非 JSON 时走默认消息 */
    }
    throw new ApiError("http", { status: res.status });
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

const post = <T>(path: string, body: unknown, signal?: AbortSignal) =>
  request<T>(path, { method: "POST", body: JSON.stringify(body), signal });
const put = <T>(path: string, body: unknown) =>
  request<T>(path, { method: "PUT", body: JSON.stringify(body) });
const del = (path: string) => request<void>(path, { method: "DELETE" });

export const api = {
  listBins: () => request<Bin[]>("/packer/bins"),
  createBin: (b: Bin) => post<Bin>("/packer/bins", b),
  updateBin: (id: string, b: Bin) => put<Bin>(`/packer/bins/${id}`, b),
  deleteBin: (id: string) => del(`/packer/bins/${id}`),

  listItems: () => request<Item[]>("/packer/items"),
  createItem: (it: Item) => post<Item>("/packer/items", it),
  updateItem: (id: string, it: Item) => put<Item>(`/packer/items/${id}`, it),
  deleteItem: (id: string) => del(`/packer/items/${id}`),

  /** 装箱计算；signal 用于「中断」按钮。 */
  arithmetic: (input: PackInput, signal?: AbortSignal) =>
    post<PackOutput>("/packer/arithmetic", input, signal),
};
