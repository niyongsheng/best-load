//! best-load-server：本地 HTTP 服务。
//!
//! 提供装箱计算（POST /packer/arithmetic）与箱型/货物 CRUD（SQLite 持久化）。
//! 既可 `cargo run -p best-load-server` 独立运行（开发调试），
//! 也作为库被 tauri-shell 在应用启动时拉起（桌面形态）。

pub mod db;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use best_load_core::{Bin, Item, PackInput, PackOutput, validate_bin, validate_item};
use serde::Serialize;
use tower_http::cors::CorsLayer;

/// 默认监听端口。
pub const DEFAULT_PORT: u16 = 3787;

type SharedDb = Arc<Mutex<rusqlite::Connection>>;

/// 取连接锁并执行操作（消除各 handler 重复的 `lock().expect("db lock poisoned")` 样板）。
fn with_conn<T>(
    db: &SharedDb,
    f: impl FnOnce(&rusqlite::Connection) -> Result<T, ApiError>,
) -> Result<T, ApiError> {
    let conn = db.lock().expect("db lock poisoned");
    f(&conn)
}

/// 统一错误响应：`{"error": "..."}`。
#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    fn bad_request(message: impl Into<String>) -> Self {
        ApiError {
            status: StatusCode::BAD_REQUEST,
            message: message.into(),
        }
    }

    fn not_found(message: impl Into<String>) -> Self {
        ApiError {
            status: StatusCode::NOT_FOUND,
            message: message.into(),
        }
    }
}

impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        ApiError {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            message: e.to_string(),
        }
    }
}

#[derive(Serialize)]
struct ErrorBody {
    error: String,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(ErrorBody {
                error: self.message,
            }),
        )
            .into_response()
    }
}

/// POST /packer/arithmetic：装箱计算。
/// 计算可能耗时（smartpacker 上界 ~O(n³)/箱），放入 blocking 线程池，
/// 避免阻塞运行时线程影响其他请求。
async fn arithmetic(Json(input): Json<PackInput>) -> Result<Json<PackOutput>, ApiError> {
    let out = tokio::task::spawn_blocking(move || best_load_core::pack(&input))
        .await
        .map_err(|e| ApiError::bad_request(format!("装箱任务失败：{e}")))?
        .map_err(|e| ApiError::bad_request(e.to_string()))?;
    Ok(Json(out))
}

async fn list_bins(State(db): State<SharedDb>) -> Result<Json<Vec<Bin>>, ApiError> {
    with_conn(&db, |conn| Ok(Json(db::list_bins(conn)?)))
}

async fn create_bin(
    State(db): State<SharedDb>,
    Json(mut b): Json<Bin>,
) -> Result<(StatusCode, Json<Bin>), ApiError> {
    if b.id.is_empty() {
        b.id = uuid::Uuid::new_v4().to_string();
    }
    validate_bin(&b).map_err(|e| ApiError::bad_request(e.to_string()))?;
    with_conn(&db, |conn| {
        db::insert_bin(conn, &b)?;
        Ok((StatusCode::CREATED, Json(b)))
    })
}

async fn update_bin(
    State(db): State<SharedDb>,
    Path(id): Path<String>,
    Json(b): Json<Bin>,
) -> Result<Json<Bin>, ApiError> {
    validate_bin(&b).map_err(|e| ApiError::bad_request(e.to_string()))?;
    with_conn(&db, |conn| {
        if db::update_bin(conn, &id, &b)? == 0 {
            return Err(ApiError::not_found(format!("箱型 {id} 不存在")));
        }
        Ok(Json(Bin { id, ..b }))
    })
}

async fn delete_bin(
    State(db): State<SharedDb>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    with_conn(&db, |conn| {
        if db::delete_bin(conn, &id)? == 0 {
            return Err(ApiError::not_found(format!("箱型 {id} 不存在")));
        }
        Ok(StatusCode::NO_CONTENT)
    })
}

async fn list_items(State(db): State<SharedDb>) -> Result<Json<Vec<Item>>, ApiError> {
    with_conn(&db, |conn| Ok(Json(db::list_items(conn)?)))
}

async fn create_item(
    State(db): State<SharedDb>,
    Json(mut it): Json<Item>,
) -> Result<(StatusCode, Json<Item>), ApiError> {
    if it.id.is_empty() {
        it.id = uuid::Uuid::new_v4().to_string();
    }
    validate_item(&it).map_err(|e| ApiError::bad_request(e.to_string()))?;
    with_conn(&db, |conn| {
        db::insert_item(conn, &it)?;
        Ok((StatusCode::CREATED, Json(it)))
    })
}

async fn update_item(
    State(db): State<SharedDb>,
    Path(id): Path<String>,
    Json(it): Json<Item>,
) -> Result<Json<Item>, ApiError> {
    validate_item(&it).map_err(|e| ApiError::bad_request(e.to_string()))?;
    with_conn(&db, |conn| {
        if db::update_item(conn, &id, &it)? == 0 {
            return Err(ApiError::not_found(format!("货物 {id} 不存在")));
        }
        Ok(Json(Item { id, ..it }))
    })
}

async fn delete_item(
    State(db): State<SharedDb>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    with_conn(&db, |conn| {
        if db::delete_item(conn, &id)? == 0 {
            return Err(ApiError::not_found(format!("货物 {id} 不存在")));
        }
        Ok(StatusCode::NO_CONTENT)
    })
}

/// 构造路由（供 `serve` 与测试复用）。
pub fn router(db: SharedDb) -> Router {
    Router::new()
        .route("/packer/arithmetic", post(arithmetic))
        .route("/packer/bins", get(list_bins).post(create_bin))
        .route("/packer/bins/{id}", put(update_bin).delete(delete_bin))
        .route("/packer/items", get(list_items).post(create_item))
        .route("/packer/items/{id}", put(update_item).delete(delete_item))
        .layer(CorsLayer::permissive())
        .with_state(db)
}

/// 启动 HTTP 服务（阻塞直至进程退出）。
pub async fn serve(db_path: PathBuf, port: u16) -> std::io::Result<()> {
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = db::open(&db_path).map_err(std::io::Error::other)?;
    let app = router(Arc::new(Mutex::new(conn)));
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    println!(
        "best-load server listening on http://127.0.0.1:{port} (db: {})",
        db_path.display()
    );
    axum::serve(listener, app).await
}
