//! SQLite 持久化：bin（箱型）/ item（货物）两张表。
//!
//! v1 无迁移框架：`CREATE TABLE IF NOT EXISTS` 直建。
//! 字段与 `best_load_core::{Bin, Item}` 一一对应。

use std::path::Path;

use best_load_core::{Bin, Item};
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
  color    TEXT NOT NULL DEFAULT '',
  count    INTEGER NOT NULL DEFAULT 1,
  remark   TEXT NOT NULL DEFAULT ''
);
";

/// 打开（必要时创建）数据库并初始化表结构。
pub fn open(db_path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(db_path)?;
    conn.execute_batch(SCHEMA)?;
    Ok(conn)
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
        "INSERT INTO item (id, name, code, desc, width, height, depth, weight, updown, level, loadbear, color, count, remark)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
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
         weight=?8, updown=?9, level=?10, loadbear=?11, color=?12, count=?13, remark=?14
         WHERE id=?1",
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
            &it.color,
            it.count,
            &it.remark,
        ),
    )
}

pub fn delete_item(conn: &Connection, id: &str) -> rusqlite::Result<usize> {
    conn.execute("DELETE FROM item WHERE id=?1", [id])
}
