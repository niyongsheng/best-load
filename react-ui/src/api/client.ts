/** 本地 HTTP 服务 client：Tauri webview 与浏览器均走同一接口（127.0.0.1:3787）。 */
import type {
  ActivationRequest,
  Bin,
  Item,
  LicenseStatus,
  PackInput,
  PackOutput,
} from "../types/bindings";

const BASE = "http://127.0.0.1:3787";

/** 带错误分类的请求错误;code 供 describeApiError 映射为当前语言提示 */
export type ApiErrorCode = "connection" | "http" | "server";

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status?: number;

  /** message 仅为程序内兜底描述;用户可见文案由 describeApiError 按语言生成（见 i18n） */
  constructor(code: ApiErrorCode, opts: { status?: number; serverMsg?: string } = {}) {
    const msg =
      code === "server"
        ? opts.serverMsg ?? "server error"
        : code === "http"
          ? `http ${opts.status ?? ""}`
          : "connection failed";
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
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    // server 文案是后端原文,由 describeApiError 透传不翻译;body 非 JSON 时走 http 分支
    if (body?.error) throw new ApiError("server", { serverMsg: body.error });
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

  /** 激活状态（activated 由 server 按机器指纹动态重算）。 */
  licenseStatus: () => request<LicenseStatus>("/license/status"),
  /** 提交激活码激活，成功返回最新状态。 */
  activateLicense: (code: string) =>
    post<LicenseStatus>("/license/activate", { activation_code: code } satisfies ActivationRequest),
};
