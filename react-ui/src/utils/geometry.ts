import { ItemShape, type PlacedItem } from "../types/bindings";

/** 尺寸相等判定容差(浮点,毫米级精度差) */
const EPS = 1e-6;

/**
 * 已装件体积(mm³):圆柱按真实体积 πr²h,立方体按 w×h×d。
 * 圆柱直径 = 置换后成对两维(算法保证 width=depth 且仅立/卧 2 姿态),
 * 轴高 = 独一维;找不到成对维(外部 API 直传 w≠d)时回退 AABB 口径。
 * 注意:与后端 utilization(算法按外接方盒口径)不同,仅用于页面展示。
 */
export function placedItemVolume(p: PlacedItem): number {
  if (p.item_shape !== ItemShape.Cylinder) return p.width * p.height * p.depth;
  const vals = [p.width, p.height, p.depth];
  const diameter =
    vals.find((v, i) => vals.some((u, j) => j !== i && Math.abs(u - v) < EPS)) ?? vals[0];
  const axis = vals.find((v) => Math.abs(v - diameter) >= EPS) ?? diameter;
  return Math.PI * (diameter / 2) ** 2 * axis;
}

/** 尺寸展示:圆柱显示 Φ直径 × 轴高,立方体显示 长×宽×高 */
export function formatPlacedSize(p: PlacedItem): string {
  if (p.item_shape !== ItemShape.Cylinder) return `${p.width}×${p.depth}×${p.height}`;
  const { diameter, axis } = splitCylinderDims(p);
  return `Φ${diameter} × ${axis}`;
}

/** 圆柱直径/轴高提取(与 3D 渲染同口径),见 placedItemVolume */
export function splitCylinderDims(p: PlacedItem): { diameter: number; axis: number } {
  const vals = [p.width, p.height, p.depth];
  const diameter =
    vals.find((v, i) => vals.some((u, j) => j !== i && Math.abs(u - v) < EPS)) ?? vals[0];
  const axis = vals.find((v) => Math.abs(v - diameter) >= EPS) ?? diameter;
  return { diameter, axis };
}
