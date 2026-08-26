//! best-load-core：3D 装箱核心算法库。
//!
//! 纯算法、无 IO、无 UI，只做计算；可独立发布 crates.io。
//! 对外仅暴露 [`pack`] 入口与数据模型（命名对齐 smartpacker）。

pub mod model;
pub mod packer;

pub use model::{
    Bin, BinPackResult, Item, ItemShape, PackInput, PackOutput, PackStrategy, PlacedItem,
};
pub use packer::{PackError, pack, validate_bin, validate_item};
