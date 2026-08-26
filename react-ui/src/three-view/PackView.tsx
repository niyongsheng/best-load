import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useThree } from "@react-three/fiber";
import { Edges, Grid, OrbitControls, OrthographicCamera, useCursor } from "@react-three/drei";
import { Button, Segmented } from "antd";
import { CameraOutlined, ColumnHeightOutlined } from "@ant-design/icons";
import { ItemShape, type BinPackResult, type PlacedItem } from "../types/bindings";
import { useT } from "../i18n/useT";
import { cylinderDims, cylinderQuaternion, RIM_POINTS } from "./cylinderShape";
import { InstancedBoxes } from "./InstancedBoxes";
import { Ruler } from "./Ruler";

/** 视图模式：透视 + 三种正交投影 */
type ViewMode = "persp" | "top" | "front" | "right";

interface ViewConfig {
  position: [number, number, number];
  up: [number, number, number];
  /** 正交视锥基准边（透视视图不用，为 0） */
  fit: number;
}

/** 各视图机位：俯视 up=-z 使 x 右 / z 下（俯视平面图）；右视前侧朝左（第三角投影惯例） */
function getViewConfig(view: ViewMode, r: BinPackResult, dist: number): ViewConfig {
  const cx = r.width / 2;
  const cy = r.height / 2;
  const cz = r.depth / 2;
  switch (view) {
    case "top":
      return { position: [cx, cy + dist, cz], up: [0, 0, -1], fit: Math.max(r.width, r.depth) };
    case "front":
      return { position: [cx, cy, cz + dist], up: [0, 1, 0], fit: Math.max(r.width, r.height) };
    case "right":
      return { position: [cx + dist, cy, cz], up: [0, 1, 0], fit: Math.max(r.depth, r.height) };
    default:
      // 透视沿用初始机位比例（0.5 * 2.2 : 1.9 = 0.8636）
      return { position: [dist, dist * (1.9 / 2.2), dist], up: [0, 1, 0], fit: 0 };
  }
}

/** 相机驱动：切视图/切箱时重设机位与视锥；target 跟进 OrbitControls（绕箱体中心旋转） */
function CameraRig({ config, center }: { config: ViewConfig; center: [number, number, number] }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls);
  const size = useThree((s) => s.size);
  // 注意：R3F 的 size 对象引用在每次 re-render 都会换新（内容不变），
  // 依赖必须用数值（resize 才会变），否则 hover 等本地状态引发的 re-render
  // 会重跑本 effect 把相机拉回初始机位（旋转/缩放自动“跳回”bug）。
  const { width: sizeW, height: sizeH } = size;

  useEffect(() => {
    camera.position.set(...config.position);
    camera.up.set(...config.up);
    camera.lookAt(...center);
    const o = camera as THREE.OrthographicCamera;
    if (o.isOrthographicCamera) {
      // 视锥自适应 canvas 宽高比：以 1.2 倍箱体周长径为基准
      const aspect = sizeW / sizeH;
      const half = config.fit * 0.6;
      o.left = -half * Math.max(1, aspect);
      o.right = half * Math.max(1, aspect);
      o.top = half * Math.max(1, 1 / aspect);
      o.bottom = -half * Math.max(1, 1 / aspect);
      o.updateProjectionMatrix();
    }
  }, [camera, config, center, sizeW, sizeH]);

  // 相机切换（正交 ⇄ 透视）会让 drei 重建 OrbitControls，本 effect 依赖 controls 身份，
  // 重建完成后自动把 target 应用到新实例（依赖数组里 controls 变化时二次运行）
  useEffect(() => {
    if (!controls) return;
    const c = controls as unknown as { target: THREE.Vector3; update: () => void };
    c.target.set(...center);
    c.update();
  }, [controls, center]);

  return null;
}

/** 选中/悬停轮廓：单独 mesh（微放大 + 描边），不干扰 instancedMesh 基础色。
 * 圆柱体与 InstancedBoxes 共享同一套尺寸/四元数推导（cylinderShape.ts），
 * 避免两处姿态漂移；立方体 rotation_type 已由 scale 隐含（见 InstancedBoxes 注释）。 */
function SelectedOutline({ item, color, opacity }: { item?: PlacedItem; color: string; opacity: number }) {
  // 圆柱 rim 的单位闭合环（LineLoop 自动闭合，y=0 平面，两环以 position 偏移到 ±0.5）
  const rimGeometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pts: number[] = [];
    for (const [x, , z] of RIM_POINTS) pts.push(x, 0, z);
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, []);

  if (!item) return null;
  if (item.item_shape === ItemShape.Cylinder) {
    const { diameter, axis, fallback } = cylinderDims(item);
    // fallback 时保持单位四元数（省略 quaternion prop 即默认值）
    const quat = fallback ? undefined : cylinderQuaternion(item.rotation_type);
    const scale: [number, number, number] = fallback
      ? [item.width * 1.03, item.height * 1.03, item.depth * 1.03]
      : [diameter * 1.03, axis * 1.03, diameter * 1.03];
    return (
      <group
        position={[item.x + item.width / 2, item.y + item.height / 2, item.z + item.depth / 2]}
        quaternion={quat}
        scale={scale}
      >
        <mesh>
          <cylinderGeometry args={[0.5, 0.5, 1, 32]} />
          <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
        </mesh>
        <lineLoop geometry={rimGeometry} position={[0, 0.5, 0]}>
          <lineBasicMaterial color={color} />
        </lineLoop>
        <lineLoop geometry={rimGeometry} position={[0, -0.5, 0]}>
          <lineBasicMaterial color={color} />
        </lineLoop>
      </group>
    );
  }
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
  /** 渲染循环：页面不可见时传 "never" 停止逐帧渲染（页面常驻挂载，display 隐藏不自动停） */
  frameloop?: "always" | "never";
}

/**
 * R3F 三维视图：只接收 BinPackResult，与业务逻辑解耦。
 * 坐标系与 py3dbp 对齐（x 右 / y 上 / z 前），three.js 无需转置。
 */
export function PackView({
  result,
  previewItems,
  selectedStep,
  onSelectStep,
  frameloop = "always",
}: PackViewProps) {
  const t = useT();
  const size = result ? Math.max(result.width, result.height, result.depth) : 100;
  const binColor = result && result.bin_color ? result.bin_color : "#3b82f6";
  const [view, setView] = useState<ViewMode>("persp");
  const [showRuler, setShowRuler] = useState(true);
  const [hoveredStep, setHoveredStep] = useState<number | undefined>();
  const glRef = useRef<THREE.WebGLRenderer | null>(null);

  /** 标尺轴向按视图裁剪：正交视图中与视线平行的轴会坍缩成一串数字 */
  const rulerAxes = useMemo<ReadonlyArray<"x" | "y" | "z">>(
    () =>
      view === "front"
        ? ["x", "y"]
        : view === "right"
          ? ["y", "z"]
          : view === "top"
            ? ["x", "z"]
            : ["x", "y", "z"],
    [view],
  );

  const center = useMemo<[number, number, number]>(
    () => (result ? [result.width / 2, result.height / 2, result.depth / 2] : [0, 0, 0]),
    [result],
  );
  const viewConfig = useMemo(
    () =>
      result
        ? getViewConfig(view, result, size * 2.2)
        : getViewConfig(
            "persp",
            { width: 100, height: 100, depth: 100 } as unknown as BinPackResult,
            220,
          ),
    [view, result, size],
  );

  /** 全量清单 step → item 映射：高亮查找不受滑块切片影响 */
  const stepMap = useMemo(() => new Map((result?.placed_items ?? []).map((p) => [p.step, p])), [result]);

  // 渲染切片变化（滑块/新结果）时清掉陈旧悬停
  useEffect(() => setHoveredStep(undefined), [previewItems]);
  useCursor(hoveredStep !== undefined);

  const takeScreenshot = () => {
    const gl = glRef.current;
    if (!gl) return;
    const a = document.createElement("a");
    a.href = gl.domElement.toDataURL("image/png");
    a.download = t("view.screenshotFilename");
    a.click();
  };

  const hoveredItem =
    hoveredStep !== selectedStep && hoveredStep != null ? stepMap.get(hoveredStep) : undefined;

  // 视图选项原为模块顶层常量,含 t 后在组件内构建(语言切换时更新)
  const viewOptions = [
    { label: t("view.perspective"), value: "persp" as ViewMode },
    { label: t("view.top"), value: "top" as ViewMode },
    { label: t("view.front"), value: "front" as ViewMode },
    { label: t("view.right"), value: "right" as ViewMode },
  ];

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      {/* 工具栏：视图切换 + 标尺 + 截图（悬浮于 3D 之上，不占布局） */}
      <div style={{ position: "absolute", top: 8, left: 8, zIndex: 10, display: "flex", gap: 8 }}>
        <Segmented
          size="small"
          value={view}
          onChange={(v) => setView(v as ViewMode)}
          options={viewOptions}
        />
        <Button
          size="small"
          type={showRuler ? "primary" : "default"}
          icon={<ColumnHeightOutlined />}
          onClick={() => setShowRuler((v) => !v)}
        >
          {t("view.ruler")}
        </Button>
        <Button size="small" icon={<CameraOutlined />} onClick={takeScreenshot}>
          {t("view.screenshot")}
        </Button>
      </div>
      {/* 3D 视口刻意不随应用主题切换:视口按 CAD 惯例保持暗色,
          灯光/网格/棱线配色均为暗底调校,浅色货物在暗底上对比更清晰 */}
      <Canvas
        frameloop={frameloop}
        camera={{ position: [size * 2.2, size * 1.9, size * 2.2], fov: 50, near: 1, far: size * 20 }}
        gl={{ preserveDrawingBuffer: true }}
        onCreated={({ gl }) => {
          glRef.current = gl;
        }}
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
            {/* 标尺：x/z/y 三轴刻度（与箱体结果联动，不受滑块切片影响） */}
            {showRuler && (
              <Ruler
                width={result.width}
                height={result.height}
                depth={result.depth}
                axes={rulerAxes}
              />
            )}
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

        {view !== "persp" && <OrthographicCamera makeDefault manual near={1} far={size * 20} />}
        <CameraRig config={viewConfig} center={center} />
        <OrbitControls makeDefault maxDistance={size * 8} minDistance={1} />
      </Canvas>
    </div>
  );
}
