//! 软件激活：机器指纹 + 激活码 + 试用计数。
//!
//! 离线授权方案（本地 server 与 Tauri 同机运行，指纹在本模块计算，前端零 IPC 新增）：
//! - 机器指纹 = Crockford32(SHA-256(machine_uid)) 截 25 字符。machine-uid 跨平台取
//!   Windows 注册表 MachineGuid / macOS IOPlatformUUID / Linux /etc/machine-id，
//!   获取失败时降级为 `主机名|用户名`。
//! - 激活码 = Crockford32(HMAC-SHA256(PRODUCT_SECRET, LIC_DOMAIN || 指纹)) 截 25 字符，
//!   验证 = 重算 + 常数时间比较。无随机盐 → 供应商离线可重算；`PRODUCT_SECRET` 内嵌
//!   二进制是离线授权的已知局限（威慑而非 DRM，防君子不防小人）。
//! - 试用：未激活时**成功执行装箱 1 次 +1**（计算完成后再原子计数，失败/中断不计数）。
//!   计数 = 条件自增（`trial_used < 上限`，在 with_conn 的 Mutex 闭包内原子，并发不超限）；
//!   `trial_sig` 用独立消息域签名防手改 SQLite 数字；同时写入系统级影子存储
//!   （[`trial_shadow`]），卸载重装后按机器指纹恢复累计——试用按机器终身累计。
//!   软门禁的极限是删除影子文件本身仍可重置（防普通卸载重装，不防专业逆向）。
//! - 域分离：激活码与签名用不同前缀（LIC_DOMAIN / TRIAL_DOMAIN），杜绝跨用途重放；
//!   前缀含 v1 方案版本号，未来更换方案时旧码自动失效（"永久有效"仅承诺不编码到期时间）。

use std::sync::OnceLock;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use typeshare::typeshare;

use crate::crypto::{CROCKFORD_ALPHABET, constant_time_eq};
use crate::trial_shadow;

/// 试用上限（成功执行装箱 1 次 +1，按机器终身累计，重装不重置）。
pub const TRIAL_LIMIT: u32 = 5;

/// 指纹/激活码规范串长度（无分隔；Crockford32 每字符 5 bit）。
pub const FINGERPRINT_CHARS: usize = 25;

/// 激活码 HMAC 消息域（防与 trial_sig / 影子签名跨用途重放；v1 = 方案版本号）。
const LIC_DOMAIN: &[u8] = b"best-load:lic:v1:";
/// 试用计数签名消息域。
const TRIAL_DOMAIN: &[u8] = b"best-load:trial:v1:";

/// 本机指纹缓存（[`init`] 时计算一次，会话内稳定）。
static FINGERPRINT: OnceLock<String> = OnceLock::new();

/// 激活状态（由 server 动态计算，前端只读展示）。
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LicenseStatus {
    /// 当前是否已激活（server 每次按机器指纹重算，不读持久化布尔）
    pub activated: bool,
    /// 机器指纹规范串（无分隔 25 字符；展示层自行加横线分组）
    pub machine_fingerprint: String,
    /// 已用试用次数（成功执行装箱 1 次 +1）
    pub trial_used: u32,
    /// 试用上限
    pub trial_limit: u32,
}

/// 激活请求。
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivationRequest {
    /// 用户输入的激活码（允许带横线/小写，server 归一化后校验）
    pub activation_code: String,
}

/// 激活/试用门禁结果（计算前快照检查，无副作用）。
pub enum TrialGate {
    /// 已激活，直接放行。
    Activated,
    /// 未激活，当前已用次数（未达到上限）。
    Trial(u32),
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

/// 服务启动时调用：计算并缓存本机指纹 → 落库单例行（首建 / 指纹漂移重置）。
pub fn init(conn: &Connection) -> rusqlite::Result<()> {
    let fp = compute_and_cache();
    reconcile_with(conn, &fp)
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

/// POST /license/activate 核心：归一化 → 重算 → 常数时间比较 → 落库 → 返回最新状态。
pub fn activate(conn: &Connection, raw_code: &str) -> Result<LicenseStatus, LicenseError> {
    let fp = current_fingerprint();
    activate_impl(conn, &fp, raw_code, trial_shadow::read_trial)
}

/// 装箱门禁（计算前快照检查，无副作用）：已激活放行；未激活且未耗尽放行；耗尽 → 拒绝。
/// 真正的计数在计算成功后由 [`record_trial`] 原子执行。
pub fn check_trial(conn: &Connection) -> Result<TrialGate, LicenseError> {
    let fp = current_fingerprint();
    check_trial_impl(conn, &fp, trial_shadow::read_trial)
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

/// 供应商工具：由机器指纹生成激活码（归一化失败返回错误信息）。
pub fn generate_code(raw_fp: &str) -> Result<String, String> {
    let fp = normalize_fingerprint(raw_fp)?;
    Ok(code_for(&fp))
}

// ---------- 内部实现（全部显式传指纹，便于单测注入；公开入口取缓存指纹） ----------

/// 首建/对齐单例行：行缺失时建行（指纹=当前、试用 0 带签）；指纹漂移
/// （重装系统/换硬件/整库拷贝）→ 清激活 + 重置试用，按新机处理。
fn reconcile_with(conn: &Connection, fp: &str) -> rusqlite::Result<()> {
    ensure_row(conn, fp)?;
    conn.execute(
        "UPDATE license
         SET machine_fingerprint = ?1, activation_code = NULL, activated_at = NULL,
             trial_used = 0, trial_sig = ?2
         WHERE id = 1 AND machine_fingerprint != ?1",
        params![fp, sign_trial(0)],
    )?;
    Ok(())
}

/// 行缺失时补建（运行中被删库的兜底，不做漂移重置）。
fn ensure_row(conn: &Connection, fp: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO license (id, machine_fingerprint, activation_code, activated_at, trial_used, trial_sig)
         VALUES (1, ?1, NULL, NULL, 0, ?2)",
        params![fp, sign_trial(0)],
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
        sign_trial(row.trial_used).as_bytes(),
    ) {
        return Ok(row);
    }
    conn.execute(
        "UPDATE license SET trial_used = 0, trial_sig = ?1 WHERE id = 1",
        params![sign_trial(0)],
    )?;
    Ok(read_row(conn)?.expect("重置后必有单例行"))
}

/// 终身累计：试用计数 = max(DB, 影子)。影子更大 → 判定发生过卸载重装（DB 被清），
/// 以影子为准并回写 DB 保持两侧一致；DB 被手改清零时同样被影子兜住。
fn merge_shadow(
    conn: &Connection,
    fp: &str,
    db_used: u32,
    read_shadow: impl Fn(&str) -> Option<u32>,
) -> rusqlite::Result<u32> {
    let Some(shadow) = read_shadow(fp) else {
        return Ok(db_used);
    };
    if shadow > db_used {
        conn.execute(
            "UPDATE license SET trial_used = ?1, trial_sig = ?2 WHERE id = 1",
            params![shadow, sign_trial(shadow)],
        )?;
        Ok(shadow)
    } else {
        Ok(db_used)
    }
}

/// 激活判定（纯函数，行内数据）：不读任何持久化布尔，每次用「当前指纹」重算激活码
/// 与存储码常数时间比较。指纹漂移 / DB 拷贝 / 手改激活码 → 全部自动失活。
fn is_activated(row: &LicRow, fp: &str) -> bool {
    row.activation_code
        .as_deref()
        .is_some_and(|code| constant_time_eq(code.as_bytes(), code_for(fp).as_bytes()))
}

/// 影子读写以 `impl Fn` 注入：生产传 `trial_shadow` 的读写函数，单测传临时文件桩。
fn status_impl(
    conn: &Connection,
    fp: &str,
    read_shadow: impl Fn(&str) -> Option<u32>,
) -> rusqlite::Result<LicenseStatus> {
    let row = verify_and_reset_row(conn, fp)?;
    let trial_used = merge_shadow(conn, fp, row.trial_used, read_shadow)?;
    Ok(LicenseStatus {
        activated: is_activated(&row, fp),
        machine_fingerprint: fp.to_string(),
        trial_used,
        trial_limit: TRIAL_LIMIT,
    })
}

fn activate_impl(
    conn: &Connection,
    fp: &str,
    raw_code: &str,
    read_shadow: impl Fn(&str) -> Option<u32>,
) -> Result<LicenseStatus, LicenseError> {
    ensure_row(conn, fp).map_err(LicenseError::Db)?;
    let code = normalize_code(raw_code).map_err(LicenseError::BadRequest)?;
    if !constant_time_eq(code.as_bytes(), code_for(fp).as_bytes()) {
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
    read_shadow: impl Fn(&str) -> Option<u32>,
) -> Result<TrialGate, LicenseError> {
    let row = verify_and_reset_row(conn, fp).map_err(LicenseError::Db)?;
    if is_activated(&row, fp) {
        return Ok(TrialGate::Activated);
    }
    let used = merge_shadow(conn, fp, row.trial_used, read_shadow).map_err(LicenseError::Db)?;
    if used >= TRIAL_LIMIT {
        return Err(LicenseError::Forbidden(
            "试用次数已用完，请前往「设置 → 激活」解锁".into(),
        ));
    }
    Ok(TrialGate::Trial(used))
}

fn record_trial_impl(
    conn: &Connection,
    fp: &str,
    read_shadow: impl Fn(&str) -> Option<u32>,
    write_shadow: impl Fn(&str, u32),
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
            "试用次数已用完，请前往「设置 → 激活」解锁".into(),
        ));
    }
    // 条件自增使签名失效：读新值 → 与影子对齐 → 重签 + 影子同步
    let row = read_row(conn)
        .map_err(LicenseError::Db)?
        .expect("自增后必有单例行");
    let used = merge_shadow(conn, fp, row.trial_used, read_shadow).map_err(LicenseError::Db)?;
    conn.execute(
        "UPDATE license SET trial_sig = ?1 WHERE id = 1",
        params![sign_trial(used)],
    )
    .map_err(LicenseError::Db)?;
    // 影子同步：卸载重装后据此恢复累计（失败静默，DB 仍是会话内底账）
    write_shadow(fp, used);
    Ok(used)
}

struct LicRow {
    activation_code: Option<String>,
    trial_used: u32,
    trial_sig: String,
}

fn read_row(conn: &Connection) -> rusqlite::Result<Option<LicRow>> {
    conn.query_row(
        "SELECT activation_code, trial_used, trial_sig FROM license WHERE id = 1",
        [],
        |row| {
            Ok(LicRow {
                activation_code: row.get(0)?,
                trial_used: row.get::<_, i64>(1)? as u32,
                trial_sig: row.get(2)?,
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

/// 激活码：HMAC(secret, LIC_DOMAIN || 指纹) 前 20 字节 → Crockford32 → 截 25 字符。
fn code_for(fp: &str) -> String {
    let token = crate::crypto::token(LIC_DOMAIN, fp.as_bytes(), 20);
    token[..FINGERPRINT_CHARS].to_string()
}

/// 试用计数签名：HMAC(secret, TRIAL_DOMAIN || 次数) 前 10 字节 → 16 字符（80 bit 恰好）。
fn sign_trial(used: u32) -> String {
    crate::crypto::token(TRIAL_DOMAIN, used.to_string().as_bytes(), 10)
}

// ---------- 归一化 ----------

fn normalize_fingerprint(raw: &str) -> Result<String, String> {
    normalize_token(raw)
}

fn normalize_code(raw: &str) -> Result<String, String> {
    normalize_token(raw)
}

/// 统一归一化：大写 → 去 `-`/空格 → Crockford 容错映射（O→0、I/L→1、U→V）→
/// 字符集 + 长度校验。指纹与激活码共用（客户手抄/OCR 错字、带横线分组都能容错）。
fn normalize_token(raw: &str) -> Result<String, String> {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch.to_ascii_uppercase() {
            'O' => out.push('0'),
            'I' | 'L' => out.push('1'),
            'U' => out.push('V'),
            c @ '0'..='9' | c @ 'A'..='Z' => out.push(c),
            '-' | ' ' | '\t' => {}
            _ => return Err(format!("包含非法字符 {ch:?}")),
        }
    }
    if out.len() != FINGERPRINT_CHARS {
        return Err(format!("长度应为 {FINGERPRINT_CHARS} 字符"));
    }
    for ch in out.chars() {
        if !CROCKFORD_ALPHABET.contains(ch) {
            return Err(format!("包含非法字符 {ch:?}"));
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
    use std::path::PathBuf;

    /// 固定测试指纹（25 个合法 Crockford 字符），避免触碰 machine_uid。
    const TEST_FP: &str = "0123456789ABCDEFGHJKMNPQR";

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

    /// 影子桩：无影子（大多数单测不触碰真实系统位置）。
    fn no_shadow(_fp: &str) -> Option<u32> {
        None
    }

    fn no_write(_fp: &str, _used: u32) {}

    /// 文件影子桩：读写临时文件（重装/篡改模拟用；每个测试独立路径避免并行干扰）。
    /// 闭包各自持有路径克隆，返回原路径供清理。
    fn shadow_stubs(name: &str) -> (impl Fn(&str) -> Option<u32>, impl Fn(&str, u32), PathBuf) {
        let path =
            std::env::temp_dir().join(format!("bl-lic-shadow-{name}-{}", std::process::id()));
        let read_path = path.clone();
        let write_path = path.clone();
        (
            move |fp: &str| crate::trial_shadow::read_from_file(fp, &read_path),
            move |fp: &str, used: u32| {
                let _ = crate::trial_shadow::write_to_file(fp, used, &write_path);
            },
            path,
        )
    }

    /// 未激活状态下依次 check + record（模拟一次成功装箱）。
    fn run_once(conn: &Connection, fp: &str) -> u32 {
        assert!(matches!(
            check_trial_impl(conn, fp, no_shadow),
            Ok(TrialGate::Trial(_))
        ));
        record_trial_impl(conn, fp, no_shadow, no_write).unwrap()
    }

    #[test]
    fn 指纹与激活码定长且确定性() {
        let fp = fingerprint_of("some-machine");
        assert_eq!(fp.len(), FINGERPRINT_CHARS);
        assert_eq!(fp, fingerprint_of("some-machine"));
        let code = generate_code(&fp).unwrap();
        assert_eq!(code.len(), FINGERPRINT_CHARS);
        assert_eq!(code, generate_code(&fp).unwrap());
        assert_ne!(fingerprint_of("machine-a"), fingerprint_of("machine-b"));
    }

    #[test]
    fn 归一化容错错字与分隔() {
        assert_eq!(
            normalize_fingerprint("OOOOOOOOOOOOOOOOOOOOOOOOO").unwrap(),
            "0".repeat(25)
        );
        assert_eq!(
            normalize_fingerprint("IIIIIIIIIIIIIIIIIIIIIIIII").unwrap(),
            "1".repeat(25)
        );
        assert_eq!(
            normalize_fingerprint("UUUUUUUUUUUUUUUUUUUUUUUUU").unwrap(),
            "V".repeat(25)
        );
        // 带横线小写输入与规范串生成同码
        let fp = fingerprint_of("machine-x");
        assert_eq!(
            generate_code(&dashed_lower(&fp)).unwrap(),
            generate_code(&fp).unwrap()
        );
        // 非法字符（W 是 Crockford 合法字符，@ 不是）/ 长度不足拒绝
        assert!(normalize_fingerprint(&"@".repeat(25)).is_err());
        assert!(normalize_fingerprint("12345").is_err());
    }

    #[test]
    fn 首建行试用为零且激活为否() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        let st = status_impl(&c, TEST_FP, no_shadow).unwrap();
        assert!(!st.activated);
        assert_eq!(st.trial_used, 0);
        assert_eq!(st.trial_limit, TRIAL_LIMIT);
        assert_eq!(st.machine_fingerprint, TEST_FP);
    }

    #[test]
    fn 指纹未变时reconcile保留激活() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        activate_impl(&c, TEST_FP, &generate_code(TEST_FP).unwrap(), no_shadow).unwrap();
        reconcile_with(&c, TEST_FP).unwrap(); // 模拟重启
        assert!(status_impl(&c, TEST_FP, no_shadow).unwrap().activated);
    }

    #[test]
    fn 指纹漂移清空激活与试用() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        activate_impl(&c, TEST_FP, &generate_code(TEST_FP).unwrap(), no_shadow).unwrap();
        let other = fingerprint_of("other-machine");
        assert_ne!(other, TEST_FP);
        reconcile_with(&c, &other).unwrap(); // 模拟换机
        let st = status_impl(&c, &other, no_shadow).unwrap();
        assert!(!st.activated);
        assert_eq!(st.trial_used, 0);
    }

    #[test]
    fn 五次成功装箱后第六次拒绝() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        for i in 1..=5u32 {
            assert_eq!(run_once(&c, TEST_FP), i);
        }
        assert!(matches!(
            check_trial_impl(&c, TEST_FP, no_shadow),
            Err(LicenseError::Forbidden(_))
        ));
    }

    #[test]
    fn 并发计数不超上限() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        for i in 1..=5u32 {
            assert_eq!(
                record_trial_impl(&c, TEST_FP, no_shadow, no_write).unwrap(),
                i
            );
        }
        // 第 6 次原子自增失败（条件不满足），不会出现 6
        assert!(matches!(
            record_trial_impl(&c, TEST_FP, no_shadow, no_write),
            Err(LicenseError::Forbidden(_))
        ));
        assert_eq!(status_impl(&c, TEST_FP, no_shadow).unwrap().trial_used, 5);
    }

    #[test]
    fn 激活成功错误码与手改失活() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        let code = generate_code(TEST_FP).unwrap();
        // 带横线小写的码也能激活（归一化生效）
        let st = activate_impl(&c, TEST_FP, &dashed_lower(&code), no_shadow).unwrap();
        assert!(st.activated);
        // 错误码 / 长度不足
        assert!(matches!(
            activate_impl(&c, TEST_FP, "0123456789ABCDEFGHJKMNPQ0", no_shadow),
            Err(LicenseError::BadRequest(_))
        ));
        assert!(matches!(
            activate_impl(&c, TEST_FP, "12345", no_shadow),
            Err(LicenseError::BadRequest(_))
        ));
        // 手改 DB 激活码 → 重算不匹配 → 失活
        c.execute(
            "UPDATE license SET activation_code = ?1 WHERE id = 1",
            params![TEST_FP],
        )
        .unwrap();
        assert!(!status_impl(&c, TEST_FP, no_shadow).unwrap().activated);
    }

    #[test]
    fn 篡改试用计数被签名校验重置() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        run_once(&c, TEST_FP);
        c.execute("UPDATE license SET trial_used = 9 WHERE id = 1", [])
            .unwrap();
        assert_eq!(status_impl(&c, TEST_FP, no_shadow).unwrap().trial_used, 0);
    }

    #[test]
    fn 已激活后直接放行() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        activate_impl(&c, TEST_FP, &generate_code(TEST_FP).unwrap(), no_shadow).unwrap();
        assert!(matches!(
            check_trial_impl(&c, TEST_FP, no_shadow).unwrap(),
            TrialGate::Activated
        ));
        // 激活用户不计数：record 不被调用，trial_used 保持 0
        assert_eq!(status_impl(&c, TEST_FP, no_shadow).unwrap().trial_used, 0);
    }

    #[test]
    fn 删除行后自动重建() {
        let c = conn();
        reconcile_with(&c, TEST_FP).unwrap();
        c.execute("DELETE FROM license", []).unwrap();
        let st = status_impl(&c, TEST_FP, no_shadow).unwrap();
        assert!(!st.activated);
        assert_eq!(st.trial_used, 0);
    }

    #[test]
    fn 卸载重装后试用不重置() {
        let (shadow_read, shadow_write, path) = shadow_stubs("reinstall");
        let _ = std::fs::remove_file(&path);
        // 原机：5 次成功装箱（DB 与影子同步写入）
        let c1 = conn();
        reconcile_with(&c1, TEST_FP).unwrap();
        for _ in 0..5u32 {
            assert!(matches!(
                check_trial_impl(&c1, TEST_FP, &shadow_read).unwrap(),
                TrialGate::Trial(_)
            ));
            record_trial_impl(&c1, TEST_FP, &shadow_read, &shadow_write).unwrap();
        }
        // 卸载重装：全新 DB（试用 0），影子仍在 → 累计恢复为 5，第 6 次仍拒绝
        let c2 = conn();
        let st = status_impl(&c2, TEST_FP, &shadow_read).unwrap();
        assert_eq!(st.trial_used, 5);
        assert!(matches!(
            check_trial_impl(&c2, TEST_FP, &shadow_read),
            Err(LicenseError::Forbidden(_))
        ));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn 手改数据库清零被影子兜住() {
        let (shadow_read, shadow_write, path) = shadow_stubs("tamper");
        let _ = std::fs::remove_file(&path);
        let c1 = conn();
        reconcile_with(&c1, TEST_FP).unwrap();
        for _ in 0..3u32 {
            check_trial_impl(&c1, TEST_FP, &shadow_read).unwrap();
            record_trial_impl(&c1, TEST_FP, &shadow_read, &shadow_write).unwrap();
        }
        // 手改 DB：trial_used=0 且破坏签名（verify 重置为 0），影子仍记 3 → max 兜住
        let c2 = conn();
        c2.execute(
            "UPDATE license SET trial_used = 0, trial_sig = '' WHERE id = 1",
            [],
        )
        .unwrap();
        assert_eq!(
            status_impl(&c2, TEST_FP, &shadow_read).unwrap().trial_used,
            3
        );
        let _ = std::fs::remove_file(&path);
    }
}
