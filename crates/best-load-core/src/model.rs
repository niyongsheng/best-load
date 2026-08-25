//! 核心数据模型：命名与字段对齐 smartpacker（应用需求驱动的 3D 装箱算法）。
//!
//! 算法字段直接沿用 smartpacker 的 `Bin`/`Item` 语义
//! （width/height/depth/updown/level/loadbear/allowed_float_ratio/color），
//! 在其上增加业务扩展字段（name/code/count/desc/remark）。
//! 结构体带 `#[typeshare]` 属性，由 typeshare 生成 TS 类型
//! （`react-ui/src/types/bindings.ts`），保证前后端类型同步。
//! 字段保持 snake_case 两端一致，不启用 serde rename。

use serde::{Deserialize, Serialize};
use typeshare::typeshare;

/// 箱型（业务层）：算法字段 + 名称/编码/数量等业务扩展。
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Bin {
    pub id: String,
    /// 箱型名称
    pub name: String,
    /// 箱型编码
    pub code: String,
    /// 描述
    pub desc: String,
    /// 宽（装载内尺寸，mm）
    pub width: f64,
    /// 高（mm）
    pub height: f64,
    /// 深（mm）
    pub depth: f64,
    /// 核定载重（kg）
    pub max_weight: f64,
    /// 渲染颜色
    pub color: String,
    /// 该箱型可用数量（装箱时展开为多个同型箱）
    pub count: u32,
    /// 备注
    pub remark: String,
}

/// 货物（业务层）：算法字段 + 名称/编码/数量等业务扩展。
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    /// 货物名称
    pub name: String,
    /// 货物编码
    pub code: String,
    /// 描述
    pub desc: String,
    /// 宽（mm）
    pub width: f64,
    /// 高（mm）
    pub height: f64,
    /// 深（mm）
    pub depth: f64,
    /// 重量（kg）
    pub weight: f64,
    /// 是否允许倒放（true=6 姿态全旋转，false=仅平面内 2 姿态）
    pub updown: bool,
    /// 装箱优先级（越小越先装）
    pub level: i32,
    /// 承重能力（越大越优先）
    pub loadbear: i32,
    /// 允许底面悬空的比例（0..=1）：放置时要求底面支撑占比 ≥ 1 − 该值。
    ///
    /// 0 表示必须完全支撑，1 表示不限制悬空；UI 未指定时默认 0.25。
    pub allowed_float_ratio: f64,
    /// 渲染颜色
    pub color: String,
    /// 件数（装箱时展开为多个货物实例）
    pub count: u32,
    /// 备注
    pub remark: String,
}

/// 装箱策略：smartpacker 可调开关的组合（对应 UI 的"策略下拉"）。
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackStrategy {
    /// 大件优先（false=小件优先）
    pub bigger_first: bool,
    /// 装箱顺序类型：1 一般 / 2 顶开
    pub put_type: i32,
}

/// 装箱请求。
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackInput {
    pub bins: Vec<Bin>,
    pub items: Vec<Item>,
    pub strategy: PackStrategy,
}

/// 一件已放置货物。
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlacedItem {
    /// 业务货物 id（不含展开序号）
    pub item_id: String,
    /// 货物名称
    pub name: String,
    /// 渲染颜色
    pub color: String,
    /// 摆放角点坐标（容器左下角为原点，x 右 / y 上 / z 前）
    pub x: f64,
    pub y: f64,
    pub z: f64,
    /// 摆放后的实际尺寸（已按旋转姿态换算）
    pub width: f64,
    pub height: f64,
    pub depth: f64,
    /// 旋转姿态编号（smartpacker RotationType 常量，0..5）
    pub rotation_type: u8,
    /// 放置序号（每箱内按真实放置顺序 1 起；用于 3D 预览逐步显示装箱进度）
    pub step: u32,
}

/// 单个箱子的装箱结果。
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BinPackResult {
    /// 业务箱型 id（不含展开序号）
    pub bin_id: String,
    /// 箱型名称
    pub bin_name: String,
    /// 箱体渲染颜色
    pub bin_color: String,
    /// 箱子实际尺寸
    pub width: f64,
    pub height: f64,
    pub depth: f64,
    pub max_weight: f64,
    pub placed_items: Vec<PlacedItem>,
    /// 本箱尝试装入但未装入的货物 id（含展开序号，见 strip 规则）
    pub unplaced_item_ids: Vec<String>,
    /// 体积利用率 0..=1
    pub utilization: f64,
    /// 已装入总重量（kg）
    pub total_weight: f64,
}

/// 装箱总结果：每个箱子一份 + 全局未装箱清单。
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackOutput {
    pub results: Vec<BinPackResult>,
    /// 全局未装箱货物 id（含展开序号）
    pub unplaced_item_ids: Vec<String>,
}
