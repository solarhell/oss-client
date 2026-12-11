# CLAUDE.md

This repository is `oss-client`, rewritten on Native Shell (`longbridge/nsh` v0.9.0) in **Mixed Mode** (`App.tsx` + `src/` TSX UI on native AppKit/desktop + `ext/oss-native` + pure-Rust `crates/oss-sdk`).

## Commands

- Check Rust workspace: `cargo test --workspace` and `cargo clippy --workspace --all-targets`
- Check TSX + NSH types: `nsh check`
- Build NSH app: `nsh build`
- Run headless UI tests: `nsh test`
- Run desktop app (macOS dev): `nsh run --target macos`

## Architecture

- `DESIGN.md`: Source of truth for semantic Light/Dark tokens, alignment spines, concentric corners, Motion tokens & screen Motion inventory, Finishing & Accessibility checklists.
- `theme.json`: NSH Light/Dark semantic theme variables consumed by `nsh.json` and `src/theme/`.
- `crates/oss-sdk`: Pure-Rust object storage SDK implementing unified `StorageDriver` over `S3V4Driver` (R2/TOS/S3/COS/Kodo/MinIO/RustFS) and `AliyunOssDriver` (`OSS4-HMAC-SHA256`, CNAME/Stat/Info/CORS/Multipart/RestoreObject/CRC64), streaming multipart `TransferManager`, and 3-mode `sync` engine.
- `ext/oss-native`: NSH `#[native_module("oss-native")]` crate bridging `oss-sdk`, local profile/transfer storage, `move_to_trash`, `cache_dir()` sync logs, and native OS file/folder/save dialogs into TSX.
- `src/theme/` & `src/ui/`: Design tokens, motion helpers, Canvas vector `Icon`, and shared wrappers around `nsh/base` (feature code must NOT use raw hex colors, RGBA literals, or Tailwind palette utilities).
- `src/stores/`: Signal-based reactive stores (`accounts`, `buckets`, `browser`, `transfers`, `sync`, `settings`).
- `src/features/`: Feature workspaces (`shell`, `accounts`, `buckets`, `browser`, `inspector`, `transfers`, `sync`, `command`, `settings`).

## Non-Negotiables

- Zero raw color literals or Tailwind palette classes in `src/features/` or `App.tsx`.
- Every `#[module]` / `#[class]` public item in `ext/oss-native` has `///` doc comments (avoiding `nsh build` missing-docs warnings).
- In TSX components, never destructure props (`props.foo` keeps reactive tracking intact) and always wrap strings inside `<Text>`.
- Never store or leak secret credentials cleanly outside local profile storage; never delete buckets without exact name confirmation; cloud-authoritative sync uses OS trash (`move_to_trash`).
