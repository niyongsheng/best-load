import { useEffect, useMemo } from "react";
import * as THREE from "three";

/**
 * 箱体标尺：x/y/z 三轴刻度尺（粘贴箱体外沿）+ 刻度数字。
 * 刻度数字用 sprite + CanvasTexture：走系统字体渲染，不依赖 troika 的 CDN 字体
 * （桌面端离线时 drei <Text> 会静默缺字），且截图（gl.toDataURL）能一并带上。
 * 默认机位（相机位于 +x +y +z 八分象）可见的外沿：近侧地面棱（z=D）、右侧地面棱（x=W）
 * 与右侧垂直棱（x=W, z=D）。
 * 注：sprite/line 均不参与 raycast，避免遮住货物的 hover/点击。
 */

const FONT =
  'bold 96px -apple-system, "SF Pro", "Segoe UI", "PingFang SC", "Hiragino Sans GB", Arial, sans-serif';
const NUM_COLOR = "#c9cfd8";
const LINE_COLOR = "#b8c0cc";

/** 取“好看”的刻度步长（1/2/2.5/5 × 10^k），使刻度数不超过 maxTicks。
 * 密度按 ~8 调：数字宽度与间距在正视/右视投影下不至于互相压叠。 */
function niceStep(total: number, maxTicks = 8): number {
  let base = 1;
  for (;;) {
    for (const f of [1, 2, 2.5, 5]) {
      const step = f * base;
      if (total / step <= maxTicks) return step;
    }
    base *= 10;
  }
}

/** 文本 → 居中 sprite；worldHeight 为世界单位高度，宽度按画布比例 */
function makeText(text: string, worldHeight: number, color: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  ctx.font = FONT;
  const w = Math.ceil(ctx.measureText(text).width);
  canvas.width = w + 24;
  canvas.height = 128;
  const c = canvas.getContext("2d")!;
  c.font = FONT;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = color;
  c.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }),
  );
  sprite.scale.set((worldHeight * canvas.width) / canvas.height, worldHeight, 1);
  sprite.renderOrder = 3;
  sprite.raycast = () => {};
  return sprite;
}

interface RulerProps {
  width: number;
  height: number;
  depth: number;
  /**
   * 要显示的轴向标尺（默认全部）。正交视图中与视线平行的轴会坍缩成
   * 一串叠在一起的数字,由父组件按视图裁剪：正视 [x,y] / 右视 [y,z] / 俯视 [x,z]
   */
  axes?: ReadonlyArray<"x" | "y" | "z">;
}

export function Ruler({ width: W, height: H, depth: D, axes }: RulerProps) {
  const show = axes ?? (["x", "y", "z"] as const);
  const axesKey = show.join(""); // 稳定依赖,避免数组身份变化触发重建
  const { sprites, lines } = useMemo(() => {
    const m = Math.max(W, H, D);
    const tick = m * 0.02; // 刻度线长
    const gap = m * 0.008; // 刻度尺与箱体棱的间隔
    const numH = m * 0.0175; // 刻度数字世界高度（按需求减半）
    const lineY = m * 0.004; // 略抬离网格平面，防 z-fight
    const yOff = m * 0.012;

    const points: number[] = [];
    const sprites: THREE.Sprite[] = [];
    const pushLine = (a: [number, number, number], b: [number, number, number]) =>
      points.push(a[0], a[1], a[2], b[0], b[1], b[2]);

    const addTicks = (
      total: number,
      at: (i: number, v: number) => [number, number, number],
      baseAt: [number, number, number],
      extend: [number, number, number],
    ) => {
      // 刻度尺基线 + 每刻度向箱体外伸出的短线 + 数字
      pushLine(baseAt, at(total, total));
      const step = niceStep(total);
      for (let v = 0; v <= total; v += step) {
        const x = Math.round(v * 1e4) / 1e4; // 避免 250.00000001 类尾差
        pushLine(at(x, x), at(x, x).map((c, k) => c + extend[k] * tick) as [number, number, number]);
        const p = at(x, x).map((c, k) => c + extend[k] * (tick + numH * 0.55)) as [
          number,
          number,
          number,
        ];
        const s = makeText(String(x), numH, NUM_COLOR);
        s.position.set(p[0], p[1], p[2]);
        sprites.push(s);
      }
    };

    // y=0 地面上的标尺；x 轴标尺沿近侧棱（z = D），z 轴标尺沿右侧棱（x = W）
    if (show.includes("x")) {
      addTicks(
        W,
        (v) => [v, lineY, D + gap] as [number, number, number],
        [0, lineY, D + gap],
        [0, 0, 1],
      );
    }
    if (show.includes("z")) {
      addTicks(
        D,
        (v) => [W + gap, lineY, v] as [number, number, number],
        [W + gap, lineY, 0],
        [1, 0, 0],
      );
    }
    // y 轴标尺：右侧垂直棱（x = W, z = D），刻度向 +x 伸出
    if (show.includes("y")) {
      pushLine([W, lineY, D + gap], [W, H, D + gap]);
      const stepY = niceStep(H);
      for (let v = 0; v <= H; v += stepY) {
        const y = Math.round(v * 1e4) / 1e4;
        pushLine([W, y, D + gap], [W + tick, y, D + gap]);
        const s = makeText(String(y), numH, NUM_COLOR);
        s.position.set(W + gap + tick + numH * 0.55, y + yOff, D + gap);
        sprites.push(s);
      }
    }

    // 尺寸标注已按需求移除：标尺仅保留轴刻度与数字

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(points), 3));
    const material = new THREE.LineBasicMaterial({
      color: LINE_COLOR,
      transparent: true,
      opacity: 0.9,
    });
    const lines = new THREE.LineSegments(geometry, material);
    lines.renderOrder = 2;
    lines.raycast = () => {};
    return { sprites, lines };
  }, [W, H, D, axesKey]);

  // 尺寸变化/卸载时释放 GPU 资源
  useEffect(() => {
    return () => {
      lines.geometry.dispose();
      (lines.material as THREE.Material).dispose();
      sprites.forEach((s) => {
        (s.material as THREE.SpriteMaterial).map?.dispose();
        s.material.dispose();
      });
    };
  }, [sprites, lines]);

  return (
    <group>
      <primitive object={lines} />
      {sprites.map((s, i) => (
        <primitive key={i} object={s} />
      ))}
    </group>
  );
}
