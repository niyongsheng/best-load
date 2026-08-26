//! Tauri 应用壳：胶水层。
//!
//! 启动时在进程内拉起 best-load-server（本地 HTTP 服务，端口 3787），
//! SQLite 数据文件放在系统应用数据目录（`app_data_dir()/best-load.db`）。

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db_path = dir.join("best-load.db");
            tauri::async_runtime::spawn(async move {
                if let Err(e) =
                    best_load_server::serve(db_path, best_load_server::DEFAULT_PORT).await
                {
                    eprintln!("[best-load] 本地 HTTP 服务退出: {e}");
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
