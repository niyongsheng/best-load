//! BestLoad 激活码验签公钥（Ed25519，SPKI DER base64）。
//!
//! 由 OrnBase tools/prepare-bestload-key.mjs 生成；公钥可公开提交，随安装包分发。
//! 私钥只保存在签发端（Worker Secret BESTLOAD_LICENSE_PRIVATE_KEY），切勿提交到本仓库。
//! Key ID: 07b87950d7f471bf

/// Ed25519 验签公钥（SPKI DER, base64）。
pub(crate) const LICENSE_PUBLIC_KEY: &str =
    "MCowBQYDK2VwAyEAfrH9hnS+WRwZeu2cV4Zz9ZxpxoxuL6UKmMYdrn7qYU4=";
