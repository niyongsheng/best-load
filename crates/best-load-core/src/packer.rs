//! Packer 主调度：业务字段展开 → 调 smartpacker（应用需求驱动）→ 结果聚合。
//!
//! 与旧版占位贪心实现的关键差异：
//! - 多箱语义正确：每件货物只装一次（`distribute_items`），按箱依次分配；
//! - 货物 `count`/箱型 `count` 在算法侧展开为独立实例（编号 `id#序号`）；
//! - 每件货物的 `allowed_float_ratio`（允许悬空比例）原样传给 smartpacker。

use smartpacker::{Bin as SPBin, Item as SPItem, ItemType, PackOptions, Packer};
use std::collections::HashMap;
use std::fmt;

use crate::model::{Bin, BinPackResult, Item, ItemShape, PackInput, PackOutput, PlacedItem};

/// 单箱型校验：尺寸/载重必须为正，数量至少 1。
pub fn validate_bin(b: &Bin) -> Result<(), PackError> {
    if b.width <= 0.0 || b.height <= 0.0 || b.depth <= 0.0 {
        return Err(PackError(format!(
            "箱型「{}」尺寸必须大于 0（{}x{}x{}）",
            b.name, b.width, b.height, b.depth
        )));
    }
    if b.max_weight <= 0.0 {
        return Err(PackError(format!("箱型「{}」核定载重必须大于 0", b.name)));
    }
    if b.count == 0 {
        return Err(PackError(format!("箱型「{}」数量必须至少为 1", b.name)));
    }
    Ok(())
}

/// 单货物校验：尺寸必须为正、重量非负、数量至少 1。
pub fn validate_item(it: &Item) -> Result<(), PackError> {
    if it.width <= 0.0 || it.height <= 0.0 || it.depth <= 0.0 {
        return Err(PackError(format!(
            "货物「{}」尺寸必须大于 0（{}x{}x{}）",
            it.name, it.width, it.height, it.depth
        )));
    }
    if it.weight < 0.0 {
        return Err(PackError(format!("货物「{}」重量不能为负", it.name)));
    }
    if it.count == 0 {
        return Err(PackError(format!("货物「{}」数量必须至少为 1", it.name)));
    }
    if !(0.0..=1.0).contains(&it.allowed_float_ratio) {
        return Err(PackError(format!(
            "货物「{}」允许悬空比例必须在 0 到 1 之间",
            it.name
        )));
    }
    // 圆柱体（shape == Cylinder）width=depth=直径、height=轴高由录入侧保证；
    // 此处不硬校验 w==d——算法按外接 AABB 处理碰撞/支撑，旧客户端或手工 SQL
    // 传入不等值时退化为方盒语义仍可装箱，渲染侧对"无成对维度"也有回退。
    Ok(())
}

/// 装箱错误（输入不合法或算法内部失败），消息面向 API 直接返回。
#[derive(Debug, Clone)]
pub struct PackError(pub String);

impl fmt::Display for PackError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for PackError {}

/// 展开序号后缀形如 `#3`，剥离后得到业务 id。
fn strip_expand_suffix(partno: &str) -> String {
    match partno.rsplit_once('#') {
        Some((base, _)) => base.to_string(),
        None => partno.to_string(),
    }
}

/// 输入校验：逐箱型/货物校验 + 策略校验。
fn validate(input: &PackInput) -> Result<(), PackError> {
    for b in &input.bins {
        validate_bin(b)?;
    }
    for it in &input.items {
        validate_item(it)?;
    }
    if input.strategy.put_type < 0 {
        return Err(PackError("装载方式（put_type）不合法".to_string()));
    }
    Ok(())
}

/// 入口：校验 → 展开 → smartpacker 装箱 → 聚合结果。
pub fn pack(input: &PackInput) -> Result<PackOutput, PackError> {
    validate(input)?;

    let mut packer = Packer::new();

    // 箱型展开：count 个同型箱
    for b in &input.bins {
        for i in 0..b.count {
            let mut bin = SPBin::new(
                format!("{}#{}", b.id, i),
                [b.width, b.height, b.depth],
                b.max_weight,
            );
            bin.put_type = input.strategy.put_type;
            packer.add_bin(bin);
        }
    }

    // 货物展开：count 件同型货物
    for it in &input.items {
        // 业务形状 → smartpacker 形状（圆柱体在算法侧强制 updown=false、仅 2 姿态）
        let type_of = match it.shape {
            ItemShape::Cube => ItemType::Cube,
            ItemShape::Cylinder => ItemType::Cylinder,
        };
        for i in 0..it.count {
            packer.add_item(SPItem::new(
                format!("{}#{}", it.id, i),
                it.name.clone(),
                type_of,
                [it.width, it.height, it.depth],
                it.weight,
                it.level,
                it.loadbear,
                it.updown,
                it.color.clone(),
                it.allowed_float_ratio,
            ));
        }
    }

    packer.pack(&PackOptions {
        bigger_first: input.strategy.bigger_first,
        distribute_items: true,
        ..PackOptions::default()
    });

    // 业务箱型映射：展开后按编号打乱了下标，结果构造时直接查表取名称/颜色
    let bin_meta: HashMap<&str, (&str, &str)> = input
        .bins
        .iter()
        .map(|b| (b.id.as_str(), (b.name.as_str(), b.color.as_str())))
        .collect();

    let results: Vec<BinPackResult> = packer
        .bins()
        .iter()
        .map(|bin| {
            let bin_id = strip_expand_suffix(&bin.partno);
            let (bin_name, bin_color) = match bin_meta.get(bin_id.as_str()) {
                Some(&(n, c)) => (n.to_string(), c.to_string()),
                None => (bin_id.clone(), String::new()),
            };
            let placed_volume: f64 = bin
                .items
                .iter()
                .map(|i| i.dimension()[0] * i.dimension()[1] * i.dimension()[2])
                .sum();
            let placed_items = bin
                .items
                .iter()
                .map(|i| {
                    let [width, height, depth] = i.dimension();
                    let [x, y, z] = i.position;
                    PlacedItem {
                        item_id: strip_expand_suffix(&i.partno),
                        name: i.name.clone(),
                        color: i.color.clone(),
                        x,
                        y,
                        z,
                        width,
                        height,
                        depth,
                        rotation_type: i.rotation_type,
                        // 形状随算法物品保留（item.rs 的 type_of），回填供前端渲染
                        item_shape: match i.type_of {
                            ItemType::Cylinder => ItemShape::Cylinder,
                            ItemType::Cube => ItemShape::Cube,
                        },
                        // 截断安全:每箱件数有 500 件软上限,远小于 u32 上限
                        step: i.step as u32,
                    }
                })
                .collect();
            BinPackResult {
                bin_id,
                bin_name: bin_name.to_string(),
                bin_color: bin_color.to_string(),
                width: bin.width,
                height: bin.height,
                depth: bin.depth,
                max_weight: bin.max_weight,
                placed_items,
                // 与 placed 的 item_id 同一契约：统一剥离展开序号（业务 id 可能重复，表示多件未装）
                unplaced_item_ids: bin
                    .unfitted_items
                    .iter()
                    .map(|i| strip_expand_suffix(&i.partno))
                    .collect(),
                utilization: if bin.volume() > 0.0 {
                    placed_volume / bin.volume()
                } else {
                    0.0
                },
                total_weight: bin.total_weight(),
            }
        })
        .collect();

    Ok(PackOutput {
        results,
        unplaced_item_ids: packer
            .unfit_items
            .iter()
            .map(|i| strip_expand_suffix(&i.partno))
            .collect(),
    })
}
