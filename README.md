<img src="./logo.png" alt="logo" width="200" />

# BestLoad 优载

![Rust](https://img.shields.io/badge/Rust%20%2B%20TypeScript-blue)
![Tauri](https://img.shields.io/badge/Tauri%202-blueviolet)
![Algorithm](https://img.shields.io/badge/smartpacker-green)
![Storage](https://img.shields.io/badge/SQLite-orange)

> 多箱体、多货物 3D 装箱规划桌面应用，基于 [smartpacker](https://github.com/niyongsheng/SmartPacker) 算法。  
> Desktop app for 3D packing planning of multiple containers and cargo items.

<img alt="BestLoad" src="https://github.com/user-attachments/assets/3e9608cc-7f05-4182-9c09-ae78a07d0b04" />

## Features

- **Container & Cargo Management** — SQLite‑backed local persistence
- **One‑click Packing** — Select containers & cargo, pick strategy for packing calculation
- **3D Preview** — Interactive rendering via react‑three‑fiber

## Activation

```bash
cargo run -p best-load-server -- gen-key <机器指纹>
```

```
指纹   = Crockford32( SHA-256(machine_uid) )[前 25 字符]
激活码 = Crockford32( HMAC-SHA256(产品密钥, "best-load:lic:v1:" ∥ 指纹) )[前 25 字符]
```

## Quick Start

```bash
pnpm install                # 前端依赖
cargo test --workspace      # 算法与 crate 测试
pnpm types:gen              # 重新生成 TS 绑定
pnpm tauri dev              # 启动桌面应用

# Browser debug
BEST_LOAD_DB=./dev.db cargo run -p best-load-server && pnpm --dir react-ui dev
```

## License

[GPLv3](./LICENSE)
