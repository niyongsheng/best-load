//! 软件激活：机器指纹 + 激活码 + 免费试用（时长 与 次数 双重限制）。
//!
//! 离线授权方案（本地 server 与 Tauri 同机运行，指纹在本模块计算，前端零 IPC 新增）：
//! - 机器指纹 = Crockford32(SHA-256(machine_uid)) 截 25 字符。machine-uid 跨平台取
//!   Windows 注册表 MachineGuid / macOS IOPlatformUUID / Linux /etc/machine-id，
//!   获取失败时降级为 `主机名|用户名`。
//! - 激活码由授权签发端（OrnBase）用 Ed25519 私钥签发：
//!   `"B2" || Crockford32(Ed25519-sign("best-load:lic:v2:" || 指纹))`，
//!   64 字节签名 → 103 字符，含前缀共 105 字符。客户端离线验签，内置公钥见
//!   [`crate::license_public_key`]；签发私钥不在本开源仓库中，即使安装包被解包
//!   也无法伪造任意机器的激活码。
//! - 试用：未激活用户**首次启动起算 14 天**（`trial_started_at` 落库），**成功装箱
//!   1 次 +1**（`trial_used` 原子条件自增，上限 [`TRIAL_LIMIT`]）；**任一满足即需
//!   激活**：`trial_used >= 30` 或 `now >= 开始时间 + 14 天`。`trial_sig` 用独立
//!   消息域同时签名次数与开始时间，防手改 SQLite；并写入系统级影子存储
//!   （[`trial_shadow`]），卸载重装后按机器指纹同时恢复次数（max）与开始时间
//!   （min）——重装不能重置剩余次数，也不能推迟到期日。软门禁的极限是删除影子
//!   文件本身仍可重置（防普通卸载重装，不防专业逆向）。
//! - 时钟回拨只能延长时间维度，次数上限 30 次仍是硬约束；回拨收益被次数兜底
//!   （网络授时防护过重，开发阶段不引入）。
//! - 域分离：激活码与试用签名用不同消息域（LIC_DOMAIN / TRIAL_DOMAIN），
//!   杜绝跨用途重放；前缀含方案版本号（v2 = Ed25519 激活方案）。
//! - 本地试用签名的校验键随开源源码公开（见 `crypto.rs`），只防手改不防逆向。

use std::sync::OnceLock;

use ed25519_dalek::{Signature, VerifyingKey};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use typeshare::typeshare;

use crate::crypto::{CROCKFORD_ALPHABET, constant_time_eq};
use crate::trial_shadow;

/// 免费试用时长（天）。未激活用户自首次启动起算。
pub const TRIAL_DURATION_DAYS: i64 = 14;

/// 免费试用时长（秒）。
pub const TRIAL_DURATION_SECS: i64 = TRIAL_DURATION_DAYS * 24 * 60 * 60;

/// 免费试用成功装箱上限（成功执行装箱 1 次 +1，并发原子自增不超限）。
pub const TRIAL_LIMIT: u32 = 30;

/// 机器指纹规范串长度（无分隔；Crockford32 每字符 5 bit）。
pub const FINGERPRINT_CHARS: usize = 25;

/// 激活码前缀（v2 = Ed25519 方案；v1 的 25 字符 HMAC 方案已废弃）。
pub const ACTIVATION_PREFIX: &str = "B2";

/// 激活码规范串长度（前缀 2 + 64 字节签名 Crockford32 编码 103 字符）。
pub const ACTIVATION_CODE_CHARS: usize = 105;

/// Ed25519 签名字节数。
const SIGNATURE_BYTES: usize = 64;

/// 激活码签名消息域（v2 = Ed25519 方案）。
const LIC_DOMAIN: &str = "best-load:lic:v2:";
/// 试用（次数 + 开始时间）签名消息域（v2 = 双限方案）。
const TRIAL_DOMAIN: &[u8] = b"best-load:trial:v2:";

/// 本机指纹缓存（[`init`] 时计算一次，会话内稳定）。
static FINGERPRINT: OnceLock<String> = OnceLock::new();

/// 激活状态（由 server 动态计算，前端只读展示）。
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LicenseStatus {
    /// 当前是否已激活（server 每次按机器指纹验签激活码，不读持久化布尔）
    pub activated: bool,
    /// 机器指纹规范串（无分隔 25 字符；展示层自行加横线分组）
    pub machine_fingerprint: String,
    /// 已用试用次数（成功执行装箱 1 次 +1）
    pub trial_used: u32,
    /// 试用次数上限
    pub trial_limit: u32,
    /// 试用开始时间（unix 秒；null = 从未开始——已激活用户不会起算）。
    /// i64 超出 JS number 安全范围，typeshare 不支持 i64，用 serialized_as 映射：
    /// 外层 Option 保持可选属性，内层 Option 生成 `| null`（serde 对 None 输出 null）。
    #[typeshare(serialized_as = "Option<Option<number>>")]
    pub trial_started_at: Option<i64>,
    /// 试用到期时间（unix 秒；= 开始时间 + 14 天；未开始为 null）
    #[typeshare(serialized_as = "Option<Option<number>>")]
    pub trial_expires_at: Option<i64>,
}

/// 激活请求。
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivationRequest {
    /// 用户输入的激活码（允许带横线/空格/小写，server 归一化后验签）
    pub activation_code: String,
}

/// 激活/试用门禁结果（计算前快照检查，无副作用）。
pub enum TrialGate {
    /// 已激活，直接放行。
    Activated,
    /// 未激活且双限都未触发，当前已用次数与开始时间（payload 供单测断言）。
    Trial(u32, i64),
}

/// 激活相关业务错误（HTTP 映射见 lib.rs 的 `From<LicenseError> for ApiError`）。
#[derive(Debug)]
pub enum LicenseError {
    /// 试用耗尽等 → HTTP 403。
    Forbidden(String),
    /// 激活码格式/无效 → HTTP 400。
    BadRequest(String),
    /// 数据库错误 → HTTP 500。
    Db(rusqlite::Error),
}

/// 服务启动时调用：计算并缓存本机指纹 → 落库单例行（首建 / 指纹漂移重置）→
/// 未激活且未起算时启动 14 天试用（写 DB + 影子，二次启动幂等）。
pub fn init(conn: &Connection) -> rusqlite::Result<()> {
    let fp = compute_and_cache();
    init_impl(
        conn,
        &fp,
        unix_now,
        trial_shadow::read_trial,
        trial_shadow::write_trial,
    )
}

/// 会话内稳定的本机指纹（规范 25 字符，无分隔）。
pub fn current_fingerprint() -> String {
    compute_and_cache()
}

/// GET /license/status 核心：读行 + 篡改检测 + 动态激活判定。
pub fn status(conn: &Connection) -> rusqlite::Result<LicenseStatus> {
    let fp = current_fingerprint();
    status_impl(conn, &fp, trial_shadow::read_trial)
}

/// POST /license/activate 核心：归一化 → Ed25519 验签 → 落库 → 返回最新状态。
pub fn activate(conn: &Connection, raw_code: &str) -> Result<LicenseStatus, LicenseError> {
    let fp = current_fingerprint();
    activate_impl(conn, &fp, raw_code, trial_shadow::read_trial)
}

/// 装箱门禁（计算前快照检查，无副作用）：已激活放行；未激活且次数/时长任一未触发
/// 放行；任一触发 → 拒绝。
pub fn check_trial(conn: &Connection) -> Result<TrialGate, LicenseError> {
    let fp = current_fingerprint();
    check_trial_impl(
        conn,
        &fp,
        unix_now,
        trial_shadow::read_trial,
        trial_shadow::write_trial,
    )
}

/// 装箱成功后计数：原子条件自增（`trial_used < 上限`，并发请求只有一个成功），
/// 成功后同步影子并重签，返回最新已用次数。
pub fn record_trial(conn: &Connection) -> Result<u32, LicenseError> {
    let fp = current_fingerprint();
    record_trial_impl(
        conn,
        &fp,
        trial_shadow::read_trial,
        trial_shadow::write_trial,
    )
}

// ---------- 内部实现（全部显式传指纹，便于单测注入；公开入口取缓存指纹） ----------

/// 服务启动的试用初始化：指纹对齐 → 篡改检测 → 与影子对齐（次数 max / 时间 min，
/// 卸载重装后影子恢复累计，否则 init 直接写新值会覆盖旧影子）→ 未激活用户首次
/// 起算 14 天试用（写 DB + 影子，二次启动幂等）。
fn init_impl(
    conn: &Connection,
    fp: &str,
    now_fn: impl Fn() -> i64,
    read_shadow: impl Fn(&str) -> Option<(u32, i64)>,
    write_shadow: impl Fn(&str, u32, i64),
) -> rusqlite::Result<()> {
    reconcile_with(conn, fp)?;
    let row = verify_and_reset_row(conn, fp)?;
    if is_activated(&row, fp) {
        return Ok(()); // 已激活用户不启动试用计时
    }
    let (used, started) =
        merge_shadow(conn, fp, row.trial_used, row.trial_started_at, read_shadow)?;
    if started.is_none() {
        let t = now_fn();
        conn.execute(
            "UPDATE license SET trial_started_at = ?1, trial_sig = ?2 WHERE id = 1",
            params![t, sign_trial(used, Some(t))],
        )?;
        write_shadow(fp, used, t);
    }
    Ok(())
}

/// 首建/对齐单例行：行缺失时建行（指纹=当前、试用清零带签）；指纹漂移
/// （重装系统/换硬件/整库拷贝）→ 清激活 + 重置试用，按新机处理（全新 30 次 + 14 天）。
fn reconcile_with(conn: &Connection, fp: &str) -> rusqlite::Result<()> {
    ensure_row(conn, fp)?;
    conn.execute(
        "UPDATE license
         SET machine_fingerprint = ?1, activation_code = NULL, activated_at = NULL,
             trial_used = 0, trial_started_at = NULL, trial_sig = ?2
         WHERE id = 1 AND machine_fingerprint != ?1",
        params![fp, sign_trial(0, None)],
    )?;
    Ok(())
}

/// 行缺失时补建（运行中被删库的兜底，不做漂移重置）。
fn ensure_row(conn: &Connection, fp: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO license
           (id, machine_fingerprint, activation_code, activated_at, trial_used, trial_started_at, trial_sig)
         VALUES (1, ?1, NULL, NULL, 0, NULL, ?2)",
        params![fp, sign_trial(0, None)],
    )
    .map(|_| ())
}

/// 篡改检测 + 行存在性保证，返回有效行。正常路径单次读；
/// 仅当签名不匹配（DB 被手改）时重置试用并二次读。
fn verify_and_reset_row(conn: &Connection, fp: &str) -> rusqlite::Result<LicRow> {
    ensure_row(conn, fp)?;
    let row = read_row(conn)?.expect("ensure_row 后必有单例行");
    if constant_time_eq(
        row.trial_sig.as_bytes(),
        sign_trial(row.trial_used, row.trial_started_at).as_bytes(),
    ) {
        return Ok(row);
    }
    conn.execute(
        "UPDATE license SET trial_used = 0, trial_started_at = NULL, trial_sig = ?1 WHERE id = 1",
        params![sign_trial(0, None)],
    )?;
    Ok(read_row(conn)?.expect("重置后必有单例行"))
}

/// 终身累计：试用次数 = max(DB, 影子)，开始时间 = min(DB, 影子)。影子任一维度更
/// 严格 → 判定发生过卸载重装（DB 被清），以影子为准并回写 DB 保持两侧一致；
/// DB 被手改清零/改早时同样被影子兜住。返回合并后的 (used, started)。
fn merge_shadow(
    conn: &Connection,
    fp: &str,
    db_used: u32,
    db_started: Option<i64>,
    read_shadow: impl Fn(&str) -> Option<(u32, i64)>,
) -> rusqlite::Result<(u32, Option<i64>)> {
    let Some((shadow_used, shadow_started)) = read_shadow(fp) else {
        return Ok((db_used, db_started));
    };
    let used = db_used.max(shadow_used);
    // 影子更早（或 DB 尚未起算）→ 采用影子；否则保持 DB。
    let started = match db_started {
        Some(db) => {
            if shadow_started < db {
                Some(shadow_started)
            } else {
                Some(db)
            }
        }
        None => Some(shadow_started),
    };
    if used != db_used || started != db_started {
        conn.execute(
            "UPDATE license SET trial_used = ?1, trial_started_at = ?2, trial_sig = ?3 WHERE id = 1",
            params![used, started, sign_trial(used, started)],
        )?;
    }
    Ok((used, started))
}

/// 激活判定（纯函数，行内数据）：不读任何持久化布尔，每次用「当前指纹」验签存储的
/// 激活码。指纹漂移 / DB 拷贝 / 手改激活码 → 全部自动失活。
fn is_activated(row: &LicRow, fp: &str) -> bool {
    row.activation_code
        .as_deref()
        .is_some_and(|code| verify_code(code, fp))
}

/// 影子读写以 `impl Fn` 注入：生产传 `trial_shadow` 的读写函数，单测传临时文件桩。
fn status_impl(
    conn: &Connection,
    fp: &str,
    read_shadow: impl Fn(&str) -> Option<(u32, i64)>,
) -> rusqlite::Result<LicenseStatus> {
    let row = verify_and_reset_row(conn, fp)?;
    let (used, started) =
        merge_shadow(conn, fp, row.trial_used, row.trial_started_at, read_shadow)?;
    Ok(LicenseStatus {
        activated: is_activated(&row, fp),
        machine_fingerprint: fp.to_string(),
        trial_used: used,
        trial_limit: TRIAL_LIMIT,
        trial_started_at: started,
        trial_expires_at: started.map(|t| t + TRIAL_DURATION_SECS),
    })
}

fn activate_impl(
    conn: &Connection,
    fp: &str,
    raw_code: &str,
    read_shadow: impl Fn(&str) -> Option<(u32, i64)>,
) -> Result<LicenseStatus, LicenseError> {
    ensure_row(conn, fp).map_err(LicenseError::Db)?;
    let code = normalize_code(raw_code).map_err(LicenseError::BadRequest)?;
    if !verify_code(&code, fp) {
        return Err(LicenseError::BadRequest("激活码无效，请核对后重试".into()));
    }
    conn.execute(
        "UPDATE license SET activation_code = ?1, activated_at = ?2 WHERE id = 1",
        params![code, unix_now()],
    )
    .map_err(LicenseError::Db)?;
    status_impl(conn, fp, read_shadow).map_err(LicenseError::Db)
}

fn check_trial_impl(
    conn: &Connection,
    fp: &str,
    now_fn: impl Fn() -> i64,
    read_shadow: impl Fn(&str) -> Option<(u32, i64)>,
    write_shadow: impl Fn(&str, u32, i64),
) -> Result<TrialGate, LicenseError> {
    let row = verify_and_reset_row(conn, fp).map_err(LicenseError::Db)?;
    if is_activated(&row, fp) {
        return Ok(TrialGate::Activated);
    }
    let (used, started) =
        match merge_shadow(conn, fp, row.trial_used, row.trial_started_at, read_shadow)
            .map_err(LicenseError::Db)?
        {
            (used, Some(t)) => (used, t),
            (used, None) => {
                // 防御：运行中被删库等导致开始时间缺失，当场起算并同步影子，
                // 否则「删库 → 重新起算」即绕过影子层无限续期。
                let t = now_fn();
                conn.execute(
                    "UPDATE license SET trial_started_at = ?1, trial_sig = ?2 WHERE id = 1",
                    params![t, sign_trial(used, Some(t))],
                )
                .map_err(LicenseError::Db)?;
                write_shadow(fp, used, t);
                (used, t)
            }
        };
    if used >= TRIAL_LIMIT || now_fn() >= started + TRIAL_DURATION_SECS {
        return Err(LicenseError::Forbidden(
            "试用已结束（次数用尽或超出时限），请前往「设置 → 激活」解锁".into(),
        ));
    }
    Ok(TrialGate::Trial(used, started))
}

fn record_trial_impl(
    conn: &Connection,
    fp: &str,
    read_shadow: impl Fn(&str) -> Option<(u32, i64)>,
    write_shadow: impl Fn(&str, u32, i64),
) -> Result<u32, LicenseError> {
    // 原子条件自增：并发请求同时完成时只有一个成功，不会突破上限。
    // （with_conn 的 Mutex 闭包内调用，检查与自增之间无其他写者。）
    let changed = conn
        .execute(
            "UPDATE license SET trial_used = trial_used + 1 WHERE id = 1 AND trial_used < ?1",
            params![TRIAL_LIMIT],
        )
        .map_err(LicenseError::Db)?;
    if changed == 0 {
        return Err(LicenseError::Forbidden(
            "试用已结束（次数用尽或超出时限），请前往「设置 → 激活」解锁".into(),
        ));
    }
    // 条件自增使签名失效：读新值 → 与影子对齐 → 重签 + 影子同步
    let row = read_row(conn)
        .map_err(LicenseError::Db)?
        .expect("自增后必有单例行");
    let (used, started) = merge_shadow(conn, fp, row.trial_used, row.trial_started_at, read_shadow)
        .map_err(LicenseError::Db)?;
    conn.execute(
        "UPDATE license SET trial_sig = ?1 WHERE id = 1",
        params![sign_trial(used, started)],
    )
    .map_err(LicenseError::Db)?;
    // 影子同步：卸载重装后据此恢复累计（失败静默，DB 仍是会话内底账）
    if let Some(t) = started {
        write_shadow(fp, used, t);
    }
    Ok(used)
}

struct LicRow {
    activation_code: Option<String>,
    trial_used: u32,
    trial_started_at: Option<i64>,
    trial_sig: String,
}

fn read_row(conn: &Connection) -> rusqlite::Result<Option<LicRow>> {
    conn.query_row(
        "SELECT activation_code, trial_used, trial_started_at, trial_sig FROM license WHERE id = 1",
        [],
        |row| {
            Ok(LicRow {
                activation_code: row.get(0)?,
                trial_used: row.get::<_, i64>(1)? as u32,
                trial_started_at: row.get(2)?,
                trial_sig: row.get(3)?,
            })
        },
    )
    .optional()
}

// ---------- 指纹与激活码计算 ----------

fn compute_and_cache() -> String {
    FINGERPRINT.get_or_init(compute_fingerprint).clone()
}

fn compute_fingerprint() -> String {
    let raw = machine_uid::get().unwrap_or_else(|_| fallback_uid());
    fingerprint_of(&raw)
}

/// machine-uid 获取失败的降级：`主机名|用户名`（不引新依赖，纯 std）。
fn fallback_uid() -> String {
    let host = if cfg!(target_os = "windows") {
        std::env::var("COMPUTERNAME").unwrap_or_default()
    } else {
        std::fs::read_to_string("/etc/hostname")
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|_| std::env::var("HOSTNAME").unwrap_or_default())
    };
    let user = std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .unwrap_or_default();
    format!("{host}|{user}")
}

/// 机器指纹：SHA-256(machine_uid) → Crockford32 → 截 25 字符（高 125 bit）。
fn fingerprint_of(raw: &str) -> String {
    let digest = Sha256::digest(raw.as_bytes());
    crate::crypto::crockford(&digest)[..FINGERPRINT_CHARS].to_string()
}

/// 校验激活码：`B2` 前缀 + Crockford32 解码 64 字节签名 + Ed25519 验签
/// （签名消息绑定当前机器指纹）。
fn verify_code(code: &str, fp: &str) -> bool {
    let Some(encoded) = code.strip_prefix(ACTIVATION_PREFIX) else {
        return false;
    };
    let Some(signature_bytes) = crate::crypto::crockford_decode(encoded) else {
        return false;
    };
    let Ok(signature_arr) = <[u8; SIGNATURE_BYTES]>::try_from(signature_bytes.as_slice()) else {
        return false;
    };
    let signature = Signature::from_bytes(&signature_arr);
    let Some(verifying_key) = verifying_key() else {
        return false;
    };
    let message = format!("{LIC_DOMAIN}{fp}");
    verifying_key
        .verify_strict(message.as_bytes(), &signature)
        .is_ok()
}

/// 解析内置公钥：SPKI DER base64 → Ed25519 32 字节公钥。
fn parse_public_key(spki_b64: &str) -> Option<VerifyingKey> {
    use base64::Engine as _;
    let der = base64::engine::general_purpose::STANDARD
        .decode(spki_b64)
        .ok()?;
    // Ed25519 SubjectPublicKeyInfo 固定前缀 12 字节 + 32 字节公钥
    const SPKI_PREFIX: [u8; 12] = [
        0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
    ];
    if der.len() != 44 || der[..12] != SPKI_PREFIX {
        return None;
    }
    let key_bytes: [u8; 32] = der[12..].try_into().ok()?;
    VerifyingKey::from_bytes(&key_bytes).ok()
}

/// 生产环境使用内置的正式验签公钥（解析一次后缓存）。
#[cfg(not(test))]
fn verifying_key() -> Option<VerifyingKey> {
    static KEY: OnceLock<Option<VerifyingKey>> = OnceLock::new();
    *KEY.get_or_init(|| parse_public_key(crate::license_public_key::LICENSE_PUBLIC_KEY))
}

/// 单测使用确定性测试密钥对，避免依赖正式私钥（正式私钥绝不进入仓库）。
#[cfg(test)]
fn verifying_key() -> Option<VerifyingKey> {
    Some(test_signing_key().verifying_key())
}

#[cfg(test)]
fn test_signing_key() -> ed25519_dalek::SigningKey {
    ed25519_dalek::SigningKey::from_bytes(&[7u8; 32])
}

/// 试用（次数 + 开始时间）签名：HMAC(本地完整性键, TRIAL_DOMAIN || "次数|时间") 前
/// 10 字节 → 16 字符（80 bit 恰好）。NULL 时间签 "none" 占位，任一侧被手改均校验失败。
fn sign_trial(used: u32, started: Option<i64>) -> String {
    let started_str = started.map_or_else(|| "none".to_string(), |t| t.to_string());
    crate::crypto::token(TRIAL_DOMAIN, format!("{used}|{started_str}").as_bytes(), 10)
}

// ---------- 归一化 ----------

/// 激活码归一化：大写 → 去 `-`/空白 → Crockford 容错映射（O→0、I/L→1、U→V）→
/// 长度 / 前缀 / 字符集校验（客户手抄/OCR 错字、带横线分组都能容错）。
fn normalize_code(raw: &str) -> Result<String, String> {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch.to_ascii_uppercase() {
            'O' => out.push('0'),
            'I' | 'L' => out.push('1'),
            'U' => out.push('V'),
            c @ '0'..='9' | c @ 'A'..='Z' => out.push(c),
            '-' | ' ' | '\t' | '\n' | '\r' => {}
            _ => return Err(format!("激活码包含非法字符 {ch:?}")),
        }
    }
    if out.len() != ACTIVATION_CODE_CHARS {
        return Err(format!("激活码长度应为 {ACTIVATION_CODE_CHARS} 字符"));
    }
    if !out.starts_with(ACTIVATION_PREFIX) {
        return Err("激活码无效，请核对后重试".into());
    }
    for ch in out.chars() {
        if !CROCKFORD_ALPHABET.contains(ch) {
            return Err(format!("激活码包含非法字符 {ch:?}"));
        }
    }
    Ok(out)
}

/// 激活时间戳（unix 秒，仅展示，不参与任何判定——永久有效）。
fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

// ---------- 单元测试 ----------

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::path::PathBuf;
    use std::rc::Rc;

    /// 固定测试指纹（25 个合法 Crockford 字符），避免触碰 machine_uid。
    const TEST_FP: &str = "0123456789ABCDEFGHJKMNPQR";

    /// 基准"首次启动"时刻（unix 秒），与真实时间无关。
    const T0: i64 = 1_700_000_000;

    /// 一天的秒数。
    const DAY: i64 = 86400;

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        crate::db::init(&c).unwrap();
        c
    }

    /// 带横线分组 + 全小写的展示形式（模拟客户手抄粘贴）。
    fn dashed_lower(s: &str) -> String {
        let mut out = String::new();
        for (i, ch) in s.chars().enumerate() {
            if i > 0 && i % 5 == 0 {
                out.push('-');
            }
            out.push(ch.to_ascii_lowercase());
        }
        out
    }

    /// 可变时钟桩：返回 (推进句柄, 读取闭包)，初始停在 T0；推进句柄模拟时间流逝。
    /// 过期边界（第 13/14 天）只能靠注入时钟测试——签名不可伪造，改系统时间不必要。
    fn clock() -> (Rc<Cell<i64>>, impl Fn() -> i64) {
        let now = Rc::new(Cell::new(T0));
        let reader = {
            let now = now.clone();
            move || now.get()
        };
        (now, reader)
    }

    /// 影子桩：无影子（大多数单测不触碰真实系统位置）。
    fn no_shadow(_fp: &str) -> Option<(u32, i64)> {
        None
    }

    fn no_write(_fp: &str, _used: u32, _started: i64) {}

    /// 文件影子桩：读写临时文件（重装/篡改模拟用；每个测试独立路径避免并行干扰）。
    /// 闭包各自持有路径克隆，返回原路径供清理。
    #[allow(clippy::type_complexity)] // 影子桩闭包签名，测试专用
    fn shadow_stubs(
        name: &str,
    ) -> (
        impl Fn(&str) -> Option<(u32, i64)>,
        impl Fn(&str, u32, i64),
        PathBuf,
    ) {
        let path =
            std::env::temp_dir().join(format!("bl-lic-shadow-{name}-{}", std::process::id()));
        let read_path = path.clone();
        let write_path = path.clone();
        (
            move |fp: &str| crate::trial_shadow::read_from_file(fp, &read_path),
            move |fp: &str, used: u32, started: i64| {
                let _ = crate::trial_shadow::write_to_file(fp, used, started, &write_path);
            },
            path,
        )
    }

    /// 未激活状态下依次 check + record（模拟一次成功装箱），返回已用次数。
    fn run_once(conn: &Connection, fp: &str, now_fn: &impl Fn() -> i64) -> u32 {
        assert!(matches!(
            check_trial_impl(conn, fp, now_fn, no_shadow, no_write).unwrap(),
            TrialGate::Trial(_, _)
        ));
        record_trial_impl(conn, fp, no_shadow, no_write).unwrap()
    }

    /// 用确定性测试私钥签发激活码（与 OrnBase 签发端算法一致）。
    fn code_for_test(fp: &str) -> String {
        use ed25519_dalek::Signer as _;
        let sig = test_signing_key().sign(format!("{LIC_DOMAIN}{fp}").as_bytes());
        format!(
            "{ACTIVATION_PREFIX}{}",
            crate::crypto::crockford(&sig.to_bytes())
        )
    }

    #[test]
    fn 指纹与激活码定长且确定性() {
        let fp = fingerprint_of("some-machine");
        assert_eq!(fp.len(), FINGERPRINT_CHARS);
        assert_eq!(fp, fingerprint_of("some-machine"));
        let code = code_for_test(&fp);
        assert_eq!(code.len(), ACTIVATION_CODE_CHARS);
        assert_eq!(code, code_for_test(&fp));
        assert_ne!(fingerprint_of("machine-a"), fingerprint_of("machine-b"));
        // 跨实现测试向量：与 OrnBase 签发端（Node crypto + crockfordEncode）一致
        assert_eq!(
            code_for_test(TEST_FP),
            "B281H0QH1VHMMCGDZEP1CZJ534Z3M2Q5J32PZF5SGQ2BGGKGRJMEBFMSV9YCWQWM7C522BA87XVWM4DQBSMW5F3GZ51CZ07ST60WJ1Y18"
        );
    }

    #[test]
    fn 生产公钥常量可解析() {
        assert!(parse_public_key(crate::license_public_key::LICENSE_PUBLIC_KEY).is_some());
        assert!(parse_public_key("not-base64").is_none());
    }

    #[test]
    fn 归一化容错错字与分隔() {
        let code = code_for_test(TEST_FP);
        // 带横线小写输入归一化为规范串
        assert_eq!(normalize_code(&dashed_lower(&code)).unwrap(), code);
        // Crockford 易混字符容错：0/O、1/I/L、V/U 映射回规范字符
        let mut typo = String::new();
        for ch in code.chars() {
            match ch {
                '0' => typo.push('O'),
                '1' => typo.push('I'),
                'V' => typo.push('U'),
                other => typo.push(other),
            }
        }
        assert_eq!(normalize_code(&typo).unwrap(), code);
        // 非法字符（@ 不是 Crockford 合法字符）/ 长度不足 / 前缀错误拒绝
        assert!(normalize_code(&"@".repeat(ACTIVATION_CODE_CHARS)).is_err());
        assert!(normalize_code("12345").is_err());
        let bad_prefix = format!("X2{}", &code[2..]);
        assert!(normalize_code(&bad_prefix).is_err());
    }

    #[test]
    fn 首建行试用清零且激活为否() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        let st = status_impl(&c, TEST_FP, no_shadow).unwrap();
        assert!(!st.activated);
        assert_eq!(st.trial_used, 0);
        assert_eq!(st.trial_limit, TRIAL_LIMIT);
        assert_eq!(st.machine_fingerprint, TEST_FP);
    }

    #[test]
    fn 首次init起算试用且幂等() {
        let c = conn();
        let (_, now) = clock();
        init_impl(&c, TEST_FP, &now, no_shadow, no_write).unwrap();
        let st = status_impl(&c, TEST_FP, no_shadow).unwrap();
        assert!(!st.activated);
        assert_eq!(st.trial_used, 0);
        assert_eq!(st.trial_started_at, Some(T0));
        assert_eq!(st.trial_expires_at, Some(T0 + TRIAL_DURATION_SECS));
        // 二次启动（时间已流逝）不覆盖开始时间
        let (advance, later) = clock();
        advance.set(T0 + 3 * DAY);
        init_impl(&c, TEST_FP, &later, no_shadow, no_write).unwrap();
        assert_eq!(
            status_impl(&c, TEST_FP, no_shadow)
                .unwrap()
                .trial_started_at,
            Some(T0)
        );
    }

    #[test]
    fn 已激活用户不启动试用计时() {
        let c = conn();
        activate_impl(&c, TEST_FP, &code_for_test(TEST_FP), no_shadow).unwrap();
        let (_, now) = clock();
        init_impl(&c, TEST_FP, &now, no_shadow, no_write).unwrap();
        let st = status_impl(&c, TEST_FP, no_shadow).unwrap();
        assert!(st.activated);
        assert_eq!(st.trial_used, 0);
        assert_eq!(st.trial_started_at, None);
        assert_eq!(st.trial_expires_at, None);
    }

    #[test]
    fn 指纹未变时reconcile保留激活() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        activate_impl(&c, TEST_FP, &code_for_test(TEST_FP), no_shadow).unwrap();
        reconcile_with(&c, TEST_FP).unwrap(); // 模拟重启
        assert!(status_impl(&c, TEST_FP, no_shadow).unwrap().activated);
    }

    #[test]
    fn 指纹漂移清空激活与试用() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        activate_impl(&c, TEST_FP, &code_for_test(TEST_FP), no_shadow).unwrap();
        let other = fingerprint_of("other-machine");
        assert_ne!(other, TEST_FP);
        reconcile_with(&c, &other).unwrap(); // 模拟换机
        let st = status_impl(&c, &other, no_shadow).unwrap();
        assert!(!st.activated);
        assert_eq!(st.trial_used, 0);
        assert_eq!(st.trial_started_at, None);
    }

    #[test]
    fn 三十次成功装箱后第三十一次拒绝() {
        let c = conn();
        let (_, now) = clock();
        init_impl(&c, TEST_FP, &now, no_shadow, no_write).unwrap();
        for i in 1..=30u32 {
            assert_eq!(run_once(&c, TEST_FP, &now), i);
        }
        assert!(matches!(
            check_trial_impl(&c, TEST_FP, &now, no_shadow, no_write),
            Err(LicenseError::Forbidden(_))
        ));
    }

    #[test]
    fn 并发计数不超上限() {
        let c = conn();
        let (_, now) = clock();
        init_impl(&c, TEST_FP, &now, no_shadow, no_write).unwrap();
        for i in 1..=30u32 {
            assert_eq!(
                record_trial_impl(&c, TEST_FP, no_shadow, no_write).unwrap(),
                i
            );
        }
        // 第 31 次原子自增失败（条件不满足），不会出现 31
        assert!(matches!(
            record_trial_impl(&c, TEST_FP, no_shadow, no_write),
            Err(LicenseError::Forbidden(_))
        ));
        assert_eq!(status_impl(&c, TEST_FP, no_shadow).unwrap().trial_used, 30);
    }

    #[test]
    fn 试用期内在最后时刻放行到期后拒绝() {
        let c = conn();
        let (advance, now) = clock();
        init_impl(&c, TEST_FP, &now, no_shadow, no_write).unwrap();
        // 第 13 天仍可用
        advance.set(T0 + 13 * DAY + 12 * 3600);
        assert!(matches!(
            check_trial_impl(&c, TEST_FP, &now, no_shadow, no_write).unwrap(),
            TrialGate::Trial(0, _)
        ));
        // 差 1 秒到期 → 放行
        advance.set(T0 + TRIAL_DURATION_SECS - 1);
        assert!(matches!(
            check_trial_impl(&c, TEST_FP, &now, no_shadow, no_write).unwrap(),
            TrialGate::Trial(_, _)
        ));
        // 恰好到期 → 403
        advance.set(T0 + TRIAL_DURATION_SECS);
        assert!(matches!(
            check_trial_impl(&c, TEST_FP, &now, no_shadow, no_write),
            Err(LicenseError::Forbidden(_))
        ));
    }

    #[test]
    fn 双限任一触发即拒绝() {
        // 次数维度：30 次用满但未到期 → 拒绝（次数优先兜底）
        let c = conn();
        let (_, now) = clock();
        init_impl(&c, TEST_FP, &now, no_shadow, no_write).unwrap();
        for _ in 0..30u32 {
            record_trial_impl(&c, TEST_FP, no_shadow, no_write).unwrap();
        }
        assert!(matches!(
            check_trial_impl(&c, TEST_FP, &now, no_shadow, no_write),
            Err(LicenseError::Forbidden(_))
        ));
        // 时间维度：29 次（未用满）但已到期 → 拒绝（时间维度兜底）
        let c2 = conn();
        let (advance2, now2) = clock();
        init_impl(&c2, TEST_FP, &now2, no_shadow, no_write).unwrap();
        for _ in 0..29u32 {
            record_trial_impl(&c2, TEST_FP, no_shadow, no_write).unwrap();
        }
        advance2.set(T0 + TRIAL_DURATION_SECS);
        assert!(matches!(
            check_trial_impl(&c2, TEST_FP, &now2, no_shadow, no_write),
            Err(LicenseError::Forbidden(_))
        ));
    }

    #[test]
    fn 激活成功错误码与手改失活() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        let code = code_for_test(TEST_FP);
        // 带横线小写的码也能激活（归一化生效）
        let st = activate_impl(&c, TEST_FP, &dashed_lower(&code), no_shadow).unwrap();
        assert!(st.activated);
        // 篡改签名（最后一个字符换成另一个合法 Crockford 字符）→ 验签失败
        let mut tampered = code.clone();
        let last = tampered.pop().unwrap();
        let replacement = if last == '0' { '1' } else { '0' };
        tampered.push(replacement);
        assert!(matches!(
            activate_impl(&c, TEST_FP, &tampered, no_shadow),
            Err(LicenseError::BadRequest(_))
        ));
        // 其他机器的激活码不能激活本机
        let other_code = code_for_test(&fingerprint_of("other-machine"));
        assert!(matches!(
            activate_impl(&c, TEST_FP, &other_code, no_shadow),
            Err(LicenseError::BadRequest(_))
        ));
        // 长度不足 / 非法前缀
        assert!(matches!(
            activate_impl(&c, TEST_FP, "12345", no_shadow),
            Err(LicenseError::BadRequest(_))
        ));
        assert!(matches!(
            activate_impl(&c, TEST_FP, &format!("C2{}", &code[2..]), no_shadow),
            Err(LicenseError::BadRequest(_))
        ));
        // 手改 DB 激活码 → 验签失败 → 失活
        c.execute(
            "UPDATE license SET activation_code = ?1 WHERE id = 1",
            params![TEST_FP],
        )
        .unwrap();
        assert!(!status_impl(&c, TEST_FP, no_shadow).unwrap().activated);
        c.execute(
            "UPDATE license SET activation_code = ?1 WHERE id = 1",
            params![tampered],
        )
        .unwrap();
        assert!(!status_impl(&c, TEST_FP, no_shadow).unwrap().activated);
    }

    #[test]
    fn 篡改次数或开始时间被签名校验重置() {
        let c = conn();
        let (_, now) = clock();
        init_impl(&c, TEST_FP, &now, no_shadow, no_write).unwrap();
        record_trial_impl(&c, TEST_FP, no_shadow, no_write).unwrap(); // used = 1
        // 手改次数（改多）且不重签 → 校验失败重置清零
        c.execute("UPDATE license SET trial_used = 29 WHERE id = 1", [])
            .unwrap();
        assert_eq!(status_impl(&c, TEST_FP, no_shadow).unwrap().trial_used, 0);
        // 手改开始时间（改早想多拿试用）→ 重置未开始
        c.execute(
            "UPDATE license SET trial_started_at = ?1 WHERE id = 1",
            params![T0 - 999 * DAY],
        )
        .unwrap();
        assert_eq!(
            status_impl(&c, TEST_FP, no_shadow)
                .unwrap()
                .trial_started_at,
            None
        );
    }

    #[test]
    fn 手改次数或开始时间被影子兜住() {
        let (shadow_read, shadow_write, path) = shadow_stubs("tamper");
        let _ = std::fs::remove_file(&path);
        // 原机：首启起算 T0，成功装箱 3 次（影子同步 (3, T0)）
        let c1 = conn();
        let (_, now) = clock();
        init_impl(&c1, TEST_FP, &now, &shadow_read, &shadow_write).unwrap();
        for _ in 0..3u32 {
            record_trial_impl(&c1, TEST_FP, &shadow_read, &shadow_write).unwrap();
        }
        assert_eq!(
            status_impl(&c1, TEST_FP, &shadow_read).unwrap().trial_used,
            3
        );
        // 手改 DB：次数清零 + 开始时间改到未来且破坏签名 → verify 重置 → merge 拉回影子
        c1.execute(
            "UPDATE license SET trial_used = 0, trial_started_at = ?1, trial_sig = '' WHERE id = 1",
            params![T0 + 100 * DAY],
        )
        .unwrap();
        let st = status_impl(&c1, TEST_FP, &shadow_read).unwrap();
        assert_eq!(st.trial_used, 3);
        assert_eq!(st.trial_started_at, Some(T0));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn merge_shadow取次数更大时间更早并回写() {
        // 影子次数更小 + 时间更晚 → 保持 DB
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        c.execute(
            "UPDATE license SET trial_used = 2, trial_started_at = ?1, trial_sig = ?2 WHERE id = 1",
            params![T0, sign_trial(2, Some(T0))],
        )
        .unwrap();
        let st = status_impl(&c, TEST_FP, |_| Some((1, T0 + 5 * DAY))).unwrap();
        assert_eq!(st.trial_used, 2);
        assert_eq!(st.trial_started_at, Some(T0));
        // 影子次数更大 + 时间更早 → 以影子为准并回写 DB
        let st = status_impl(&c, TEST_FP, |_| Some((9, T0 - 5 * DAY))).unwrap();
        assert_eq!(st.trial_used, 9);
        assert_eq!(st.trial_started_at, Some(T0 - 5 * DAY));
        let row = read_row(&c).unwrap().unwrap();
        assert_eq!(row.trial_used, 9);
        assert_eq!(row.trial_started_at, Some(T0 - 5 * DAY));
        // DB 为空（重装）且影子存在 → 采用影子
        let c2 = conn();
        let st = status_impl(&c2, TEST_FP, |_| Some((7, T0))).unwrap();
        assert_eq!(st.trial_used, 7);
        assert_eq!(st.trial_expires_at, Some(T0 + TRIAL_DURATION_SECS));
        // 两侧都空 → 清零未开始
        let c3 = conn();
        assert_eq!(status_impl(&c3, TEST_FP, no_shadow).unwrap().trial_used, 0);
        assert_eq!(
            status_impl(&c3, TEST_FP, no_shadow)
                .unwrap()
                .trial_started_at,
            None
        );
    }

    #[test]
    fn 卸载重装后次数与到期日不重置() {
        let (shadow_read, shadow_write, path) = shadow_stubs("reinstall");
        let _ = std::fs::remove_file(&path);
        // 原机：首启起算 T0，成功装箱 5 次（影子同步 (5, T0)）
        let c1 = conn();
        let (_, now) = clock();
        init_impl(&c1, TEST_FP, &now, &shadow_read, &shadow_write).unwrap();
        for _ in 0..5u32 {
            record_trial_impl(&c1, TEST_FP, &shadow_read, &shadow_write).unwrap();
        }
        // 卸载重装：全新 DB、时间已过 5 天 → init 拉回影子 (5, T0)
        let (advance, later) = clock();
        advance.set(T0 + 5 * DAY);
        let c2 = conn();
        init_impl(&c2, TEST_FP, &later, &shadow_read, &shadow_write).unwrap();
        let st = status_impl(&c2, TEST_FP, &shadow_read).unwrap();
        assert_eq!(st.trial_used, 5); // 次数恢复
        assert_eq!(st.trial_started_at, Some(T0)); // 到期日不变
        // 距到期还剩 9 天、次数 5 次 → 仍在试用内
        assert!(matches!(
            check_trial_impl(&c2, TEST_FP, &later, &shadow_read, &shadow_write).unwrap(),
            TrialGate::Trial(5, _)
        ));
        // 再过 9 天 → 时间维度到期 403
        advance.set(T0 + TRIAL_DURATION_SECS);
        assert!(matches!(
            check_trial_impl(&c2, TEST_FP, &later, &shadow_read, &shadow_write),
            Err(LicenseError::Forbidden(_))
        ));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn 删除行后自动重建并防御起算() {
        let c = conn();
        let (_, now) = clock();
        init_impl(&c, TEST_FP, &now, no_shadow, no_write).unwrap();
        c.execute("DELETE FROM license", []).unwrap();
        // status 只读展示：重建后清零未开始（不落时间）
        let st = status_impl(&c, TEST_FP, no_shadow).unwrap();
        assert!(!st.activated);
        assert_eq!(st.trial_used, 0);
        assert_eq!(st.trial_started_at, None);
        // 装箱门禁防御性起算（无影子可拉时当场起算并同步影子）
        assert!(matches!(
            check_trial_impl(&c, TEST_FP, &now, no_shadow, no_write).unwrap(),
            TrialGate::Trial(0, _)
        ));
        assert_eq!(
            status_impl(&c, TEST_FP, no_shadow)
                .unwrap()
                .trial_started_at,
            Some(T0)
        );
    }
}
