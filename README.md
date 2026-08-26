<img src="./logo.png" alt="logo" width="200" />

# BestLoad 优载

![Rust](https://img.shields.io/badge/Rust%20%2B%20TypeScript-blue)
![Tauri](https://img.shields.io/badge/Tauri%202-blueviolet)
![Algorithm](https://img.shields.io/badge/smartpacker-green)
![Storage](https://img.shields.io/badge/SQLite-orange)

多箱体、多货物 3D 装箱规划桌面应用，基于 [smartpacker](https://github.com/niyongsheng/SmartPacker) 算法。

<img alt="BestLoad" src="https://github.com/user-attachments/assets/3e9608cc-7f05-4182-9c09-ae78a07d0b04" />

## 功能

- **箱型 / 货物管理** —— 增删改查 + SQLite 本地持久化
- **一键装箱** —— 勾选箱型与货物，选择策略规划计算
- **3D 预览** —— react-three-fiber 交互式渲染

## 起步

```bash
pnpm install                # 前端依赖（含 @tauri-apps/cli）
cargo test --workspace      # 算法与 crate 测试
pnpm types:gen              # 重新生成 TS 绑定（需 typeshare-cli）
pnpm tauri dev              # 启动桌面应用（首次编译 5~15 分钟）
```

应用启动时由壳拉起本地 HTTP 服务（`127.0.0.1:3787`）。浏览器单独调试：

```bash
BEST_LOAD_DB=./dev.db cargo run -p best-load-server && pnpm --dir react-ui dev
```

```bash
sqlite3 "$HOME/Library/Application Support/com.bestload.desktop/best-load.db" \
  < docs/seed-test-data.sql
```

## 约定

- **坐标系**：原点在容器左下角，x 右 / y 上 / z 前（与 py3dbp 一致，three.js 无需转置）
- **类型同步**：Rust 结构体打 `#[typeshare]` 生成 `react-ui/src/types/bindings.ts`，两端字段保持 snake_case

## License

[GPLv3](./LICENSE)
