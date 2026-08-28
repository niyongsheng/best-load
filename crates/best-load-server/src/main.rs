//! standalone 入口：`cargo run -p best-load-server`。
//!
//! 环境变量：
//! - `BEST_LOAD_PORT`：监听端口（默认 3787）
//! - `BEST_LOAD_DB`：SQLite 文件路径（默认平台应用数据目录）

use std::path::PathBuf;

use best_load_server::DEFAULT_PORT;

/// 平台应用数据目录（不引新依赖，手写 ~30 行）：
/// - macOS：~/Library/Application Support/best-load
/// - Windows：%APPDATA%\best-load
/// - Linux：$XDG_DATA_HOME 或 ~/.local/share/best-load
fn default_db_path() -> PathBuf {
    let base = if cfg!(target_os = "macos") {
        std::env::var("HOME")
            .map(|h| PathBuf::from(h).join("Library/Application Support"))
            .unwrap_or_else(|_| PathBuf::from("."))
    } else if cfg!(target_os = "windows") {
        std::env::var("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("."))
    } else {
        std::env::var("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|_| std::env::var("HOME").map(|h| PathBuf::from(h).join(".local/share")))
            .unwrap_or_else(|_| PathBuf::from("."))
    };
    base.join("best-load").join("best-load.db")
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    // 供应商工具：`gen-key <机器指纹>` 离线生成激活码（隐藏子命令，仅 bin 目标存在，
    // 不进桌面壳；客户把设置页指纹发来 → 生成码 → 回发客户）。
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("gen-key") {
        let fp = args
            .get(2)
            .ok_or_else(|| std::io::Error::other("用法: best-load-server gen-key <机器指纹>"))?;
        let code = best_load_server::license::generate_code(fp).map_err(std::io::Error::other)?;
        println!("{code}");
        return Ok(());
    }

    let port = std::env::var("BEST_LOAD_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(DEFAULT_PORT);
    let db_path = std::env::var("BEST_LOAD_DB")
        .map(PathBuf::from)
        .unwrap_or_else(|_| default_db_path());
    best_load_server::serve(db_path, port).await
}
