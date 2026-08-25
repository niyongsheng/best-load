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
}

/** 标准集装箱/货车型预置库（加入后即为普通箱型行，可再编辑调整） */
export const CONTAINER_PRESETS: ContainerPreset[] = [
  {
    name: "20GP 标准集装箱",
    code: "20GP",
    desc: "20 英尺通用集装箱内尺寸",
    width: 5898,
    height: 2393,
    depth: 2352,
    max_weight: 21000,
    color: "#4dabf7",
    count: 1,
    remark: "标准干货箱",
  },
  {
    name: "40GP 标准集装箱",
    code: "40GP",
    desc: "40 英尺通用集装箱内尺寸",
    width: 12032,
    height: 2393,
    depth: 2352,
    max_weight: 26500,
    color: "#69db7c",
    count: 1,
    remark: "标准干货箱",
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
    remark: "高柜",
  },
  {
    name: "45HQ 高柜集装箱",
    code: "45HQ",
    desc: "45 英尺高柜集装箱内尺寸",
    width: 13556,
    height: 2698,
    depth: 2352,
    max_weight: 28000,
    color: "#da77f2",
    count: 1,
    remark: "高柜",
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
