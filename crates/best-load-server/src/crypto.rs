//! 本地试用完整性校验与 Crockford32 编解码原语。
//!
//! 激活码由外部授权签发端用 Ed25519 私钥签发，客户端只内置公钥验签
//! （见 [`crate::license_public_key`]），本模块不参与激活码计算。
//!
//! [`LOCAL_INTEGRITY_KEY`] 是随开源源码公开的常量，仅用于试用状态签名
//! （SQLite 与影子存储），防普通用户手改数据库/影子文件；公开源码下它可以被
//! 重新计算，不构成安全边界，真正的授权凭证是 Ed25519 签名激活码。
//! 各用途通过不同消息域前缀（TRIAL_DOMAIN / TRIAL_SHADOW_DOMAIN）区分。

use hmac::{Hmac, Mac};
use sha2::Sha256;
use subtle::ConstantTimeEq;

/// 本地完整性校验键（公开常量；仅用于试用状态签名，不是密钥）。
pub(crate) const LOCAL_INTEGRITY_KEY: &[u8] = b"best-load:local-integrity:v1";

/// Crockford32 字母表（排除 I/L/O/U 防混淆；U→V、O→0、I/L→1 的容错在归一化处理）。
pub(crate) const CROCKFORD_ALPHABET: &str = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

type HmacSha256 = Hmac<Sha256>;

/// HMAC-SHA256(LOCAL_INTEGRITY_KEY, domain || data)，输出 32 字节。
pub(crate) fn hmac_digest(domain: &[u8], data: &[u8]) -> [u8; 32] {
    let mut mac = HmacSha256::new_from_slice(LOCAL_INTEGRITY_KEY).expect("HMAC 接受任意长度密钥");
    mac.update(domain);
    mac.update(data);
    mac.finalize().into_bytes().into()
}

/// Crockford32 编码（大写、无填充）。
pub(crate) fn crockford(bytes: &[u8]) -> String {
    base32::encode(base32::Alphabet::Crockford, bytes)
}

/// Crockford32 解码（大写规范串，无分隔；非法字符 / 长度不对 / 末尾填充位非零返回 None）。
pub(crate) fn crockford_decode(text: &str) -> Option<Vec<u8>> {
    let alphabet = CROCKFORD_ALPHABET.as_bytes();
    let mut out = Vec::with_capacity(text.len() * 5 / 8);
    let mut acc: u32 = 0;
    let mut bits: u32 = 0;
    for byte in text.bytes() {
        let value = alphabet.iter().position(|&c| c == byte)? as u32;
        acc = (acc << 5) | value;
        bits += 5;
        while bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xff) as u8);
        }
        acc = if bits == 0 {
            0
        } else {
            acc & ((1u32 << bits) - 1)
        };
    }
    if acc != 0 {
        return None; // 规范编码的未用尾随位必须为 0
    }
    Some(out)
}

/// 「HMAC → Crockford32 → 取前 n 字节」的通用令牌构造（试用签名共用）。
/// 消息域前缀由调用方经 `domain` 传入，隔离各用途。
pub(crate) fn token(domain: &[u8], data: &[u8], n: usize) -> String {
    crockford(&hmac_digest(domain, data)[..n])
}

/// 常数时间比较（长度不同返回 false，不泄露内容）。
pub(crate) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.ct_eq(b).into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crockford编解码往返() {
        let data: Vec<u8> = (0..64u8).map(|i| i.wrapping_mul(37)).collect();
        let encoded = crockford(&data);
        assert_eq!(encoded.len(), 103);
        assert_eq!(crockford_decode(&encoded), Some(data));
    }

    #[test]
    fn crockford解码拒绝非法输入与非规范填充() {
        assert_eq!(crockford_decode("O"), None); // O 不在 Crockford 字母表
        assert_eq!(crockford_decode("ab"), None); // 小写不是规范串
        // "AB" 解码出 1 字节，剩余 2 位填充非零 → 拒绝
        assert_eq!(crockford_decode("AB"), None);
        // "A0" 剩余 2 位为 0 → 合法
        assert_eq!(crockford_decode("A0"), Some(vec![0b0101_0000]));
    }
}
