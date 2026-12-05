# 第一阶段需求

## 基线核对

基线为 `7e57054`，版本 0.12.0。前端位于 `src/`（React 19、TypeScript、Vite 7），原生程序位于 `src-tauri/`（Rust、Tauri 2），`test/roundtrip.mjs` 是现有格式回归测试。Node/pnpm 和 Cargo 都有锁定文件，基线没有 CI 或 Lint 脚本。

- `ChatPanel.tsx` 调用 `plugin-fs` 的 `readDir`，主窗口 capability 缺少该命令权限。原有 fs 路径 scope 为 `**`。存档使用 appDataDir 下的 `workspace.json`，网页调试使用 localStorage。
- 附件由 `fileio.ts` 读取，旧面板拒绝 500,000 字符以上的附件，且进入聊天记录前截为 20,000 字符。`useChat` 将附件消息展开为普通用户消息，`ai/chat.ts` 序列化为 OpenAI、Anthropic 或 Gemini 请求。
- 工作区按功能存储路径与选取列表。基线扫描根目录及两层子目录，成功读取的文件至多 60 个，超过 400,000 字符的文件被跳过。记录与显示实际只使用 basename；注入单文件上限 20,000 字符，合计上限 80,000 字符。重启后原面板须先打开工作区才会读文件。
- 联动为角色卡、世界书、预设之间的无向边，由 ChatPanel 构造提示词。世界书取 15 条、正文各 120 字符；角色简介 300、性格 150；预设取 10 条、各 80 字符。精准世界书修改由 `ai/prompts.ts` 提供目标条目及前 30 条参考，每条参考 120 字符。上下文面板使用启发式估算，服务商实际 usage 单独获取。
- 世界书为平铺条目，角色卡和世界书转换器在 `src/sillytavern/`。角色卡保留 extensions 及未知 data 字段（含已有 character_book），JSON/PNG 使用角色卡序列化，PNG 通过 `pngcard.ts` 处理元数据；没有把联动世界书自动封装进角色卡。
- 构建由 `pnpm build` 执行类型检查和前端打包。Tauri 已配置 NSIS，应用标识为 `com.cardmaker.dev`。

## 第一批验收

- 选择工作区后可扫描根目录和子目录，保持已有导入、导出权限和应用标识。
- 完整读取及注入用户选择的文本，覆盖附件 500,000 字符、工作区单文件 400,000 字符及原注入限制；读取失败有反馈。
- 每个聊天功能的工作区可设置文件数和子目录深度，支持不限、截限提示、链接跳过和重启恢复。
- 相对路径区分同名文件，并用于界面与请求标题。旧 basename 仅在可确认唯一时自动恢复，否则提示重选。
- GitHub Actions 提供手动 Windows x64 NSIS 构建和安装包下载，保留锁定依赖并运行回归测试。
