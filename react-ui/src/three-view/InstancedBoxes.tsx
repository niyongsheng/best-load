import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { ItemShape, type PlacedItem } from "../types/bindings";
import { cylinderDims, cylinderQuaternion, RIM_POINTS, RIM_SEGMENTS } from "./cylinderShape";

/** 十六进制颜色校验（#rgb / #rrggbb） */
const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** 货物调色板（无自带颜色时按放置顺序取色） */
const COLORS = [
  "#ff6b6b",
  "#ffa94d",
  "#ffd43b",
  "#69db7c",
  "#38d9a9",
  "#4dabf7",
  "#748ffc",
  "#da77f2",
  "#f783ac",
  "#a9e34b",
];

/** 单位立方体 8 个角点 */
const CORNERS: readonly (readonly [number, number, number])[] = [
  [-0.5, -0.5, -0.5],
  [0.5, -0.5, -0.5],
  [0.5, 0.5, -0.5],
  [-0.5, 0.5, -0.5],
  [-0.5, -0.5, 0.5],
  [0.5, -0.5, 0.5],
  [0.5, 0.5, 0.5],
  [-0.5, 0.5, 0.5],
];

/** 12 条棱（两两角点组成一条线段） */
const EDGE_PAIRS: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 3], [3, 0], // 后侧面
  [4, 5], [5, 6], [6, 7], [7, 4], // 前侧面
  [0, 4], [1, 5], [2, 6], [3, 7], // 上下连接
];

/** 每个立方体实例的棱线顶点数：12 条棱 × 2 顶点 */
const EDGE_VERTICES_CUBE = 24;
/** 每个圆柱实例的棱线顶点数：上/下 rim 各 RIM_SEGMENTS 段 × 2 顶点 */
const EDGE_VERTICES_CYL = RIM_SEGMENTS * 4;

/** 每件货物的棱线顶点数（按形状区分） */
function edgeVertCount(it: PlacedItem): number {
  return it.item_shape === ItemShape.Cylinder ? EDGE_VERTICES_CYL : EDGE_VERTICES_CUBE;
}

/**
 * 实例渲染（文档风险点 5）：大批量箱体只产生 1 次 Draw Call。
 * 棱线不用实例化方式 —— three 0.185 中 LineSegments + InstancedBufferGeometry 属于
 * 半支持：draw 会按实例重复绘制，但 shader 的 USE_INSTANCING 只认 object.isInstancedMesh，
 * instanceMatrix 不进顶点变换（全部堆在原点）；且 computeBoundingSphere 忽略
 * instanceMatrix（_maxInstanceCount=undefined 致 count=NaN），球体留在原点会被视锥剔除。
 * 因此改为普通 BufferGeometry：手动把各实例变换乘进每条棱的顶点
 * （N 件 × 24/96 顶点，仅在装箱结果更新时重建）。
 */
export interface InstancedBoxesProps {
  items: PlacedItem[];
  /** 点击某件（携带放置序号，供清单联动） */
  onSelect?: (step: number) => void;
  /** 悬停某件（step 为 undefined 表示移出） */
  onHover?: (step?: number) => void;
}

export function InstancedBoxes({ items, onSelect, onHover }: InstancedBoxesProps) {
  // 按形状拆分：InstancedMesh 对每个实例变换整段 geometry，
  // 单 mesh 内无法按实例切换几何体 → 立方体/圆柱各一个 InstancedMesh
  const boxes = useMemo(() => items.filter((it) => it.item_shape !== ItemShape.Cylinder), [items]);
  const cylinders = useMemo(() => items.filter((it) => it.item_shape === ItemShape.Cylinder), [items]);

  const boxMeshRef = useRef<THREE.InstancedMesh>(null);
  const cylMeshRef = useRef<THREE.InstancedMesh>(null);
  const boxGeometry = useMemo(() => new THREE.BoxGeometry(), []);
  const cylGeometry = useMemo(() => new THREE.CylinderGeometry(0.5, 0.5, 1, 32), []);
  const material = useMemo(() => new THREE.MeshStandardMaterial(), []);
  const edgeGeometry = useMemo(
    () =>
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(24 * 3), 3),
      ),
    [],
  );
  const edgeMaterial = useMemo(
    () => new THREE.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.85 }),
    [],
  );

  useLayoutEffect(() => {
    const edgeTotal = items.reduce((s, it) => s + edgeVertCount(it), 0);
    // 扩容：按形状计得的顶点总量分配缓冲区（只扩不缩，drawRange 裁剪尾部）
    let edgePos = edgeGeometry.getAttribute("position") as THREE.BufferAttribute;
    if ((edgePos.array as Float32Array).length < edgeTotal * 3) {
      edgeGeometry.setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(edgeTotal * 3), 3),
      );
      // 已替换 attribute，必须重新取引用——否则写入/needsUpdate 都落在被替换掉的
      // 旧 buffer 上（首次渲染边缘全丢的根因：geometry 上挂的是大小正确但未写入的全零新 buffer）
      edgePos = edgeGeometry.getAttribute("position") as THREE.BufferAttribute;
    }

    const m = new THREE.Matrix4();
    const mEdge = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();
    const v = new THREE.Vector3();

    /* 写入一件实例：位置 = 角点 + 半尺寸；形状决定几何/缩放/旋转。
     * 注意：立方体的 width/height/depth 已是算法置换后的世界尺寸
     * （rotation_type 的 90° 旋转等价于轴向交换），scale 已隐含姿态，
     * 四元数恒为单位即可 —— 勿在此基础上再加旋转矩阵。 */
    function writeInstance(it: PlacedItem, mesh: THREE.InstancedMesh, idx: number, edgeBase: number) {
      pos.set(it.x + it.width / 2, it.y + it.height / 2, it.z + it.depth / 2);
      if (it.item_shape === ItemShape.Cylinder) {
        const { diameter, axis, fallback } = cylinderDims(it);
        if (fallback) {
          // 数据异常（无成对维度）：按 AABB 原样缩放渲染，与算法口径一致
          scale.set(it.width, it.height, it.depth);
          quat.identity();
        } else {
          // 局部缩放恒为 [直径, 轴高, 直径]（轴在局部 y），姿态只由旋转表达
          scale.set(diameter, axis, diameter);
          quat.copy(cylinderQuaternion(it.rotation_type));
        }
      } else {
        scale.set(it.width, it.height, it.depth);
        quat.identity();
      }
      m.compose(pos, quat, scale);
      mesh.setMatrixAt(idx, m);
      // 货物自带颜色优先，空值回落调色板
      color.set(HEX_RE.test(it.color) ? it.color : COLORS[idx % COLORS.length]);
      mesh.setColorAt(idx, color);

      // 棱线：微放大 1.002 避免与面片共面 z-fighting，同一矩阵逐顶点变换
      scale.multiplyScalar(1.002);
      mEdge.compose(pos, quat, scale);
      const arr = edgePos.array as Float32Array;
      if (it.item_shape === ItemShape.Cylinder) {
        let off = edgeBase;
        // 上 rim（y=+0.5）与下 rim（y=-0.5）各 RIM_SEGMENTS 段闭合环
        for (const rimY of [0.5, -0.5]) {
          for (let i = 0; i < RIM_SEGMENTS; i++) {
            const a = RIM_POINTS[i]!;
            const b = RIM_POINTS[(i + 1) % RIM_SEGMENTS]!;
            v.set(a[0], rimY, a[2]).applyMatrix4(mEdge).toArray(arr, off);
            v.set(b[0], rimY, b[2]).applyMatrix4(mEdge).toArray(arr, off + 3);
            off += 6;
          }
        }
      } else {
        EDGE_PAIRS.forEach(([a, b], e) => {
          v.fromArray(CORNERS[a]).applyMatrix4(mEdge).toArray(arr, edgeBase + e * 6);
          v.fromArray(CORNERS[b]).applyMatrix4(mEdge).toArray(arr, edgeBase + e * 6 + 3);
        });
      }
    }

    const boxMesh = boxMeshRef.current;
    const cylMesh = cylMeshRef.current;
    let boxIdx = 0;
    let cylIdx = 0;
    let edgeOffset = 0;
    for (const it of items) {
      if (it.item_shape === ItemShape.Cylinder) {
        if (cylMesh) writeInstance(it, cylMesh, cylIdx++, edgeOffset);
      } else if (boxMesh) {
        writeInstance(it, boxMesh, boxIdx++, edgeOffset);
      }
      edgeOffset += edgeVertCount(it) * 3;
    }

    if (boxMesh) boxMesh.count = boxes.length;
    if (cylMesh) cylMesh.count = cylinders.length;
    // 收缩时裁剪绘制范围，避免渲染陈旧尾部的“幽灵”棱线（进度滑块按 N 件逐步显示）
    edgeGeometry.setDrawRange(0, items.reduce((s, it) => s + edgeVertCount(it), 0));
    edgePos.needsUpdate = true;
    if (boxMesh) boxMesh.instanceMatrix.needsUpdate = true;
    if (cylMesh) cylMesh.instanceMatrix.needsUpdate = true;
    if (boxMesh?.instanceColor) boxMesh.instanceColor.needsUpdate = true;
    if (cylMesh?.instanceColor) cylMesh.instanceColor.needsUpdate = true;
  }, [items, boxes, cylinders, edgeGeometry]);

  return (
    <>
      {boxes.length > 0 && (
        <instancedMesh
          ref={boxMeshRef}
          args={[boxGeometry, material, boxes.length]}
          onClick={(e) => {
            e.stopPropagation();
            if (e.instanceId != null) onSelect?.(boxes[e.instanceId]!.step);
          }}
          onPointerOver={(e) => {
            if (e.instanceId != null) onHover?.(boxes[e.instanceId]!.step);
          }}
          onPointerOut={() => onHover?.(undefined)}
        />
      )}
      {cylinders.length > 0 && (
        <instancedMesh
          ref={cylMeshRef}
          args={[cylGeometry, material, cylinders.length]}
          onClick={(e) => {
            e.stopPropagation();
            if (e.instanceId != null) onSelect?.(cylinders[e.instanceId]!.step);
          }}
          onPointerOver={(e) => {
            if (e.instanceId != null) onHover?.(cylinders[e.instanceId]!.step);
          }}
          onPointerOut={() => onHover?.(undefined)}
        />
      )}
      <lineSegments geometry={edgeGeometry} material={edgeMaterial} frustumCulled={false} />
    </>
  );
}
