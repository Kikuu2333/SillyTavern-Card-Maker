# SillyTavern Card Maker

通过 AI 聊天辅助制作 SillyTavern 角色卡、世界书、预设与 JSON 的 Windows 本地桌面工具。

技术栈：Tauri 2 + React 19 + TypeScript + Vite + Tailwind CSS v4

## 开发

```bash
pnpm install
pnpm tauri dev    # 桌面应用开发模式
pnpm dev          # 仅浏览器端（无 Tauri 外壳）
pnpm build        # TypeScript 检查 + 前端构建
pnpm tauri build  # 打包 Windows EXE
```

## 目录

```
src/
├── components/   # 通用组件（聊天面板等）
├── pages/        # 五个主页面：角色卡 / 世界书 / 预设 / JSON / API设置
├── styles/       # 全局样式与主题
└── types/        # 共享类型
```

需求文档见《SillyTavern AI 制卡工具——程序开发总提示词.md》。
