//! pack() 集成测试：多箱分发、count 展开、输入校验。

use best_load_core::{Bin, Item, ItemShape, PackInput, PackStrategy, pack};

fn strategy() -> PackStrategy {
    PackStrategy {
        bigger_first: true,
        put_type: 1,
    }
}

fn bin(id: &str, w: f64, h: f64, d: f64, max_weight: f64, count: u32) -> Bin {
    Bin {
        id: id.to_string(),
        name: id.to_string(),
        code: String::new(),
        desc: String::new(),
        width: w,
        height: h,
        depth: d,
        max_weight,
        color: String::new(),
        count,
        remark: String::new(),
    }
}

fn item(id: &str, w: f64, h: f64, d: f64, weight: f64, updown: bool, count: u32) -> Item {
    Item {
        id: id.to_string(),
        name: id.to_string(),
        code: String::new(),
        desc: String::new(),
        width: w,
        height: h,
        depth: d,
        weight,
        updown,
        level: 1,
        loadbear: 100,
        shape: ItemShape::Cube,
        allowed_float_ratio: 0.25,
        color: String::new(),
        count,
        remark: String::new(),
    }
}

/// 圆柱货物：width=depth=直径、height=轴高（算法侧强制 updown=false）。
fn cylinder_item(id: &str, diameter: f64, height: f64, weight: f64, count: u32) -> Item {
    let mut it = item(id, diameter, height, diameter, weight, true, count);
    it.shape = ItemShape::Cylinder;
    it
}

fn input(bins: Vec<Bin>, items: Vec<Item>) -> PackInput {
    PackInput {
        bins,
        items,
        strategy: strategy(),
    }
}

/// 单箱两件全装下：坐标落在容器内、利用率正确。
#[test]
fn single_bin_two_items_all_placed() {
    let out = pack(&input(
        vec![bin("b1", 100.0, 100.0, 100.0, 1000.0, 1)],
        vec![
            item("i1", 50.0, 50.0, 50.0, 10.0, true, 1),
            item("i2", 40.0, 40.0, 40.0, 5.0, true, 1),
        ],
    ))
    .expect("pack ok");

    assert_eq!(out.results.len(), 1);
    let r = &out.results[0];
    assert_eq!(r.placed_items.len(), 2);
    assert!(r.unplaced_item_ids.is_empty());
    assert!(out.unplaced_item_ids.is_empty());

    let (vol, bin_vol) = (50.0f64.powi(3) + 40.0f64.powi(3), 100.0f64.powi(3));
    assert!((r.utilization - vol / bin_vol).abs() < 1e-9);
    assert!((r.total_weight - 15.0).abs() < 1e-9);

    for p in &r.placed_items {
        assert!(p.x >= 0.0 && p.y >= 0.0 && p.z >= 0.0);
        assert!(p.x + p.width <= 100.0 + 1e-6);
        assert!(p.y + p.height <= 100.0 + 1e-6);
        assert!(p.z + p.depth <= 100.0 + 1e-6);
    }
}

/// count 展开：5 件同型货，单箱只装得下 3 件，剩余进全局未装箱清单。
#[test]
fn count_expansion_and_unplaced() {
    // 箱 100x100x100，货 50x50x100：每箱至多 2 件（100/50=2 沿 x）；
    // 换成 60x60x60 货：100 箱里最多 1 件。用后者，count=3 → 装 1 剩 2。
    let out = pack(&input(
        vec![bin("b1", 100.0, 100.0, 100.0, 1000.0, 1)],
        vec![item("big", 60.0, 60.0, 60.0, 10.0, true, 3)],
    ))
    .expect("pack ok");

    let r = &out.results[0];
    assert_eq!(r.placed_items.len(), 1);
    assert_eq!(r.placed_items[0].item_id, "big");
    // 全局未装箱含 2 件（展开编号 big#x）
    assert_eq!(out.unplaced_item_ids.len(), 2);
    assert!(
        out.unplaced_item_ids
            .iter()
            .all(|id| id.starts_with("big#"))
    );
}

/// 多箱分发：2 个 10³ 箱 + 2 件 10³ 货 → 每箱恰好 1 件（每件只装一次）。
#[test]
fn multi_bin_distribution_each_item_once() {
    let out = pack(&input(
        vec![
            bin("b1", 10.0, 10.0, 10.0, 100.0, 1),
            bin("b2", 10.0, 10.0, 10.0, 100.0, 1),
        ],
        vec![
            item("i1", 10.0, 10.0, 10.0, 5.0, true, 1),
            item("i2", 10.0, 10.0, 10.0, 5.0, true, 1),
        ],
    ))
    .expect("pack ok");

    let total_placed: usize = out.results.iter().map(|r| r.placed_items.len()).sum();
    assert_eq!(total_placed, 2);
    assert!(out.results.iter().all(|r| r.placed_items.len() == 1));
    assert!(out.unplaced_item_ids.is_empty());
}

/// 每箱 placed_items 的 step 恰为 1..=n 的排列（真实放置顺序，
/// 不受 smartpacker put_order 空间重排影响，供前端滑块回放）。
#[test]
fn placed_items_steps_are_chronological_permutation() {
    let out = pack(&input(
        vec![bin("b1", 100.0, 100.0, 100.0, 1000.0, 1)],
        vec![
            item("i1", 40.0, 40.0, 40.0, 5.0, true, 3),
            item("i2", 20.0, 20.0, 20.0, 3.0, true, 2),
        ],
    ))
    .expect("pack ok");

    assert_eq!(out.results.len(), 1);
    let r = &out.results[0];
    assert!(!r.placed_items.is_empty());
    // 下标排序后应为 1..=n（无缺号、无重复、无 0）
    let mut steps: Vec<u32> = r.placed_items.iter().map(|p| p.step).collect();
    steps.sort_unstable();
    assert_eq!(steps, (1..=steps.len() as u32).collect::<Vec<_>>());
}

/// 同箱型 count=2：展开为 2 个箱子。
#[test]
fn bin_count_expansion() {
    let out = pack(&input(
        vec![bin("b1", 10.0, 10.0, 10.0, 100.0, 2)],
        vec![item("i1", 10.0, 10.0, 10.0, 5.0, true, 2)],
    ))
    .expect("pack ok");

    assert_eq!(out.results.len(), 2);
    assert_eq!(out.results[0].bin_id, "b1");
    assert_eq!(out.results[1].bin_id, "b1");
    assert!(out.unplaced_item_ids.is_empty());
}

/// 输入校验：尺寸/数量为 0 应报错。
#[test]
fn validation_errors() {
    let mut bad_bin = input(
        vec![bin("b1", 0.0, 10.0, 10.0, 100.0, 1)],
        vec![item("i1", 5.0, 5.0, 5.0, 5.0, true, 1)],
    );
    assert!(pack(&bad_bin).is_err());

    bad_bin.bins[0].width = 10.0;
    bad_bin.bins[0].count = 0;
    assert!(pack(&bad_bin).is_err());

    let bad_item = input(
        vec![bin("b1", 10.0, 10.0, 10.0, 100.0, 1)],
        vec![item("i1", 5.0, 5.0, 5.0, 5.0, true, 0)],
    );
    assert!(pack(&bad_item).is_err());

    // 允许悬空比例越界(>1)被拒绝
    let mut bad_ratio = input(
        vec![bin("b1", 10.0, 10.0, 10.0, 100.0, 1)],
        vec![item("i1", 5.0, 5.0, 5.0, 5.0, true, 1)],
    );
    bad_ratio.items[0].allowed_float_ratio = 1.5;
    assert!(pack(&bad_ratio).is_err());

    // 允许悬空比例负值被拒绝
    let mut bad_ratio_neg = input(
        vec![bin("b1", 10.0, 10.0, 10.0, 100.0, 1)],
        vec![item("i1", 5.0, 5.0, 5.0, 5.0, true, 1)],
    );
    bad_ratio_neg.items[0].allowed_float_ratio = -0.1;
    assert!(pack(&bad_ratio_neg).is_err());
}

/// 圆柱形状回填 + 旋转受限：PlacedItem 携带 Cylinder 标记,
/// rotation_type 只被算法限制在 {0,1}(立放/卧放),置换后成对两维相等(直径)。
#[test]
fn cylinder_shape_backfilled_and_rotation_limited() {
    let out = pack(&input(
        vec![bin("b1", 200.0, 200.0, 200.0, 1000.0, 1)],
        vec![cylinder_item("drum", 60.0, 80.0, 10.0, 3)],
    ))
    .expect("pack ok");

    let r = &out.results[0];
    assert_eq!(r.placed_items.len(), 3);
    for p in &r.placed_items {
        assert_eq!(p.item_shape, ItemShape::Cylinder);
        assert!(
            p.rotation_type <= 1,
            "圆柱仅允许 0/1 姿态, got {}",
            p.rotation_type
        );
        // 置换后两维相等 = 直径(d=width/depth),独一维 = 轴高(80)
        let mut dims = [p.width, p.height, p.depth];
        dims.sort_by(|a, b| a.partial_cmp(b).unwrap());
        assert!(
            (dims[0] - dims[1]).abs() < 1e-6,
            "成对两维(直径)应相等: {dims:?}"
        );
        assert!(
            (dims[2] - 80.0).abs() < 1e-6,
            "独一维(轴高)应为 80: {dims:?}"
        );
    }
}

/// 圆柱 width != depth(外部 API 直传的不规范数据)宽松接受,不退化为 400。
#[test]
fn cylinder_unequal_width_depth_accepted() {
    let mut it = cylinder_item("warped", 60.0, 80.0, 10.0, 1);
    it.width = 60.0;
    it.depth = 50.0; // 宽≠深,显式违反圆柱约定
    let out = pack(&input(
        vec![bin("b1", 200.0, 200.0, 200.0, 1000.0, 1)],
        vec![it],
    ))
    .expect("pack ok: 圆柱 w!=d 不应报错");
    assert_eq!(out.results[0].placed_items.len(), 1);
}
