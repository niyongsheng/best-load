/**
 * i18n 核心(轻量自研,不引入 i18next):
 * - translate:按 locale 查词典并做 `{name}` 占位插值,缺键回退中文
 * - describeApiError:把 ApiError 映射为当前语言的用户提示
 */
import { zh, type MessageKey } from "./zh";
import { en } from "./en";
import { ApiError } from "../api/client";

export type { MessageKey } from "./zh";

export type Locale = "zh" | "en";

const DICTS: Record<Locale, Record<MessageKey, string>> = { zh, en };

export type TFunc = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** 查词典 + `{n}` 插值;key 缺失时回退中文,占位变量缺失时原样保留。 */
export function translate(locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string {
  let msg = DICTS[locale][key] ?? DICTS.zh[key] ?? key;
  if (vars) {
    msg = msg.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
  }
  return msg;
}

/** 把未知错误 map 成用户可读消息;server 分支是后端原文,直接透传不翻译。 */
export function describeApiError(e: unknown, t: TFunc): string {
  if (e instanceof ApiError) {
    switch (e.code) {
      case "connection":
        return t("error.connection");
      case "http":
        return t("error.http", { n: e.status ?? 0 });
      case "server":
        return e.message;
    }
  }
  return e instanceof Error ? e.message : String(e);
}
