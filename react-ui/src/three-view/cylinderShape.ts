import * as THREE from "three";
import { splitCylinderDims } from "../utils/geometry";

/** 圆柱 rim(上下圆环)的细分段数:与渲染几何体一致 */
export const RIM_SEGMENTS = 24;

/** 圆柱直径/轴高提取类型(实现见 utils/geometry,统计与渲染共用同一份推断) */
export type { CylinderDims } from "../utils/geometry";

/**
 * 从 PlacedItem 置换后的尺寸提取圆柱的直径/轴高:
 * 圆柱 width=depth=直径、height=轴高,且算法只允许 RT_WHD/RT_HWD 两种姿态,
 * 即置换后恰有两维相等(直径)、一维独有(轴高)。
 * 实现与统计口径共用(utils/geometry),避免渲染与统计对同一件货口径漂移。
 */
export const cylinderDims = splitCylinderDims;

/**
 * 圆柱姿态四元数。单位圆柱几何体轴沿局部 y,缩放先于旋转作用于局部轴
 * (矩阵 M = T·R·S),因此局部缩放恒为 [直径, 轴高, 直径]:
 * - RT_WHD(0) 立放:单位四元数 → 轴沿世界 y;
 * - RT_HWD(1) 卧放:绕 z 转 -90° → 局部 y 映射到世界 x,外形 [轴高, 直径, 直径]。
 * 两个姿态都是恒定值,模块级常量避免每实例/每渲染分配。
 */
const Q_IDENT = new THREE.Quaternion();
const Q_LAY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);

export function cylinderQuaternion(rotationType: number): THREE.Quaternion {
  return rotationType === 1 ? Q_LAY : Q_IDENT;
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
