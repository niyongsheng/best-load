import { ItemShape, type PlacedItem } from "../types/bindings";

/** 尺寸相等判定容差(浮点,毫米级精度差) */
const EPS = 1e-6;

export interface CylinderDims {
  /** 直径(置换后成对的宽/深两维) */
  diameter: number;
  /** 轴高(置换后独一维) */
  axis: number;
  /** 尺寸数据异常(置换后无成对两维,如外部 API 直传 w≠d)时退化为 AABB 口径 */
  fallback: boolean;
}

/**
 * 从 PlacedItem 置换后的尺寸提取圆柱的直径/轴高(与 3D 渲染同口径):
 * 圆柱 width=depth=直径、height=轴高,且算法只允许 RT_WHD/RT_HWD 两种姿态,
 * 即置换后恰有两维相等(直径)、一维独有(轴高)。
 */
export function splitCylinderDims(p: Pick<PlacedItem, "width" | "height" | "depth">): CylinderDims {
  const vals = [p.width, p.height, p.depth];
  const diameter = vals.find((v, i) => vals.some((u, j) => j !== i && Math.abs(u - v) < EPS));
  if (diameter === undefined) {
    return { diameter: p.width, axis: p.height, fallback: true };
  }
  const axis = vals.find((v) => Math.abs(v - diameter) >= EPS) ?? diameter;
  return { diameter, axis, fallback: false };
}

/**
 * 已装件体积(mm³):圆柱按真实体积 πr²h,立方体按 w×h×d。
 * 注意:与后端 utilization(算法按外接方盒口径)不同,仅用于页面展示。
 */
export function placedItemVolume(p: PlacedItem): number {
  if (p.item_shape !== ItemShape.Cylinder) return p.width * p.height * p.depth;
  const { diameter, axis } = splitCylinderDims(p);
  return Math.PI * (diameter / 2) ** 2 * axis;
}

/** 尺寸展示:圆柱显示 Φ直径 × 轴高,立方体显示 长×宽×高 */
export function formatPlacedSize(p: PlacedItem): string {
  if (p.item_shape !== ItemShape.Cylinder) return `${p.width}×${p.depth}×${p.height}`;
  const { diameter, axis } = splitCylinderDims(p);
  return `Φ${diameter} × ${axis}`;
}

/** 货物尺寸展示（录入/清单用,与 formatPlacedSize 同风格） */
export function formatItemSize(it: {
  shape: ItemShape;
  width: number;
  height: number;
  depth: number;
}): string {
  if (it.shape === ItemShape.Cylinder) return `Φ${it.width} × ${it.height}`;
  return `${it.width} × ${it.depth} × ${it.height}`;
}

/** 箱型尺寸展示：长 × 宽 × 高 */
export function formatBinSize(b: { width: number; height: number; depth: number }): string {
  return `${b.width} × ${b.height} × ${b.depth}`;
}
