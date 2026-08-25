import { useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Edges, Grid, OrbitControls, useCursor } from "@react-three/drei";
import type { BinPackResult, PlacedItem } from "../types/bindings";
import { InstancedBoxes } from "./InstancedBoxes";

/** 选中/悬停轮廓：单独 mesh（微放大 + 描边），不干扰 instancedMesh 基础色。
 * 注：rotation_type 暂未参与 3D 渲染（历史行为），轮廓保持轴对齐即可；
 * 未来可视化旋转时需同步 InstancedBoxes 的矩阵四元数与轮廓。 */
function SelectedOutline({ item, color, opacity }: { item?: PlacedItem; color: string; opacity: number }) {
  if (!item) return null;
  return (
    <mesh
      position={[item.x + item.width / 2, item.y + item.height / 2, item.z + item.depth / 2]}
      scale={[item.width * 1.03, item.height * 1.03, item.depth * 1.03]}
    >
      <boxGeometry />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
      <Edges color={color} />
    </mesh>
  );
}

export interface PackViewProps {
  /** 当前箱完整结果：箱体尺寸/颜色 + 全部 placed_items（高亮查找用，不受滑块切片影响） */
  result?: BinPackResult;
  /** 实际渲染的已装件切片（父组件保证满量时数组身份稳定） */
  previewItems?: PlacedItem[];
  /** 选中件放置序号（与已装清单联动） */
  selectedStep?: number;
  /** 3D 点击某件（清单联动，不移动滑块） */
  onSelectStep?: (step: number) => void;
}

/**
 * R3F 三维视图：只接收 BinPackResult，与业务逻辑解耦。
 * 坐标系与 py3dbp 对齐（x 右 / y 上 / z 前），three.js 无需转置。
 */
export function PackView({ result, previewItems, selectedStep, onSelectStep }: PackViewProps) {
  const size = result ? Math.max(result.width, result.height, result.depth) : 100;
  const binColor = result && result.bin_color ? result.bin_color : "#3b82f6";
  const [hoveredStep, setHoveredStep] = useState<number | undefined>();

  /** 全量清单 step → item 映射：高亮查找不受滑块切片影响 */
  const stepMap = useMemo(() => new Map((result?.placed_items ?? []).map((p) => [p.step, p])), [result]);

  // 渲染切片变化（滑块/新结果）时清掉陈旧悬停
  useEffect(() => setHoveredStep(undefined), [previewItems]);
  useCursor(hoveredStep !== undefined);

  const hoveredItem =
    hoveredStep !== selectedStep && hoveredStep != null ? stepMap.get(hoveredStep) : undefined;

  return (
    <Canvas
      camera={{ position: [size * 2.2, size * 1.9, size * 2.2], fov: 50, near: 1, far: size * 20 }}
      style={{ background: "#14161a" }}
    >
      <color attach="background" args={["#14161a"]} />
      <ambientLight intensity={0.6} />
      <directionalLight position={[size, size * 1.5, size]} intensity={1.5} />

      {/* 坐标轴：红 x / 绿 y / 蓝 z，便于核对坐标系 */}
      <axesHelper args={[size * 0.4]} />

      {result && (
        <>
          {/* 箱体线框 */}
          <mesh position={[result.width / 2, result.height / 2, result.depth / 2]}>
            <boxGeometry args={[result.width, result.height, result.depth]} />
            <meshBasicMaterial wireframe color={binColor} transparent opacity={0.35} />
          </mesh>
          <Grid
            args={[size * 2, size * 2]}
            cellColor="#2a2e35"
            sectionColor="#3a3f47"
            position={[result.width / 2, 0, result.depth / 2]}
          />
        </>
      )}

      {result && previewItems && (
        <InstancedBoxes
          items={previewItems}
          onSelect={(step) => onSelectStep?.(step)}
          onHover={(step) => setHoveredStep(step)}
        />
      )}

      {/* 选中/悬停轮廓：来自全量清单（滑块拖到 0 时选中件仍可见） */}
      {selectedStep != null ? (
        <SelectedOutline item={stepMap.get(selectedStep)} color="#ffd43b" opacity={0.45} />
      ) : null}
      {hoveredItem ? <SelectedOutline item={hoveredItem} color="#ffffff" opacity={0.25} /> : null}

      <OrbitControls makeDefault />
    </Canvas>
  );
}
