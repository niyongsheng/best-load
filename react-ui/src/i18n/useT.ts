import { useCallback } from "react";
import { translate, type TFunc } from "./index";
import { useSettingsStore } from "../stores/useSettingsStore";

/** 返回随语言变化的 t 函数;locale 不变时函数身份稳定(可安全用于 useMemo 依赖)。 */
export function useT(): TFunc {
  const locale = useSettingsStore((s) => s.locale);
  return useCallback<TFunc>((key, vars) => translate(locale, key, vars), [locale]);
}
