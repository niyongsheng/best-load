import * as XLSX from "xlsx";
import type { BinPackResult } from "../types/bindings";

/** Excel 文案（调用方按当前语言传入，本工具不依赖 i18n） */
export interface ExportExcelLabels {
  /** 每箱标题与 sheet 名模板（调用方复用界面 Tab 文案，如「40HQ高柜 1号箱」） */
  tabTitle: (name: string, boxNo: number) => string;
  /** 标题区「箱尺寸」标签 */
  binSize: string;
  step: string;
  name: string;
  size: string;
  rotation: string;
  pos: string;
}

/** smartpacker RotationType 0..5 对应姿态码（py3dbp 语义，WHD 原始姿态），不翻译 */
export const ROTATION_LABELS = ["WHD", "HWD", "HDW", "DHW", "DWH", "WDH"] as const;

/** Excel sheet 名限制：≤31 字符且不含 []:*?/\ 特殊字符（非法字符替换为 -） */
function sanitizeSheetName(name: string): string {
  return name.replace(/[\[\]:*?/\\]/g, "-").slice(0, 31) || "Sheet";
}

/** 装箱规划导出 Excel：每箱（按箱号）一个 sheet，标题区携带该箱 WHD 尺寸。 */
export function exportPlanExcel(results: BinPackResult[], labels: ExportExcelLabels): number {
  const wb = XLSX.utils.book_new();

  // sheet 名去重：不同箱型同名时追加序号后缀
  const usedNames = new Set<string>();
  results.forEach((r, i) => {
    if (r.placed_items.length === 0) return; // 空箱不生成 sheet（与界面 Tab 一致）
    const boxNo = i + 1; // 箱号口径与界面 Tab 一致（results 全局下标 +1）

    const title = labels.tabTitle(r.bin_name, boxNo);
    const rows: (string | number)[][] = [
      [title],
      [`${labels.binSize}: ${r.width}×${r.height}×${r.depth}`],
      [],
      [labels.step, labels.name, labels.size, labels.rotation, labels.pos],
    ];
    // 明细按数组顺序 = 算法 put_order 装载顺序（一般装载 x,z,y / 顶开装载 z,y,x），序号列显示装载序列号
    r.placed_items.forEach((it, i) => {
      rows.push([
        i + 1,
        it.name,
        `${it.width}×${it.height}×${it.depth}`,
        ROTATION_LABELS[it.rotation_type] ?? it.rotation_type,
        `(${Math.round(it.x)},${Math.round(it.y)},${Math.round(it.z)})`,
      ]);
    });

    let sheetName = sanitizeSheetName(title);
    let n = 2;
    while (usedNames.has(sheetName)) sheetName = `${sanitizeSheetName(title)} ${n++}`;
    usedNames.add(sheetName);

    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheetName);
  });

  // 本地时区时间戳文件名（无冒号，跨平台文件名友好）
  const pad = (v: number) => String(v).padStart(2, "0");
  const d = new Date();
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  XLSX.writeFile(wb, `装箱规划_${stamp}.xlsx`);
  return wb.SheetNames.length;
}
