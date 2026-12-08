# OSS Client

面向对象存储的原生跨平台桌面客户端，基于 **Native Shell ([longbridge/nsh](https://nsh.dev) v0.8.1)** Mixed 模式（TSX 原生界面 + Rust 原生桥接）与纯 Rust 双协议内核 (`crates/oss-sdk`) 构建。

## 核心架构

- **原生界面层 (`App.tsx`, `src/`)**: NSH TSX 渲染原生桌面控件，内置 `Daylight Paper` / `Obsidian Studio` 语义主题系统（[`DESIGN.md`](DESIGN.md)）、中英文动态切换 (`zh-CN` / `en-US`)、`⌘K` 全局命令面板、虚拟化表格与网格视图、可折叠右侧 Inspector 与底部实时传输队列。
- **Native Shell 桥接层 (`ext/oss-native`)**: `nshm` crate 封装多账号配置存储（支持导入旧版 Electrobun `provider_keys.json` / `__app__setup__.json`）、后台持久化传输队列 (`TransferQueue`)、macOS/系统废纸篓同步删除 (`move_to_trash`) 与原生文件选择器。
- **纯 Rust 存储内核 (`crates/oss-sdk`)**: 不引入庞大第三方云 SDK，基于 `reqwest` + `hmac` + `sha2` + `quick-xml` 实现统一 `StorageDriver` Trait：
  - **`S3V4Driver` (AWS SigV4 + XML)**: 原生覆盖 Cloudflare R2、火山引擎 TOS、AWS S3、腾讯云 COS（S3）、七牛 Kodo（S3）、MinIO / RustFS / 自定义 S3。
  - **`AliyunOssDriver` (`OSS4-HMAC-SHA256`)**: 直连阿里云 OSS 原生 REST API，支持 `ListCname`（自动拉取自定义域名）、`GetBucketStat`、`GetBucketInfo`、`GetBucketCors`/`PutBucketCors`、`ListMultipartUploads`/`AbortMultipartUpload`、`RestoreObject`（归档解冻）、自定义域名预签名与 ECMA-182 `CRC64` 校验。
  - **流式传输与同步引擎**: `>= 5 MiB` 自动并发分片上传、断点续传 Checkpoint、Range 断点下载、远程 URL 后台抓取上传、三模式本地目录同步（双向合并 / 以云为准走废纸篓 / 以本地为准 + 强制 Diff 预览确认）。

## 主要功能

- **多云账号管理**: 一键切换、连通性测试（含自定义代理 `system`/`direct`/HTTP/SOCKS5）、旧版配置迁移导入。
- **Bucket 管理**: 新建/删除（输入精确名称二次确认）、容量与对象数统计、CORS 与残留分片清理、按 Bucket 记忆自定义域名与图片处理后缀。
- **高效文件操作**: 表格与缩略图网格切换、分页面加载 + 可取消全桶索引、文件类型与体积筛选、拖拽上传、剪贴板截图/文件 `⌘V` 上传、URL 抓取、批量下载/删除/导出链接。
- **生产防误删保护 & 托盘常驻**: 设置内支持开启「生产防误删模式（隐藏删除按钮）」、关闭窗口常驻系统托盘快速上传、开机自启与 `AutoCopy`（自动复制 URL/Markdown + 系统通知）。

## 开发与验证

```bash
# 运行纯 Rust SDK 单元测试与 wiremock 集成测试
cargo test -p oss-sdk

# 代码规范检查
cargo fmt --check
cargo clippy -p oss-sdk --all-targets -- -D warnings
cargo clippy --manifest-path ext/oss-native/Cargo.toml -- -D warnings

# NSH 类型检查、构建与端到端无头测试
nsh check
nsh build
nsh test
```

## 目录结构

```
├── App.tsx                  # 应用入口（Window / WorkspaceShell）
├── App.test.tsx             # NSH 端到端 UI 与交互测试套
├── DESIGN.md                # Daylight / Obsidian 设计系统与动效规范
├── nsh.json / theme.json    # NSH 应用清单与语义色板定义
├── assets/                  # 应用图标 (1024x1024 PNG) 与托盘模板矢量图标
├── locales/                 # zh-CN / en 多语言翻译文件
├── crates/oss-sdk/          # 纯 Rust S3v4 & Aliyun OSSv4 存储内核 + 传输与同步引擎
├── ext/oss-native/          # NSH #[module] 原生桥接与持久化传输队列
└── src/
    ├── theme/               # 语义 Token、Surface Finish 与 Reduce-Motion 动效定义
    ├── ui/                  # 基于 nsh/base 封装的统一组件库与 UI Gallery
    ├── services/            # Rust Native Bridge 类型封装
    ├── stores/              # 响应式状态管理
    └── features/            # 账号、Bucket、文件浏览器、预览 Inspector、传输队列、同步、设置
```

## 后续路线

- **阶段 4（规划中）**: 补充 `crates/oss-server` 轻量本地/自托管 HTTP 网关与 `--target web` 完整 Web UI（绕开浏览器 CORS）。

## License

MIT
