# SillyTavern Card Maker

**本地运行的 SillyTavern 内容制作工具** —— 和 AI 聊着天，把角色卡、世界书、预设做出来。

 ![Version](https://img.shields.io/badge/version-0.13.0-blue) ![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4) ![License](https://img.shields.io/badge/用途-个人学习交流-green)

不需要服务器、不需要注册账号、不需要云同步。你的所有数据只保存在自己电脑上。

---

## 它能做什么

和 AI 聊聊你的想法 → 点击「正式生成」→ AI 返回结构化内容自动填入表单 → 继续聊天就能局部修改 → 导出 SillyTavern 可直接导入的 JSON。

### 三大编辑器

| 模块 | 能力 |
|---|---|
| **角色卡** | AI 设计对话 / 一键生成全字段 / 只改指定字段 / 单字段 AI 修改 / JSON / PNG 导入与 V2/V3 导出 / 自定义 PNG 封面 / 内嵌多本世界书 |
| **世界书** | 多本管理 / 多级文件夹 / 条目增删复制 / 批量移动 / AI 批量生成 / 按条目精准修改 / 标准导出和编辑器备份 |
| **预设** | Chat Completion Preset / Prompt 列表排序 / 参数编辑 / AI 生成与局部修改 / 导入导出 |

### 聊天即工作台

- **多会话管理**：每个功能独立保存多段对话（ChatGPT 式侧栏 + 标题列表）
- **深度思考**：支持展示模型的思考过程与耗时（DeepSeek R1 / Claude / Gemini thinking）
- **Token 统计**：每条回复显示输入/输出 Token、缓存命中、首字延迟、输出速度（仅显示 API 真实返回的数据）
- **上下文容量**：圆环按钮实时显示下一次请求的上下文占用与组成
- **附件**：文本文件作为独立气泡发送，AI 可直接读取内容（支持整文件夹）
- **工作区**：指定项目文件夹，勾选文件即可持续注入上下文（Agent 式）
- **Skill**：可复用的提示词片段库，按聊天勾选启用
- **联动绑定**：角色卡 ↔ 世界书 ↔ 预设互相绑定，修改时 AI 自动参考关联设定，避免冲突
- **消息导航**：侧栏横杠快速跳转历史消息（悬停预览 / 平滑滚动）

### AI 接入

- **OpenAI Compatible**（官方 / 中转 / OpenRouter / DeepSeek 等）、**Google Gemini**、**Anthropic Claude**
- 多 API Profile，每个配置可挂多个模型，一键拉取模型列表，单模型连接测试（显示延迟）
- 思考强度分级（对应各家的 reasoning effort / thinking budget）
- 流式输出，可随时停止

### 界面

- **10 套主题**：夜间 / 日间 / Claude / Gemini / OpenAI / Steam / 战网 / Telegram / 微信 / Win11 透明（Mica）
- **字体系统**：界面 / 聊天 / 正文三区独立设置（内置 Anthropic Sans / Serif 官方字体，支持字号、加粗、斜体、阴影）
- 9 种等待特效、固定分辨率窗口（1080P / 2K / 4K）

---

## 快速上手

1. 下载 [Releases](https://github.com/1972770047/SillyTavern-Card-Maker/releases) 中的安装包（`*-setup.exe`），双击安装
2. 打开「设置 → API 配置」，添加你的 API（Base URL / Key / 模型），点「测试连接」
3. 回到「角色卡」页，告诉 AI 你想做什么样的角色，聊得差不多点「正式生成」
4. 满意后点「导出角色卡」，选择格式、世界书和 PNG 封面，再导入 SillyTavern 或华灯

[中文使用指南：测试正则、预览美化、验证输出协议及关联资源](docs/USER_GUIDE.md)

## 从源码构建

```bash
git clone https://github.com/1972770047/SillyTavern-Card-Maker.git
cd SillyTavern-Card-Maker
pnpm install
pnpm tauri dev      # 开发模式
pnpm tauri build    # 打包 Windows 安装程序
pnpm test:converter # 跑格式转换回归测试
```

需要 Rust（MSVC 工具链）与 Node.js 20+ / pnpm。

## 数据与隐私

- 所有内容（角色卡、世界书、预设、聊天记录、API 配置）保存在本地：
  `%APPDATA%\com.cardmaker.dev\workspace.json`
- API Key 仅保存在本机，不会出现在日志、错误信息或发给 AI 的内容中
- 没有任何遥测、上传或联网行为（除你配置的 AI API 请求）

## 技术栈

Tauri 2 · React 19 · TypeScript · Vite · Tailwind CSS v4

完整的架构说明、数据结构、维护守则见 **[tavern.md](./tavern.md)**。

---

> 本项目为个人学习交流用途，与 SillyTavern 官方无关。SillyTavern 是开源的 LLM 前端，详见 [SillyTavern](https://github.com/SillyTavern/SillyTavern)。

### 世界书文件夹

用「+ 新建文件夹」建立根目录文件夹，点击文件夹的「⋯」管理子文件夹、名称、位置及同级顺序。点文件夹左侧箭头展开或折叠，点「+ 条目」在目录中创建条目。目录有嵌套条目时显示「直属 / 含子目录」两种数量。

用行尾拖动手柄放到目标文件夹或「根目录」。把条目放到另一条目前可调整显示顺序。也可用条目行的「移动 / 排序」、批量选择后的「移动选中」或文件夹菜单中的「移动文件夹」。「移动 / 排序」含单条上移、下移、置顶和置底，根目录也可使用。搜索会查找整本书，并在每个结果中显示路径。

「删除文件夹」会显示受影响的子文件夹和条目数量。「保留内容并删除」将直属子文件夹和条目移至父目录。「删除全部」需勾选永久删除确认。

- **标准 JSON** 用于 SillyTavern，包含全部条目。重新导入标准 JSON 时，条目都位于根目录。
- **编辑器备份** 使用 `.stcm-worldbook.json` 文件，保留文件夹、归属和显示顺序。通过「从编辑器备份恢复」恢复为一本新书。「💾 存档」可在应用的「存档」页恢复当前书，也可以找回已删除的书。

### Windows 在线打包

仓库合并构建工作流后，在 **Actions → Windows NSIS build → Run workflow** 选择分支并运行。构建成功后，在对应运行的 **Artifacts** 下载 `SillyTavern-Card-Maker-Windows-x64`，解压并运行 `*-setup.exe`。针对 `main` 的 PR 也会运行此工作流。安装包没有代码签名。

本地使用 Windows x64、Visual Studio C++ Build Tools（含 Windows SDK）、WebView2、Node.js 24、pnpm 11.25.0 和 Rust MSVC 工具链。运行 `pnpm install --frozen-lockfile` 与 `pnpm tauri build --bundles nsis -- --locked`，安装包位于 `src-tauri/target/release/bundle/nsis/`。

### 工作区参考文件

在聊天框的「＋ → 工作区」选择目录。每个功能页可以分别配置文件数和子目录深度。默认 60 个、深度 2；深度 0 只扫描根目录，留空表示不限。工作区列表显示相对路径，只有勾选的文件会送给模型。修改磁盘文件后点击「刷新」重新读取。

升级沿用 `com.cardmaker.dev` 的应用数据目录和 `workspace.json`，无需清空设置。旧版仅记录文件名的选择，在完整扫描且名称唯一时恢复。如果提示待确认，请按相对路径勾选所需文件，再清除旧记录。

### 角色卡导出与封面

在角色卡页使用「导入 JSON / PNG」载入角色卡，使用「导出角色卡」选择 JSON 或 PNG。默认 V2，也可选 V3。PNG 可选 V2/V3 双数据块，在只支持 `chara` 的客户端中使用 V2。

搜索并勾选要内嵌的世界书。点击「选择已联动」可快速加入已联动书。导入含内嵌书的角色卡时默认提取并关联可编辑版本，也可取消勾选，只保留原内嵌数据。在角色卡页面可查看原书、补提取或跳到关联书编辑。导出默认使用已关联的编辑版，可切换为原版、合并或替换。

PNG 默认使用此前导入的原图（如有），也可选择 PNG、JPG、JPEG 或 WebP。可预览、更换或切回文字封面。Windows 保存时请使用新的文件名。原内嵌书与导入原图在编辑和重新导出时可继续使用。

华灯当前公开版源码会将导入的内嵌条目设为关闭。按需启用条目后检查触发效果。字段映射、适用范围及验收清单见[第四批开发记录](tavern.md#第一阶段第四批开发记录)。

角色卡和世界书页面均提供「批量导出」。全选或勾选需要的对象，确认逐卡封装后选择一个目标文件夹。世界书各写一个标准 JSON，角色卡可逐卡写 JSON、PNG 或两种文件。结果列出写入、失败和跳过的文件。

世界书 AI 聊天可选择「讨论设定」或「提出增量操作」。输入要求后点「生成操作计划」，也可以在增量模式下点「发送」。在「创作选项」设置新增归属与正文参考，检查计划后应用。 [第一阶段补充开发记录](tavern.md#第一阶段补充修复--ai-世界书增量创作)

### 美术资产库

「美术资产」支持 SVG 原件和图床链接、目录标签、占位、安全预览、修订历史及独立备份。使用及恢复流程见 [用户指南](docs/USER_GUIDE.md#美术资产库)，存储设计和 Windows 验收见 [4.1 实施记录](docs/phase-4/06-art-assets.md)。
