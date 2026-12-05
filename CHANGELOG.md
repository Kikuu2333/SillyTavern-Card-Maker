# 变更记录

## 第一阶段第二批

- 世界书支持多级文件夹、跨目录移动、同级排序、批量移动、目录内新建以及带路径的全书搜索。目录显示直属和后代条目数。
- 非空目录删除可以保留内容到父目录，递归删除须明确确认。复制书时分配新 ID 并重建目录关系，删除书时解除联动，应用内存档可以恢复目录和已删除的书。
- 沿用工作区存储。旧条目放在根目录，失效目录关联回落至根目录，循环修复保留可访问的目录和条目。
- 标准 JSON 导出保持原条目数组顺序，保留次要关键词、SillyTavern 数字位置、递归与未知扩展。编辑器备份单独导出，恢复为新书并保留分类。
- Windows NSIS 工作流沿用第一批配置，增加世界书回归测试并从 PR 的最新 head 提交构建。
- 技术决策和验收方式见[开发记录](tavern.md)。

## 第一阶段第一批

- `src-tauri/capabilities/default.json` 补齐 `fs:allow-read-dir`，沿用原有文件路径范围、应用标识和存储位置。
- `ChatPanel.tsx`、`workspaceFiles.ts` 和 `useWorkspaceFiles.ts` 按相对路径管理工作区。可配置扫描上限，异步列目录，跳过链接，按需读取已选文件，并提示未扫描或读取失败。目录切换和刷新会取消旧任务，避免使用过期结果。
- `workspace.ts` 为原有工作区记录增加可选的 `maxFiles`、`maxDepth`、`selectionVersion` 和 `unresolvedLegacy`。默认文件数 60、深度 2，`null` 表示不限，深度 0 为根目录。旧文件名只有在扫描可确认唯一时才自动恢复。
- `fileio.ts`、`messageContent.ts` 和 `useChat.ts` 保存和发送完整附件，提示读写失败，并修复自动创建的首个会话未保存首条消息的问题。新附件及工作区文件超出模型或 API 容量时，由现有请求错误流程显示原因。旧聊天里已截断的附件须重新导入才能恢复原文。
- `.github/workflows/windows.yml` 增加 Windows x64 NSIS 构建和 Artifacts 上传。编译步骤与安装方法见 README。

## 验证

- Linux：锁定依赖安装、TypeScript / Vite 构建、原有格式回归测试和 5 项工作区测试通过。模拟 OpenAI、Anthropic 和 Gemini 的 HTTP 请求，验证长文本完整送达请求载荷。当前仓库无 Lint 脚本。
- 原生验收：在 Windows 10/11 使用安装包验证 ACL、中文路径与同名文件、NTFS junction 跳过、刷新、重启、JSON/PNG 文件导入导出及旧应用升级。自动化测试检查权限配置和模拟目录/链接，实际 Windows 交互需单独验证。SillyTavern 与 RikkaHub 未做应用内导入验证。
- 完整文本受系统内存和 API 请求容量约束。工作区内容在打开页面、改变配置或手动刷新时读取并保存在当前页面内存，发送失败时可调整已选资料。
