import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { PlacedItem } from "../types/bindings";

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

/** 每个实例的棱线顶点数：12 条棱 × 2 顶点 */
const EDGE_VERTICES = 24;

/**
 * 实例渲染（文档风险点 5）：大批量箱体只产生 1 次 Draw Call。
 * 棱线不用实例化方式 —— three 0.185 中 LineSegments + InstancedBufferGeometry 属于
 * 半支持：draw 会按实例重复绘制，但 shader 的 USE_INSTANCING 只认 object.isInstancedMesh，
 * instanceMatrix 不进顶点变换（全部堆在原点）；且 computeBoundingSphere 忽略
 * instanceMatrix（_maxInstanceCount=undefined 致 count=NaN），球体留在原点会被视锥剔除。
 * 因此改为普通 BufferGeometry：手动把各实例变换乘进每条棱的顶点
 * （N 件 × 24 顶点，仅在装箱结果更新时重建）。
 */
export interface InstancedBoxesProps {
  items: PlacedItem[];
  /** 点击某件（携带放置序号，供清单联动） */
  onSelect?: (step: number) => void;
  /** 悬停某件（step 为 undefined 表示移出） */
  onHover?: (step?: number) => void;
}

export function InstancedBoxes({ items, onSelect, onHover }: InstancedBoxesProps) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const geometry = useMemo(() => new THREE.BoxGeometry(), []);
  const material = useMemo(() => new THREE.MeshStandardMaterial(), []);
  const edgeGeometry = useMemo(
    () =>
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(Math.max(items.length, 1) * EDGE_VERTICES * 3), 3),
      ),
    [],
  );
  const edgeMaterial = useMemo(
    () => new THREE.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.85 }),
    [],
  );

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();
    const v = new THREE.Vector3();
    const edgePos = edgeGeometry.getAttribute("position") as THREE.BufferAttribute;
    if ((edgePos.array as Float32Array).length < items.length * EDGE_VERTICES * 3) {
      edgeGeometry.setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(items.length * EDGE_VERTICES * 3), 3),
      );
    }

    items.forEach((it, i) => {
      // 坐标对齐（py3dbp 语义）：原点在容器左下角，box 中心 = 角点 + 半尺寸
      pos.set(it.x + it.width / 2, it.y + it.height / 2, it.z + it.depth / 2);
      scale.set(it.width, it.height, it.depth);
      m.compose(pos, quat, scale);
      mesh.setMatrixAt(i, m);
      // 货物自带颜色优先，空值回落调色板
      color.set(HEX_RE.test(it.color) ? it.color : COLORS[i % COLORS.length]);
      mesh.setColorAt(i, color);

      // 棱线：微放大 1.002 避免与面片共面 z-fighting，同一矩阵逐顶点变换
      scale.set(it.width * 1.002, it.height * 1.002, it.depth * 1.002);
      m.compose(pos, quat, scale);
      const base = i * EDGE_VERTICES * 3;
      const arr = edgePos.array as Float32Array;
      EDGE_PAIRS.forEach(([a, b], e) => {
        v.fromArray(CORNERS[a]).applyMatrix4(m).toArray(arr, base + e * 6);
        v.fromArray(CORNERS[b]).applyMatrix4(m).toArray(arr, base + e * 6 + 3);
      });
    });

    mesh.count = items.length;
    // 收缩时裁剪绘制范围，避免渲染陈旧尾部的“幽灵”棱线（进度滑块按 N 件逐步显示）
    edgeGeometry.setDrawRange(0, items.length * EDGE_VERTICES);
    edgePos.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [items, edgeGeometry]);

  return (
    <>
      <instancedMesh
        ref={meshRef}
        args={[geometry, material, items.length]}
        onClick={(e) => {
          e.stopPropagation();
          if (e.instanceId != null) onSelect?.(items[e.instanceId]!.step);
        }}
        onPointerOver={(e) => {
          if (e.instanceId != null) onHover?.(items[e.instanceId]!.step);
        }}
        onPointerOut={() => onHover?.(undefined)}
      />
      <lineSegments geometry={edgeGeometry} material={edgeMaterial} frustumCulled={false} />
    </>
  );
}
