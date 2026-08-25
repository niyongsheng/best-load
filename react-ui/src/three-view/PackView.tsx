import { Canvas } from "@react-three/fiber";
import { Grid, OrbitControls } from "@react-three/drei";
import type { BinPackResult } from "../types/bindings";
import { InstancedBoxes } from "./InstancedBoxes";

/**
 * R3F 三维视图：只接收 BinPackResult，与业务逻辑解耦。
 * 坐标系与 py3dbp 对齐（x 右 / y 上 / z 前），three.js 无需转置。
 */
export function PackView({ result }: { result?: BinPackResult }) {
  const size = result ? Math.max(result.width, result.height, result.depth) : 100;
  const binColor = result && result.bin_color ? result.bin_color : "#3b82f6";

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

      {result && <InstancedBoxes items={result.placed_items} />}

      <OrbitControls makeDefault />
    </Canvas>
  );
}
