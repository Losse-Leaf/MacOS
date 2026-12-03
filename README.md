# Loose-Leaf (活页集) · macOS 桌面端

> **生活档案工作台与灵感捕捉器 (The Life Archive & Quick Capture Station)**  
> 活页集 (`Loose-Leaf`) 的 macOS 桌面客户端，基于 **Tauri v2 + Vue 3 + TypeScript + Rust** 构建。

---

## 核心特性

1. **纸张与暗房双模态 (`Paper & Darkroom`)**
   - 与 Web 展厅对齐的语义 CSS 变量令牌与微噪点纸面质感，支持浅色纸本、暗房深色与跟随系统。
   - 对话框与全局检索统一下沉 `useModalDialog`（Escape 关闭、`inert` 背景隔离、焦点回归与读屏无障碍标签）。

2. **原生桌面壳、托盘与快捷键 (`Tauri v2` + `desktop_shell.rs`)**
   - 系统托盘常驻与全局快捷键 `⌘⇧L`（可在设置页录制修改），支持一键呼出/显隐工作台并直达极速记录。
   - 原生应用菜单与工作台快捷键：`⌘N` 新建散页、`⌘K` 全局检索、`⌘1`–`⌘4` 切换板块（时间流 / 账本 / 心愿 / 主理人）、`⌘,` 打开设置、`⌘R` 刷新同步；支持 `looseleaf://entry/<id>` 与 `looseleaf://pair` 深链唤醒。

3. **多币种整型账本、分期、信贷渠道与分类规则 (`Ledger & Installments`)**
   - 金额统一以 `Int` **分 (`cents`)** 录入、换算与展示；支持多币种记账、实时汇率刷新、统一零线双栏收支趋势图与快捷自然语义记账（例如 `42.5 午餐咖啡`、`+5000 工资`）。
   - 支持快捷记账栏、分期明细查看、**信贷渠道 CRUD**（`CreditChannelsDialog`）以及**自定义分类与自动分类规则 CRUD**（`CategoryManagerDialog`）。

4. **IndexedDB 离线快照、增量同步与 Outbox 检视队列**
   - 启动优先从 `IndexedDB` 本地快照注水首屏，再通过 `?since=&include_deleted=true` + 120 秒回退窗口与 `X-Sync-Cursor` 游标增量拉取。
   - 断网状态下的新增/编辑/删除与暂存相纸写入本地 Outbox，自动执行操作合并（如「新建 + 编辑」合并为单条 `PENDING_CREATE`），并提供 **Outbox 检视抽屉**（`OutboxInspectorDialog`）查看待发/失败任务、手动重试或放弃。

5. **安全凭据持久化与原子自更新**
   - 设备凭证持久化于本地应用目录受限文件（POSIX `0600` 权限，独立 `singleflight` 并发防重放锁与过期媒体链接批量换签）。
   - 应用内更新器严格校验官方 GitHub Release URL 与 SHA-256 摘要，下载验证后通过原子替换脚本完成升级与自动回滚。

---

## 目录结构

```text
mac/
├── package.json                  # 前端依赖与 Vitest / Vite 构建脚本
├── src/
│   ├── App.vue                   # 桌面端三栏主工作壳与快捷键总控
│   ├── stores/appStore.ts        # 全局响应式状态、增量同步与 Outbox 冲刷中枢
│   ├── services/
│   │   ├── api.ts                # REST v1 客户端（AbortSignal 链接、401 处理、上传清理）
│   │   ├── offlineStore.ts       # IndexedDB 快照读写、Outbox 队列合并与状态持久化
│   │   ├── credentials.ts        # Tauri 命令桥接与浏览器预览凭据读写
│   │   └── updater.ts            # Release 检测与安全更新状态管理
│   ├── composables/              # useModalDialog 等桌面端无障碍弹窗复用原语
│   ├── components/               # Timeline / Ledger / Wishlist / Curator / Settings / Modals
│   └── utils/                    # 严格人民币分解析、UTC+8 记忆化日期解析、汇率与看板聚合
├── src-tauri/
│   ├── tauri.conf.json           # Tauri v2 窗口、图标、app/dmg 打包与 CSP 配置
│   ├── capabilities/default.json # 最小权限 capability（深链、通知、托盘、快捷键等）
│   └── src/
│       ├── lib.rs                # 0600 凭据存储、SHA-256 校验、原子更新与 Rust 单测
│       └── desktop_shell.rs      # 原生菜单、托盘菜单与工作台导航事件桥接
└── .github/workflows/            # CI（Vitest + Build + Clippy -D warnings + Cargo Test）与发布流水线
```

---

## 本地开发与验证

```bash
cd mac
npm install

# 运行前端单元测试（Vitest）与 TypeScript/Vite 构建
npm test
npm run build

# 运行 Rust 静态检查（零警告门禁）与单元测试
cd src-tauri
cargo clippy --all-targets -- -D warnings
cargo test

# 启动桌面端开发模式
cd ..
npm run tauri dev
```

详细工程规范参见 [`docs/macos.md`](https://github.com/Losse-Leaf/docs/blob/main/macos.md) 与 [`docs/backlog.md`](https://github.com/Losse-Leaf/docs/blob/main/backlog.md)。
