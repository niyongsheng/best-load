//! 激活/试用共用的密码学原语（离线授权）：HMAC-SHA256、Crockford32、常数时间比较。
//!
//! `PRODUCT_SECRET` 内嵌二进制是离线授权的已知局限（威慑而非 DRM）；
//! 各用途通过不同消息域前缀（LIC_DOMAIN / TRIAL_DOMAIN / TRIAL_SHADOW_DOMAIN）区分，
//! 杜绝跨用途重放。

use hmac::{Hmac, Mac};
use sha2::Sha256;
use subtle::ConstantTimeEq;

/// 产品密钥（64 hex 随机串。发布前替换为私有值并保持生成/验证两侧一致）。
pub(crate) const PRODUCT_SECRET: &[u8] =
    b"0000000000000000000000000000000000000000000000000000000000000000";

/// Crockford32 字母表（排除 I/L/O/U 防混淆；U→V、O→0、I/L→1 的容错在归一化处理）。
pub(crate) const CROCKFORD_ALPHABET: &str = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

type HmacSha256 = Hmac<Sha256>;

/// HMAC-SHA256(PRODUCT_SECRET, domain || data)，输出 32 字节。
pub(crate) fn hmac_digest(domain: &[u8], data: &[u8]) -> [u8; 32] {
    let mut mac = HmacSha256::new_from_slice(PRODUCT_SECRET).expect("HMAC 接受任意长度密钥");
    mac.update(domain);
    mac.update(data);
    mac.finalize().into_bytes().into()
}

/// Crockford32 编码（大写、无填充）。
pub(crate) fn crockford(bytes: &[u8]) -> String {
    base32::encode(base32::Alphabet::Crockford, bytes)
}

/// 「HMAC → Crockford32 → 取前 n 字节」的通用令牌构造（激活码/签名共用）。
/// 消息域前缀由调用方经 `domain` 传入，隔离各用途。
pub(crate) fn token(domain: &[u8], data: &[u8], n: usize) -> String {
    crockford(&hmac_digest(domain, data)[..n])
}

/// 常数时间比较（长度不同返回 false，不泄露内容）。
pub(crate) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.ct_eq(b).into()
}
