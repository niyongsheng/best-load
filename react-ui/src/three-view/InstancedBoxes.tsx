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

/**
 * 实例渲染（文档风险点 5）：大批量箱体只产生 1 次 Draw Call。
 * 只接收 PlacedItem[]，不关心算法来源。
 */
export function InstancedBoxes({ items }: { items: PlacedItem[] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geometry = useMemo(() => new THREE.BoxGeometry(), []);
  const material = useMemo(() => new THREE.MeshStandardMaterial(), []);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();

    items.forEach((it, i) => {
      // 坐标对齐（py3dbp 语义）：原点在容器左下角，box 中心 = 角点 + 半尺寸
      pos.set(it.x + it.width / 2, it.y + it.height / 2, it.z + it.depth / 2);
      scale.set(it.width, it.height, it.depth);
      m.compose(pos, quat, scale);
      mesh.setMatrixAt(i, m);
      // 货物自带颜色优先，空值回落调色板
      color.set(HEX_RE.test(it.color) ? it.color : COLORS[i % COLORS.length]);
      mesh.setColorAt(i, color);
    });
    mesh.count = items.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [items]);

  return <instancedMesh ref={ref} args={[geometry, material, items.length]} />;
}
