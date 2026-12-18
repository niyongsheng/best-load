//! 试用（次数 + 开始时间）的影子存储：防「卸载重装重置试用」。
//!
//! 应用数据目录（含 SQLite）被删除即试用归零，因此把「已用次数」与「开始时间」
//! 再写一份到卸载器通常不会清理的系统位置，重装后按机器指纹恢复：
//! - 次数：取 max（重装不能清空已用次数）
//! - 时间：取 min（重装不能推迟到期日）
//!
//! 位置：
//! - macOS：`~/Library/Preferences/com.bestload.desktop.trial`（应用拖入废纸篓后残留）
//! - Linux：`$XDG_CONFIG_HOME` 或 `~/.config/best-load/trial.json`（卸载安装目录不删 dotfiles）
//! - Windows：注册表 `HKCU\Software\best-load\trial`（NSIS 卸载默认不清理）
//!
//! 记录 = `{ fingerprint, trial_used, trial_started_at, sig }`，
//! `sig = Crockford32(HMAC(TRIAL_SHADOW_DOMAIN || fp|used|started_at))`，
//! 签名无效或指纹不符 → 视为无记录（降级为纯 DB 计数）。
//!
//! 诚实声明：这是软门禁的加固层——定位影子文件并删除仍可重置（防普通用户的
//! 反复卸载重装，不防专业逆向）。所有读写失败一律静默，不影响应用启动。

use std::path::Path;
#[cfg(not(target_os = "windows"))]
use std::path::PathBuf;

use crate::crypto::{constant_time_eq, token};

/// 影子记录签名消息域（与激活码/DB 签名域分离，防跨用途重放）。
const TRIAL_SHADOW_DOMAIN: &[u8] = b"best-load:trial-shadow:v2:";

/// 签名长度（HMAC 前 10 字节 → Crockford 恰好 16 字符）。
const SIG_BYTES: usize = 10;

/// 记录有效性：指纹匹配且签名一致（签名不匹配 = 被手改，视为无记录）。
fn valid_record(fp: &str, stored_fp: &str, used: u32, started_at: i64, sig: &str) -> bool {
    stored_fp == fp && constant_time_eq(sig.as_bytes(), sign(fp, used, started_at).as_bytes())
}

/// 读取本机影子记录 `(已用次数, 开始时间)`（记录缺失 / 签名无效 / 指纹不符 → None）。
pub(crate) fn read_trial(fp: &str) -> Option<(u32, i64)> {
    #[cfg(target_os = "windows")]
    {
        read_registry(fp)
    }
    #[cfg(not(target_os = "windows"))]
    {
        read_from_file(fp, &shadow_path()?)
    }
}

/// 写入本机影子记录（失败静默）。
pub(crate) fn write_trial(fp: &str, used: u32, started_at: i64) {
    #[cfg(target_os = "windows")]
    {
        let _ = write_registry(fp, used, started_at);
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(path) = shadow_path() {
            let _ = write_to_file(fp, used, started_at, &path);
        }
    }
}

// ---------- 文件实现（macOS / Linux 共用；路径显式传入便于单测） ----------

/// 影子文件默认路径（平台分派）。
#[cfg(not(target_os = "windows"))]
fn shadow_path() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        let home = std::env::var("HOME").ok()?;
        Some(PathBuf::from(home).join("Library/Preferences/com.bestload.desktop.trial"))
    } else {
        let base = std::env::var("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|_| std::env::var("HOME").map(|h| PathBuf::from(h).join(".config")))
            .ok()?;
        Some(base.join("best-load").join("trial.json"))
    }
}

/// 从指定文件读取（校验签名与指纹）。
pub(crate) fn read_from_file(fp: &str, path: &Path) -> Option<(u32, i64)> {
    let text = std::fs::read_to_string(path).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let stored_fp = v.get("fingerprint")?.as_str()?;
    let used = v.get("trial_used")?.as_u64()? as u32;
    let started_at = v.get("trial_started_at")?.as_i64()?;
    let sig = v.get("sig")?.as_str()?;
    valid_record(fp, stored_fp, used, started_at, sig).then_some((used, started_at))
}

/// 写入指定文件（带签名；父目录自动创建）。
pub(crate) fn write_to_file(
    fp: &str,
    used: u32,
    started_at: i64,
    path: &Path,
) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let record = serde_json::json!({
        "fingerprint": fp,
        "trial_used": used,
        "trial_started_at": started_at,
        "sig": sign(fp, used, started_at),
    });
    std::fs::write(path, serde_json::to_string_pretty(&record)?)
}

/// 影子记录签名。
fn sign(fp: &str, used: u32, started_at: i64) -> String {
    token(
        TRIAL_SHADOW_DOMAIN,
        format!("{fp}|{used}|{started_at}").as_bytes(),
        SIG_BYTES,
    )
}

// ---------- Windows 注册表实现 ----------

/// 读 HKCU\Software\best-load\trial（校验签名与指纹）。
#[cfg(target_os = "windows")]
fn read_registry(fp: &str) -> Option<(u32, i64)> {
    use winreg::RegKey;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu
        .open_subkey_with_flags("Software\\best-load\\trial", KEY_READ)
        .ok()?;
    let stored_fp: String = key.get_value("fingerprint").ok()?;
    let used: u32 = key.get_value("trial_used").ok()?;
    // winreg 仅对 u32/u64 实现 FromRegValue，写入时为 REG_QWORD（u64），读回再转 i64。
    let started_at: u64 = key.get_value("trial_started_at").ok()?;
    let started_at = started_at as i64;
    let sig: String = key.get_value("sig").ok()?;
    valid_record(fp, &stored_fp, used, started_at, &sig).then_some((used, started_at))
}

/// 写 HKCU\Software\best-load\trial（带签名）。winreg 0.55 无自有 Result 别名，返回 io::Result。
#[cfg(target_os = "windows")]
fn write_registry(fp: &str, used: u32, started_at: i64) -> std::io::Result<()> {
    use winreg::RegKey;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_WRITE};

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _disp) = hkcu.create_subkey_with_flags("Software\\best-load\\trial", KEY_WRITE)?;
    key.set_value("fingerprint", &fp)?;
    key.set_value("trial_used", &used)?;
    key.set_value("trial_started_at", &(started_at as u64))?;
    key.set_value("sig", &sign(fp, used, started_at))?;
    Ok(())
}

// ---------- 单元测试（文件实现路径可注入，注册表分支仅在 Windows 编译） ----------

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// 固定测试指纹（25 个合法 Crockford 字符）。
    const TEST_FP: &str = "0123456789ABCDEFGHJKMNPQR";

    fn tmp_file(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("bl-shadow-test-{name}-{}", std::process::id()))
    }

    #[test]
    fn 读写往返与缺失时返回空() {
        let path = tmp_file("roundtrip");
        let _ = std::fs::remove_file(&path);
        assert_eq!(read_from_file(TEST_FP, &path), None); // 不存在
        write_to_file(TEST_FP, 3, 1_700_000_000, &path).unwrap();
        assert_eq!(read_from_file(TEST_FP, &path), Some((3, 1_700_000_000)));
        // 覆盖写入
        write_to_file(TEST_FP, 5, 1_700_086_400, &path).unwrap();
        assert_eq!(read_from_file(TEST_FP, &path), Some((5, 1_700_086_400)));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn 篡改次数或时间或签名或指纹均被拒() {
        let path = tmp_file("tamper");
        let _ = std::fs::remove_file(&path);
        write_to_file(TEST_FP, 3, 1_700_000_000, &path).unwrap();
        // 手改 trial_used 不重签 → 签名校验失败
        let text = std::fs::read_to_string(&path).unwrap();
        let mut v: serde_json::Value = serde_json::from_str(&text).unwrap();
        v["trial_used"] = serde_json::json!(9);
        std::fs::write(&path, serde_json::to_string(&v).unwrap()).unwrap();
        assert_eq!(read_from_file(TEST_FP, &path), None);
        // 手改 trial_started_at 不重签 → 拒绝
        write_to_file(TEST_FP, 3, 1_700_000_000, &path).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        let mut v: serde_json::Value = serde_json::from_str(&text).unwrap();
        v["trial_started_at"] = serde_json::json!(1);
        std::fs::write(&path, serde_json::to_string(&v).unwrap()).unwrap();
        assert_eq!(read_from_file(TEST_FP, &path), None);
        // 指纹不符（整库/记录拷到另一台机器）
        write_to_file(TEST_FP, 3, 1_700_000_000, &path).unwrap();
        assert_eq!(read_from_file("0000000000000000000000000", &path), None);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn 缺字段旧格式被拒() {
        // 旧记录只有 trial_used 无 trial_started_at（或反之）→ 视为无记录
        let path = tmp_file("legacy");
        let _ = std::fs::remove_file(&path);
        let record = serde_json::json!({
            "fingerprint": TEST_FP,
            "trial_used": 3,
            "sig": "legacy",
        });
        std::fs::write(&path, serde_json::to_string(&record).unwrap()).unwrap();
        assert_eq!(read_from_file(TEST_FP, &path), None, "缺字段视为无记录");
        let _ = std::fs::remove_file(&path);
    }
}
