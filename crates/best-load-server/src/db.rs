//! SQLite 持久化：bin（箱型）/ item（货物）两张表。
//!
//! v1 无迁移框架：`CREATE TABLE IF NOT EXISTS` 直建，`open()` 对缺列做轻量
//! ALTER 补全（见 [`migrate`]）。字段与 `best_load_core::{Bin, Item}` 一一对应。

use std::path::Path;

use best_load_core::{Bin, Item, ItemShape};
use rusqlite::{Connection, Row};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS bin (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  code       TEXT NOT NULL,
  desc       TEXT NOT NULL DEFAULT '',
  width      REAL NOT NULL,
  height     REAL NOT NULL,
  depth      REAL NOT NULL,
  max_weight REAL NOT NULL,
  color      TEXT NOT NULL DEFAULT '',
  count      INTEGER NOT NULL DEFAULT 1,
  remark     TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS item (
  id       TEXT PRIMARY KEY,
  name     TEXT NOT NULL,
  code     TEXT NOT NULL,
  desc     TEXT NOT NULL DEFAULT '',
  width    REAL NOT NULL,
  height   REAL NOT NULL,
  depth    REAL NOT NULL,
  weight   REAL NOT NULL,
  updown   INTEGER NOT NULL,
  level    INTEGER NOT NULL,
  loadbear INTEGER NOT NULL,
  shape    TEXT NOT NULL DEFAULT 'Cube',
  allowed_float_ratio REAL NOT NULL DEFAULT 0.25,
  color    TEXT NOT NULL DEFAULT '',
  count    INTEGER NOT NULL DEFAULT 1,
  remark   TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS license (
  id                  INTEGER PRIMARY KEY CHECK (id = 1),
  machine_fingerprint TEXT NOT NULL,
  activation_code     TEXT,
  activated_at        INTEGER,
  trial_used          INTEGER NOT NULL DEFAULT 0,
  trial_started_at    INTEGER,
  trial_sig           TEXT NOT NULL
);
";

/// 打开（必要时创建）数据库并初始化表结构 + 轻量迁移。
pub fn open(db_path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(db_path)?;
    init(&conn)?;
    Ok(conn)
}

/// 建表（IF NOT EXISTS）+ 缺列迁移。
pub(crate) fn init(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(SCHEMA)?;
    migrate(conn)
}

/// 通用缺列迁移：确保列存在，缺列用 ALTER 补上。bin/item 共用同一机制，
/// 新增列 = `MIGRATIONS` 加一行（列名 + 完整 DDL），不再逐列手写 if 块。
fn ensure_columns(conn: &Connection, table: &str, cols: &[(&str, &str)]) -> rusqlite::Result<()> {
    if cols.is_empty() {
        return Ok(());
    }
    let mut stmt = conn.prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))?;
    let names: Vec<String> = stmt
        .query_map([], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for (col, ddl) in cols {
        if !names.iter().any(|n| n == col) {
            conn.execute(&format!("ALTER TABLE {table} ADD COLUMN {col} {ddl}"), [])?;
        }
    }
    Ok(())
}

/// 轻量迁移：旧库缺列用 ALTER 补齐。
/// item 表：`allowed_float_ratio`（0.2 新增，缺省 0.25）/ `shape`（圆柱体支持新增，
/// 旧数据一律按立方体处理）。
/// 注：license 表不做迁移（开发阶段，试用方案变更直接重建 dev.db）。
fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    ensure_columns(
        conn,
        "item",
        &[
            ("allowed_float_ratio", "REAL NOT NULL DEFAULT 0.25"),
            ("shape", "TEXT NOT NULL DEFAULT 'Cube'"),
        ],
    )
}

fn bin_from_row(row: &Row) -> rusqlite::Result<Bin> {
    Ok(Bin {
        id: row.get("id")?,
        name: row.get("name")?,
        code: row.get("code")?,
        desc: row.get("desc")?,
        width: row.get("width")?,
        height: row.get("height")?,
        depth: row.get("depth")?,
        max_weight: row.get("max_weight")?,
        color: row.get("color")?,
        count: row.get("count")?,
        remark: row.get("remark")?,
    })
}

fn item_from_row(row: &Row) -> rusqlite::Result<Item> {
    Ok(Item {
        id: row.get("id")?,
        name: row.get("name")?,
        code: row.get("code")?,
        desc: row.get("desc")?,
        width: row.get("width")?,
        height: row.get("height")?,
        depth: row.get("depth")?,
        weight: row.get("weight")?,
        updown: row.get("updown")?,
        level: row.get("level")?,
        loadbear: row.get("loadbear")?,
        shape: ItemShape::from_db(&row.get::<_, String>("shape")?),
        allowed_float_ratio: row.get("allowed_float_ratio")?,
        color: row.get("color")?,
        count: row.get("count")?,
        remark: row.get("remark")?,
    })
}

pub fn list_bins(conn: &Connection) -> rusqlite::Result<Vec<Bin>> {
    let mut stmt = conn.prepare("SELECT * FROM bin ORDER BY name")?;
    let rows = stmt.query_map([], bin_from_row)?;
    rows.collect()
}

pub fn insert_bin(conn: &Connection, b: &Bin) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO bin (id, name, code, desc, width, height, depth, max_weight, color, count, remark)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        (
            &b.id,
            &b.name,
            &b.code,
            &b.desc,
            b.width,
            b.height,
            b.depth,
            b.max_weight,
            &b.color,
            b.count,
            &b.remark,
        ),
    )?;
    Ok(())
}

pub fn update_bin(conn: &Connection, id: &str, b: &Bin) -> rusqlite::Result<usize> {
    conn.execute(
        "UPDATE bin SET name=?2, code=?3, desc=?4, width=?5, height=?6, depth=?7,
         max_weight=?8, color=?9, count=?10, remark=?11 WHERE id=?1",
        (
            id,
            &b.name,
            &b.code,
            &b.desc,
            b.width,
            b.height,
            b.depth,
            b.max_weight,
            &b.color,
            b.count,
            &b.remark,
        ),
    )
}

pub fn delete_bin(conn: &Connection, id: &str) -> rusqlite::Result<usize> {
    conn.execute("DELETE FROM bin WHERE id=?1", [id])
}

pub fn list_items(conn: &Connection) -> rusqlite::Result<Vec<Item>> {
    let mut stmt = conn.prepare("SELECT * FROM item ORDER BY name")?;
    let rows = stmt.query_map([], item_from_row)?;
    rows.collect()
}

pub fn insert_item(conn: &Connection, it: &Item) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO item (id, name, code, desc, width, height, depth, weight, updown, level, loadbear, shape, allowed_float_ratio, color, count, remark)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
        (
            &it.id,
            &it.name,
            &it.code,
            &it.desc,
            it.width,
            it.height,
            it.depth,
            it.weight,
            it.updown,
            it.level,
            it.loadbear,
            it.shape.to_string(),
            it.allowed_float_ratio,
            &it.color,
            it.count,
            &it.remark,
        ),
    )?;
    Ok(())
}

pub fn update_item(conn: &Connection, id: &str, it: &Item) -> rusqlite::Result<usize> {
    conn.execute(
        "UPDATE item SET name=?2, code=?3, desc=?4, width=?5, height=?6, depth=?7,
         weight=?8, updown=?9, level=?10, loadbear=?11, shape=?12, allowed_float_ratio=?13,
         color=?14, count=?15, remark=?16 WHERE id=?1",
        (
            id,
            &it.name,
            &it.code,
            &it.desc,
            it.width,
            it.height,
            it.depth,
            it.weight,
            it.updown,
            it.level,
            it.loadbear,
            it.shape.to_string(),
            it.allowed_float_ratio,
            &it.color,
            it.count,
            &it.remark,
        ),
    )
}

pub fn delete_item(conn: &Connection, id: &str) -> rusqlite::Result<usize> {
    conn.execute("DELETE FROM item WHERE id=?1", [id])
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 旧库(v1,item 表无 allowed_float_ratio)init 后列被 ALTER 补上,
    /// 旧数据行取默认 0.25。
    #[test]
    fn migrate_adds_allowed_float_ratio_to_old_item_table() {
        let conn = Connection::open_in_memory().unwrap();
        // v1 schema：item 表无 allowed_float_ratio 列，含一行旧数据
        conn.execute_batch(
            "CREATE TABLE item (
               id TEXT PRIMARY KEY,
               name TEXT NOT NULL,
               code TEXT NOT NULL,
               desc TEXT NOT NULL DEFAULT '',
               width REAL NOT NULL,
               height REAL NOT NULL,
               depth REAL NOT NULL,
               weight REAL NOT NULL,
               updown INTEGER NOT NULL,
               level INTEGER NOT NULL,
               loadbear INTEGER NOT NULL,
               color TEXT NOT NULL DEFAULT '',
               count INTEGER NOT NULL DEFAULT 1,
               remark TEXT NOT NULL DEFAULT ''
             );
             INSERT INTO item (id, name, code, desc, width, height, depth, weight,
                               updown, level, loadbear, color, count, remark)
             VALUES ('legacy', '旧货', '', '', 10, 10, 10, 1, 1, 0, 5, '#fff', 1, '');",
        )
        .unwrap();

        init(&conn).unwrap();

        let mut stmt = conn
            .prepare("SELECT name FROM pragma_table_info('item')")
            .unwrap();
        let names: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert!(names.contains(&"allowed_float_ratio".to_string()));

        let allowed: f64 = conn
            .query_row(
                "SELECT allowed_float_ratio FROM item WHERE id='legacy'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(allowed, 0.25, "旧数据缺省 0.25");
    }

    /// 新库直接建表后 allowed_float_ratio 已是 schema 一部分,init 幂等。
    #[test]
    fn init_idempotent_on_fresh_db() {
        let conn = Connection::open_in_memory().unwrap();
        init(&conn).unwrap();
        init(&conn).unwrap(); // 二次执行不再重复 ALTER/建表
        let mut stmt = conn
            .prepare("SELECT name FROM pragma_table_info('item')")
            .unwrap();
        let names: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(
            names.iter().filter(|n| *n == "allowed_float_ratio").count(),
            1
        );
        assert_eq!(names.iter().filter(|n| *n == "shape").count(), 1);
    }

    /// 更旧的库(item 表无 shape 列,即圆柱体支持前的版本)init 后被 ALTER 补上,
    /// 旧数据行取默认 'Cube'。
    #[test]
    fn migrate_adds_shape_to_old_item_table() {
        let conn = Connection::open_in_memory().unwrap();
        // 旧 schema：item 表无 shape 列，含一行旧数据
        conn.execute_batch(
            "CREATE TABLE item (
               id TEXT PRIMARY KEY,
               name TEXT NOT NULL,
               code TEXT NOT NULL,
               desc TEXT NOT NULL DEFAULT '',
               width REAL NOT NULL,
               height REAL NOT NULL,
               depth REAL NOT NULL,
               weight REAL NOT NULL,
               updown INTEGER NOT NULL,
               level INTEGER NOT NULL,
               loadbear INTEGER NOT NULL,
               allowed_float_ratio REAL NOT NULL DEFAULT 0.25,
               color TEXT NOT NULL DEFAULT '',
               count INTEGER NOT NULL DEFAULT 1,
               remark TEXT NOT NULL DEFAULT ''
             );
             INSERT INTO item (id, name, code, desc, width, height, depth, weight,
                               updown, level, loadbear, allowed_float_ratio, color,
                               count, remark)
             VALUES ('legacy', '旧货', '', '', 10, 10, 10, 1, 1, 0, 5, 0.25, '#fff', 1, '');",
        )
        .unwrap();

        init(&conn).unwrap();

        let mut stmt = conn
            .prepare("SELECT name FROM pragma_table_info('item')")
            .unwrap();
        let names: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert!(names.contains(&"shape".to_string()));

        let shape: String = conn
            .query_row("SELECT shape FROM item WHERE id='legacy'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(shape, "Cube", "旧数据缺省按立方体");
    }
}
