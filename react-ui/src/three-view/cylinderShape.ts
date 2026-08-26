import * as THREE from "three";
import type { PlacedItem } from "../types/bindings";

/** 尺寸相等判定容差(浮点,毫米级精度差) */
const EPS = 1e-6;

/** 圆柱 rim(上下圆环)的细分段数:与渲染几何体一致 */
export const RIM_SEGMENTS = 24;

export interface CylinderDims {
  /** 直径(置换后成对的宽/深两维) */
  diameter: number;
  /** 轴高(置换后独一维) */
  axis: number;
  /** 尺寸数据异常(置换后无成对两维,如外部 API 直传 w≠d)时退化为 AABB 渲染 */
  fallback: boolean;
}

/**
 * 从 PlacedItem 置换后的尺寸提取圆柱的直径/轴高:
 * 圆柱 width=depth=直径、height=轴高,且算法只允许 RT_WHD/RT_HWD 两种姿态,
 * 即置换后恰有两维相等(直径)、一维独有(轴高)。
 */
export function cylinderDims(p: Pick<PlacedItem, "width" | "height" | "depth">): CylinderDims {
  const vals = [p.width, p.height, p.depth];
  const diameter = vals.find((v, i) => vals.some((u, j) => j !== i && Math.abs(u - v) < EPS));
  if (diameter === undefined) {
    return { diameter: p.width, axis: p.height, fallback: true };
  }
  const axis = vals.find((v) => Math.abs(v - diameter) >= EPS) ?? diameter;
  return { diameter, axis, fallback: false };
}

/**
 * 圆柱姿态四元数。单位圆柱几何体轴沿局部 y,缩放先于旋转作用于局部轴
 * (矩阵 M = T·R·S),因此局部缩放恒为 [直径, 轴高, 直径]:
 * - RT_WHD(0) 立放:单位四元数 → 轴沿世界 y;
 * - RT_HWD(1) 卧放:绕 z 转 -90° → 局部 y 映射到世界 x,外形 [轴高, 直径, 直径]。
 */
export function cylinderQuaternion(rotationType: number): THREE.Quaternion {
  return rotationType === 1
    ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2)
    : new THREE.Quaternion();
}

/** 圆柱 rim 单位环(直径 1,位于 y=0 平面)的采样点:按段数取角点,
 * 使用时以 ±0.5 的 y 偏移得到上/下 rim(轴沿局部 y)。 */
export const RIM_POINTS: readonly (readonly [number, number, number])[] = Array.from(
  { length: RIM_SEGMENTS },
  (_, i) => {
    const a = (i / RIM_SEGMENTS) * Math.PI * 2;
    return [0.5 * Math.cos(a), 0, 0.5 * Math.sin(a)] as const;
  },
);
