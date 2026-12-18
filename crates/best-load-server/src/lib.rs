//! best-load-server：本地 HTTP 服务。
//!
//! 提供装箱计算（POST /packer/arithmetic）与箱型/货物 CRUD（SQLite 持久化）。
//! 既可 `cargo run -p best-load-server` 独立运行（开发调试），
//! 也作为库被 tauri-shell 在应用启动时拉起（桌面形态）。

pub mod crypto;
pub mod db;
pub mod license;
mod license_public_key;
pub mod trial_shadow;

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

use license::{ActivationRequest, LicenseStatus, TrialGate};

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

    fn forbidden(message: impl Into<String>) -> Self {
        ApiError {
            status: StatusCode::FORBIDDEN,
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

impl From<license::LicenseError> for ApiError {
    fn from(e: license::LicenseError) -> Self {
        match e {
            license::LicenseError::Forbidden(m) => ApiError::forbidden(m),
            license::LicenseError::BadRequest(m) => ApiError::bad_request(m),
            license::LicenseError::Db(e) => ApiError::from(e),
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
///
/// 激活/试用门禁：计算前快照检查（已激活放行 / 未激活且次数与时长都未触发放行 /
/// 任一触发 403，无副作用）；计算成功后未激活用户才原子计数（失败/中断不计数，
/// 并发请求不会突破上限）。
async fn arithmetic(
    State(db): State<SharedDb>,
    Json(input): Json<PackInput>,
) -> Result<Json<PackOutput>, ApiError> {
    let gate = with_conn(&db, |conn| {
        license::check_trial(conn).map_err(ApiError::from)
    })?;
    let out = tokio::task::spawn_blocking(move || best_load_core::pack(&input)).await;
    match out {
        Ok(Ok(o)) => {
            if !matches!(gate, TrialGate::Activated) {
                // 成功才计数：原子条件自增，并发被抢时返回 403
                with_conn(&db, |conn| {
                    license::record_trial(conn).map_err(ApiError::from)
                })?;
            }
            Ok(Json(o))
        }
        Ok(Err(e)) => Err(ApiError::bad_request(e.to_string())),
        Err(e) => Err(ApiError::bad_request(format!("装箱任务失败：{e}"))),
    }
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

/// GET /license/status：激活状态（activated 由 server 每次按机器指纹动态重算）。
async fn license_status(State(db): State<SharedDb>) -> Result<Json<LicenseStatus>, ApiError> {
    with_conn(&db, |conn| Ok(Json(license::status(conn)?)))
}

/// POST /license/activate：提交激活码，成功返回最新激活状态。
async fn license_activate(
    State(db): State<SharedDb>,
    Json(body): Json<ActivationRequest>,
) -> Result<Json<LicenseStatus>, ApiError> {
    with_conn(&db, |conn| {
        Ok(Json(license::activate(conn, &body.activation_code)?))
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
        .route("/license/status", get(license_status))
        .route("/license/activate", post(license_activate))
        .layer(CorsLayer::permissive())
        .with_state(db)
}

/// 启动 HTTP 服务（阻塞直至进程退出）。
pub async fn serve(db_path: PathBuf, port: u16) -> std::io::Result<()> {
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = db::open(&db_path).map_err(std::io::Error::other)?;
    // 计算并缓存本机指纹、对齐 license 单例行（首建/指纹漂移重置），
    // 之后所有 handler 使用缓存指纹，保证会话内指纹稳定。
    license::init(&conn).map_err(std::io::Error::other)?;
    let app = router(Arc::new(Mutex::new(conn)));
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    println!(
        "best-load server listening on http://127.0.0.1:{port} (db: {})",
        db_path.display()
    );
    axum::serve(listener, app).await
}
