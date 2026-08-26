/** 预置标准货柜/车型（尺寸语义与全站一致：width=长, height=高, depth=宽，单位 mm） */
export interface ContainerPreset {
  name: string;
  code: string;
  desc: string;
  width: number;
  height: number;
  depth: number;
  max_weight: number;
  color: string;
  count: number;
  remark: string;
  /** 外部尺寸 [长, 高, 宽]（mm），仅标准集装箱有 */
  outer?: [number, number, number];
  /** 理论容积 CBM（内部容积，近似值），仅标准集装箱有 */
  volume?: number;
}

/** 标准集装箱/货车型预置库（加入后即为普通箱型行，可再编辑调整）。
 *  尺寸数据来源：ISO 标准集装箱内/外部尺寸（CIMC 等厂家规格表）。 */
export const CONTAINER_PRESETS: ContainerPreset[] = [
  {
    name: "20GP 标准集装箱",
    code: "20GP",
    desc: "20 英尺通用集装箱内尺寸",
    width: 5898,
    height: 2395,
    depth: 2352,
    max_weight: 21000,
    color: "#4dabf7",
    count: 1,
    remark: "小柜，适合重货",
    outer: [6058, 2591, 2438],
    volume: 33,
  },
  {
    name: "40GP 标准集装箱",
    code: "40GP",
    desc: "40 英尺通用集装箱内尺寸",
    width: 12032,
    height: 2395,
    depth: 2352,
    max_weight: 26500,
    color: "#69db7c",
    count: 1,
    remark: "标准大柜",
    outer: [12192, 2591, 2438],
    volume: 67,
  },
  {
    name: "40HQ 高柜集装箱",
    code: "40HQ",
    desc: "40 英尺高柜集装箱内尺寸",
    width: 12032,
    height: 2698,
    depth: 2352,
    max_weight: 26000,
    color: "#ffa94d",
    count: 1,
    remark: "加高，最常用柜型",
    outer: [12192, 2896, 2438],
    volume: 76,
  },
  {
    name: "45HQ 高柜集装箱",
    code: "45HQ",
    desc: "45 英尺高柜集装箱内尺寸",
    width: 13546,
    height: 2698,
    depth: 2352,
    max_weight: 28000,
    color: "#da77f2",
    count: 1,
    remark: "加长加高，美线常用",
    outer: [13716, 2896, 2438],
    volume: 86,
  },
  {
    name: "20RF 冷藏集装箱",
    code: "20RF",
    desc: "20 英尺冷藏集装箱内尺寸（机组占空间，内部小于干货箱）",
    width: 5428,
    height: 2240,
    depth: 2266,
    max_weight: 20000,
    color: "#22b8cf",
    count: 1,
    remark: "冷藏箱，内部比干货箱小，机组占空间",
    outer: [6058, 2591, 2438],
    volume: 28.5,
  },
  {
    name: "9.6米厢式货车",
    code: "9.6M",
    desc: "9.6 米厢式货车货厢近似内尺寸",
    width: 9500,
    height: 2400,
    depth: 2300,
    max_weight: 15000,
    color: "#748ffc",
    count: 1,
    remark: "厢式货车",
  },
];
