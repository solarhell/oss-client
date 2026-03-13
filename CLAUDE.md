# CLAUDE.md

## 工具链

- 本项目全部使用 **Bun** 工具链，禁止使用 npm/yarn/pnpm
  - 安装依赖: `bun install`
  - 运行脚本: `bun run <script>`
  - 添加依赖: `bun add <package>`
  - 移除依赖: `bun remove <package>`
- 构建前端: `bun run hmr`（开发）或 `bunx vite build`（生产）
- 启动应用: `bun run dev`

## 项目结构

- `src/bun/` — 主进程（Bun 运行时），处理 RPC、文件操作、云存储 SDK
- `src/mainview/` — WebView 前端（React 19 + TypeScript + Ant Design + Tailwind）
- `src/shared/` — 共享类型定义（RPC schema 等）
- 框架是 **Electrobun**，不是 Electron，不要使用 Electron API

## 开发规范

- 所有 URL 统一使用 HTTPS
- 云存储 SDK 运行在 Bun 主进程，通过 RPC 暴露给前端
- 状态管理用 Zustand
- UI 组件库用 Ant Design 6
