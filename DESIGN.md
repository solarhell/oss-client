# OSS Client — Design Specification (NSH Mixed Desktop UI)

> 设计目标：打造原生 macOS 质感的专业级多云对象存储客户端（「Obsidian Studio / Daylight Paper」双模工作台）。界面克制、信息密度紧凑、数值等宽右对齐，视觉重量让位于云端对象清单、图片/代码预览与实时传输流。

---

## 1. Visual Thesis & Surface Architecture

### 1.1 Palette & Semantic Tokens (`theme.json`)
业务代码严禁出现裸 Hex、RGB/RGBA 或 Tailwind 调色板类名（如 `bg-zinc-*`、`text-blue-*`）；所有颜色经由 `theme.json` → `src/theme/tokens.ts` 消费。

| Semantic Role | Light (Daylight Paper) | Dark (Obsidian Studio) | Usage |
|---|---|---|---|
| `background` | `#f5f6f8` | `#12151b` | 主窗口画布底色、无边框内容底层 |
| `sidebar` | `#ecedf1` | `#0d1016` | 左侧 Bucket 导航栏与账户切换底座 |
| `sidebar-accent` | `#ffffff` | `#232730` | Sidebar 选中项填充（纯白卡片 / 浅炭抬起） |
| `sidebar-border` | `#dedfe4` | `#20242c` | Sidebar 右侧 1px 分隔线 |
| `card` | `#ffffff` | `#1b1f27` | 卡片、Inspector 面板、命令面板外框、Dialog |
| `inset` | `#eff1f4` | `#161920` | Segmented 轨道、内嵌预览区、二级统计条 |
| `raised` | `#f3f4f7` | `#2b303a` | 次要按钮、Raised 下拉触发器、Kbd 键帽 |
| `field` | `#ffffff` | `#12151b` | 输入框内凹底色（比卡片更深一阶） |
| `border` | `#cbcdd3` | `#2c313b` | 卡片外框、表格外框、按钮 1px 描边 |
| `line` | `#e3e5ea` | `#252932` | 行间Hairline、Metadata 列表分隔线 |
| `foreground` | `#11141a` | `#eef0f4` | 主文本、标题、目录名 |
| `muted-foreground` | `#5d626d` | `#969ca8` | 次要文本、列名、时间戳、扩展名说明 |
| `faint` | `#959aa5` | `#636975` | 占位符、快捷键提示、表格极弱辅助信息 |
| `brand` / `brand-fill` | `#2563eb` / `#2563eb` | `#60a5fa` / `#3b82f6` | Sapphire Azure 品牌主色：高亮焦点、勾选状态、主按钮填充 |
| `on-brand` / `primary-foreground` | `#ffffff` | `#ffffff` | 品牌主按钮前景文本 |
| `up` | `#12805c` | `#34d399` | 上传/连通成功、校验通过 |
| `warn` | `#b45309` | `#fbbf24` | 归档解冻中、同步冲突、仅覆盖警告 |
| `destructive` | `#d43a4a` | `#ff6170` | 删除操作、传输失败、CORS/权限报错 |
| `info` | `#2563eb` | `#7ea8ff` | 进行中状态、只读提示 |
| `scrim` | `rgba(10,13,20,0.42)` | `rgba(0,0,0,0.52)` | 模态 Dialog / CommandPalette 遮罩 |

### 1.2 Surface Hierarchy Rules
1. **底层画布 (`background`) → 侧栏/抽屉 (`sidebar` / `card`) → 内嵌控件 (`inset` / `field`) → 浮层 (`popover` / `menu`)**，四层严格按亮阶递进或微弱对比区分。
2. **禁止多余嵌套边框**：Sidebar、Toolbar、Inspector、Transfer Drawer 之间采用连续 `1px` `border` / `sidebar-border` 分割线，不给内层 List/Table 外套双重圆角边框。
3. **Desktop Compact Finishes (`src/theme/finishes.ts`)**：`card`、`inset`、`field`、`raised`、`hover`、`pressed`、`primary`、`thumb`、`menu`、`glass` 与 `focusRing`（`ring` 2px 焦点边 + 3px 半透明外晕）统一通过 Finish 对象提供，不散落手写 `boxShadow`。

---

## 2. Typography & Tabular Discipline

- **正文与 UI 标签**：系统原生无衬线体，字号梯度 `11px` (Meta/Kbd/Axis) → `12px` (Secondary/Table cell subtext) → `13px` (Default UI control/Body/Table primary cell) → `14px` (Subhead/Toolbar label) → `16px` (Card/Dialog Title) → `20px` (Empty-state/Welcome heading)。
- **等宽与数字对齐**：
  - 文件大小（`42.8 MB`）、对象数量（`1,248`）、速率（`18.4 MB/s`）、CRC64 / ETag、时间戳必须开启 `fontVariant: ["tabular-nums"]`。
  - Key 路径、ETag、CRC64、Bucket ARN/Endpoint、JSON/YAML 预览使用 `monospace`。
  - 长文件名/Key 采用单行省略 `numberOfLines: 1`，并在 Inspector 完整展示可复制文本。

---

## 3. Spatial Grammar, Fixed Spines & Concentricity

### 3.1 Fixed Alignment Spines (macOS Desktop Workspace)
- **Window Default Size**: `1280 × 820`，最小尺寸 `980 × 640`。
- **Top Workspace Header (`44px`)**: `titleBar: { style: "hidden", height: 44 }`。左上角 `78px` 为系统红绿灯保留净空（`windowDrag` 覆盖整个顶部空白区域，所有交互按钮显式 `windowDrag: false`）。
- **Left Bucket Rail (`232px`, `ResizablePanel` min `196px`, max `320px`)**:
  - 账户切换按钮（高度 `36px`，横跨侧栏内宽 `px-2.5`）；
  - Bucket 列表（行高 `30px`，内边距 `px-2.5`，`16px` 图标与主文字间距 `8px`，全列表共享一条左文字对齐脊线）；
  - 底部快速操作（新建 Bucket、当前账号配额统计、`设置`入口）。
- **Center Object Surface (`flex: 1`)**:
  - **Path & Action Bar (`40px`)**: 面包屑路径 + 视图切换（Table / Grid Segmented）+ 条件筛选 Popover（扩展名 / 大小 Slider / 时间范围）+ 全桶索引进度条/取消开关 + 主上传 CTA；
  - **Batch Selection Strip (`36px`, conditional `<If>`)**: 多选时在列表上方展开，展示已选数量与批量动作（下载、复制 URL/Markdown、导出 URL、移动、删除）；
  - **Virtualized DataTable / Grid (`flex: 1`)**: `DataTable` 行高 `34px`，列宽记忆，左列名称图标+名称对齐脊线，右列大小与修改时间右对齐；
  - **Finder Drag-Drop Veil**: `onFileDragEnter`/`onFileDrop` 激活时覆盖中心画布，内嵌虚线框圆角遵循外容器同心公式。
- **Right Inspector Drawer (`296px`, `ResizablePanel` collapsible, min `240px`, max `420px`)**:
  - 上半区：Preview Frame（图片 `fit="contain"` + 分辨率标注；代码/JSON 使用只读 `Editor`；Markdown 使用 `TextView`；大文件/二进制展示文件指纹卡片）；
  - 下半区：Metadata 表，固定左侧标签列宽 `92px`，右侧等宽数值可一键复制；底部签名 URL 生成器（有效期 `Select` + 自定义域名开关 + 复制）。
- **Bottom Transfer Queue Drawer (`216px`, `ResizablePanel` collapsible, min `144px`, max `360px`)**:
  - 顶部栏：`32px`，显示队列状态 Tabs（全部 / 传输中 / 已完成与异常）+ `全部暂停 / 继续 / 清理已完成`；
  - 队列列表：单行紧凑布局（图标 + 文件名/方向 + `4px` 进度条 + `tabular-nums` 速率与已传/总大小 + Pause/Resume/Retry/Cancel/Reveal 按钮）。

### 3.2 Concentric Corner Formula
严格执行 `inner_radius = max(4, outer_radius - padding)`：
- **Window / Dialog / CommandPalette (`12px`)** → 内层列表边距 `6px` → 列表选中项 `6px`（或外框 `14px` 配 `6px` 内边距得 `8px` 子项）。
- **Inspector / Card (`12px`)** → 内边距 `8px` → 内嵌预览框 (`10px`) → 控件按钮/输入框 (`7px`) → Kbd 键帽/Badge (`4px`)。

---

## 4. Iconography Rules

- 全应用所有图标经由 `src/ui/Icon.tsx` 通过 `<Canvas>` 以 `20×20` 标准视口、统一 `1.5` 线宽、圆角端点 (`lineCap="round"`, `lineJoin="round"`) 绘制矢量线框图标（含云商标记、文件类型、文件夹、上传/下载/同步/设置/垃圾桶/锁定/预览/命令面板等），绝不在 GUI 按钮或表格中混用 Unicode 字符 (`▾ ✕ ☰ 📁`) 或 Emoji。
- 所有独立图标按钮强制提供 `ariaLabel` 与 `Tooltip`。

---

## 5. Motion Tokens & Screen-by-Screen Motion Inventory

所有动效参数定义于 `src/theme/motion.ts`，任何动画必须在 `reduceMotion()` 为 `true` 时直接落位或退化为零位移/极短淡入（<= 80ms 淡入或直接 `v.set(target)`）。

### 5.1 Shared Motion Tokens
- `motion.press`: `{ stiffness: 520, damping: 34 }` — 按钮按下微缩 `scale: 0.985`（reduced motion: 不缩放，仅透明度/底色变化）。
- `motion.control`: `{ stiffness: 1218, damping: 70 }` — Switch 滑块、Checkbox 勾选路径、Segmented `thumb` 位移（180ms 无过冲临界弹簧）。
- `motion.move`: `{ stiffness: 504, damping: 38 }` — Inspector / Transfer Queue 抽屉展开宽度/高度变化。
- `motion.modal`: `{ duration: 150, easing: Easing.out(Easing.cubic) }` — Dialog / CommandPalette / Popover 入场（从 `scale: 0.97, opacity: 0` 至 `1`；reduced motion: 仅 `opacity`）。
- `motion.dropOverlay`: `{ duration: 120, easing: Easing.out(Easing.quad) }` — 拖拽上传蒙层淡入淡出。
- `motion.toast`: `{ stiffness: 460, damping: 32 }` — 右下角通知滑入与叠放重排。

### 5.2 Per-Screen Motion Inventory

| Screen / Surface | Animated Element | Trigger | Token / Mechanics | Reduced Motion Behavior |
|---|---|---|---|---|
| **Shell / All Buttons** | Primary/Secondary/Icon buttons | Pointer down / up | `pressSink(0.985)` via CSS/transition `120ms` | No scale transform; bg color shift only |
| **Bucket Sidebar** | Active bucket selection row | Click bucket row | Instant highlight + badge count update via signal | Instant highlight |
| **Bucket Workspace** | Batch Selection Bar | `selectedKeys.length > 0` | `<If>` reveal (`opacity` + `height` `140ms`) | Instant show/hide |
| **Bucket Workspace** | Finder Drop Overlay | `onFileDragEnter` / `Leave` | Opacity `0 -> 1` (`motion.dropOverlay`) | Instant appear |
| **Inspector Drawer** | Right Inspector panel | Toggle button / `⌘I` / double-click | Resizable panel toggle + image crossfade `140ms` | Instant toggle |
| **Transfer Queue** | Bottom Queue drawer & progress rail | Toggle / enqueue / progress tick | Smooth bar fill transition (`120ms`) via native animated width | Instant bar width update |
| **Command Palette (`⌘K`)** | Backdrop + Palette Card | `⌘K` shortcut / toolbar click | Scrim fade + card `scale 0.97 -> 1` (`motion.modal`) | Scrim & card fade only |
| **Account / Sync / Bucket Modals** | Dialog Scrim + Dialog Card | Button / menu action | `motion.modal` (`opacity` + subtle scale) | Opacity only |
| **Controls (`src/ui/`)** | `Switch`, `Checkbox`, `Segmented` | Toggle / selection | Native spring `follow()` using `motion.control` | `v.set(next)` immediate |

---

## 6. Component Mapping (`src/ui/` ← `nsh/base`)

业务页面严禁直接拼装复杂样式，必须使用 `src/ui/` 导出组件：

| `src/ui/` Export | Underlying NSH Primitive | Responsibility |
|---|---|---|
| `Icon`, `FileTypeIcon`, `ProviderIcon` | `Canvas` | 20×20 矢量图标渲染，响应 `tint` 与当前主题 |
| `Button`, `IconButton` | `nsh/base` `Button` | `primary` / `secondary` / `ghost` / `danger` 四变体，内置 `pressSink` 与 `focusRing` |
| `Input`, `SearchInput`, `Field` | `nsh/base` `Input` | Recessed `field` 凹槽背景、焦点 2px `brand` 描边 + 光晕、校验错误态 |
| `Select`, `Checkbox`, `Switch`, `Slider` | `nsh/base` equivalents | 统一 `fieldLook` / `switchLook` / `sliderLook`，完整键盘无障碍焦点环 |
| `Tabs`, `Segmented` | `nsh/base` `Tabs` | 胶囊分段器与下划线导航，支持 `thumb` 弹簧切换 |
| `DataTable` | `nsh/base` `DataTable` | 虚拟化文件列表，统一 `dataTableClasses`、等宽数字对齐、列排序与多选 |
| `Dialog`, `AlertDialog`, `Sheet`, `Popover`, `Tooltip` | `nsh/base` overlays | 统一圆角 (`12px`)、同心内边距、Scrim 遮罩与 Escape 关闭 |
| `Menu`, `ContextMenu`, `MenuItem`, `MenuSeparator` | `nsh/base` menu | 原生桌面级右键菜单（对齐 macOS 快捷键标签） |
| `CommandPalette` | `nsh/base` `Command` | 全局 `⌘K` 命令面板框架与快捷键 `Kbd` 标签 |
| `Progress`, `Badge`, `Breadcrumb`, `EmptyState`, `Skeleton`, `Toaster` | `nsh/base` `Progress`, `Toast`, primitives | 统一传输轨道、状态徽章、空状态插画（Canvas 矢量）与通知队列 |

---

## 7. Finishing Checklist (Ship Gate)

- [ ] **Colors & Tokens**: 全源码搜索无裸 hex/rgb/Tailwind 调色板类名出现在 `src/features/` 或 `App.tsx`。
- [ ] **Alignment & Overflow**: Sidebar、Table 列、Inspector 元数据标签严丝合缝对齐；无截断错误的文字或重叠浮层。
- [ ] **Both Themes Tested**: Light（Daylight Paper）与 Dark（Obsidian Studio）下对比度、边框、选中态、滚动条、阴影均清晰可读。
- [ ] **Tabular & Mono**: 文件大小、百分比、速率、时间戳全部 `tabular-nums`；ETag/CRC64/Key/Endpoint 使用 `monospace`。
- [ ] **Native Desktop Craft**: Hidden TitleBar 不遮挡交通灯；全窗口支持 `windowDrag`；原生菜单栏与右键菜单齐全；托盘支持后台常驻；拖拽上传流畅。
- [ ] **No Zero-Confirm Destructive Actions**: 删除 Bucket 强制输入精确 Bucket 名称；删除对象/同步覆盖前强制二次确认（除非用户主动勾选免确认），且云基准同步削除本地文件一律进入废纸篓 `move_to_trash`。

---

## 8. Accessibility Checklist (Ship Gate)

- [ ] **Keyboard Navigation**: 全主要交互路径（切账号、选 Bucket、表格上下选择、Enter 进目录/预览、Backspace 返回上级、`⌘K`、`⌘V`、`⌘F`、`Escape` 关弹窗）均可在纯键盘下完成。
- [ ] **Focus Visible**: 所有按钮、输入框、开关、表格行具备清晰 `focusVisibleStyle`（不依赖 Hover 才能识别交互）。
- [ ] **Screen Reader / Labels**: 所有仅有图标的按钮（删除、暂停、取消、刷新、收起边栏、关闭抽屉）均有准确的中/英文 `ariaLabel`；状态提示包含文字描述而非仅靠颜色区分（如红色点+“失败”字样）。
- [ ] **Reduced Motion**: 系统开启减弱动态效果 (`reduceMotion()`) 后，所有 `follow()` 弹簧与弹窗缩放降级为即时落位或微弱淡入，不发生视觉位移或闪烁。
- [ ] **Localization**: 全 UI 文案均通过 `nsh/i18n` `t(...)` 驱动，支持 `zh-CN` 与 `en-US` 一键无重启切换且无硬编码英文/中文漏译。
