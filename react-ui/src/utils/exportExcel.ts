import * as XLSX from "xlsx";
import type { BinPackResult } from "../types/bindings";

/** Excel 列头文案（调用方按当前语言传入，本工具不依赖 i18n） */
export interface ExportExcelLabels {
  binNo: string;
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

/** 装箱规划导出 Excel：一个箱型一个 sheet；同型多箱合并到同一 sheet，箱号列区分。 */
export function exportPlanExcel(results: BinPackResult[], labels: ExportExcelLabels): number {
  const wb = XLSX.utils.book_new();

  // 按 bin_id 聚合（保持 results 首次出现顺序）：同型展开的多个箱子共用一张 sheet
  const groups = new Map<string, { name: string; bins: BinPackResult[] }>();
  for (const r of results) {
    const g = groups.get(r.bin_id) ?? { name: r.bin_name, bins: [] };
    g.bins.push(r);
    groups.set(r.bin_id, g);
  }

  // sheet 名去重：不同箱型同名时追加序号后缀
  const usedNames = new Set<string>();
  for (const { name, bins } of groups.values()) {
    const rows: (string | number)[][] = [];
    // 箱号按该箱型内展开顺序 1 起（空箱也占号，保持与界面箱号一致）
    bins.forEach((b, i) => {
      for (const it of [...b.placed_items].sort((a, b) => a.step - b.step)) {
        rows.push([
          i + 1,
          it.step,
          it.name,
          `${it.width}×${it.height}×${it.depth}`,
          ROTATION_LABELS[it.rotation_type] ?? it.rotation_type,
          `(${Math.round(it.x)},${Math.round(it.y)},${Math.round(it.z)})`,
        ]);
      }
    });
    if (rows.length === 0) continue; // 该箱型未装入任何货物，不生成空 sheet
    rows.unshift([labels.binNo, labels.step, labels.name, labels.size, labels.rotation, labels.pos]);

    let sheetName = sanitizeSheetName(name);
    let n = 2;
    while (usedNames.has(sheetName)) sheetName = `${sanitizeSheetName(name)} ${n++}`;
    usedNames.add(sheetName);

    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheetName);
  }

  // 本地时区时间戳文件名（无冒号，跨平台文件名友好）
  const pad = (v: number) => String(v).padStart(2, "0");
  const d = new Date();
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  XLSX.writeFile(wb, `装箱规划_${stamp}.xlsx`);
  return wb.SheetNames.length;
}
