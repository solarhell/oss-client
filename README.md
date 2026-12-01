# OSS Client

云存储管理客户端，基于 [Electrobun](https://electrobun.dev) + React 19 + TypeScript + Ant Design 构建的 macOS 桌面应用。

支持阿里云 OSS 对象存储管理，提供文件浏览、上传、下载、删除等功能。

## 技术栈

- **桌面框架**: Electrobun (Bun 运行时)
- **前端**: React 19 + TypeScript
- **UI 组件**: Ant Design 6
- **样式**: Tailwind CSS
- **状态管理**: Zustand
- **构建工具**: Vite

## 开发

```bash
# 安装依赖
bun install

# 开发模式（带 HMR）
bun run dev:hmr

# 开发模式（不带 HMR）
bun run dev

# 构建
bun run build:canary
```

## 项目结构

```
├── src/
│   ├── bun/                  # 主进程（Bun 运行时）
│   │   ├── index.ts          # 入口：窗口、菜单、RPC 处理
│   │   ├── storage.ts        # JSON 持久化存储
│   │   ├── provider/         # 云存储 SDK 封装
│   │   │   ├── index.ts
│   │   │   └── ali-provider.ts
│   │   └── utils.ts
│   ├── mainview/             # WebView 前端
│   │   ├── pages/            # 页面组件
│   │   ├── stores/           # Zustand 状态
│   │   ├── services/         # RPC 客户端、工具函数
│   │   ├── components/       # 通用组件
│   │   └── router/           # 路由配置
│   └── shared/               # 共享类型定义
│       └── types.ts          # RPC Schema
├── electrobun.config.ts      # Electrobun 配置
├── vite.config.ts            # Vite 配置
└── package.json
```

## 后续计划

打算把桌面端改成由 [NSH（Native Shell）](https://nsh.dev) 驱动：用 TSX 写界面，渲染成各平台的原生控件，不再用 Electrobun + WebView。

在迁移之前，Electrobun 2、Tailwind CSS 4、TypeScript 7、Vite 8 这些需要迁移的大版本升级先不做（见 #2）。

## License

MIT
