# SillyTavern Card Maker — 技术维护文档

> 版本：0.10.1（2026-08-16）· 本文档供后续维护与功能更新使用。
> 需求总纲见《SillyTavern AI 制卡工具——程序开发总提示词.md》。

---

## 1. 项目概述

本地运行的 Windows 桌面工具：通过 AI 聊天辅助制作 SillyTavern 角色卡、世界书、预设与 JSON，导出可直接导入 SillyTavern 的 JSON。

- **无服务器 / 无账号 / 无云同步**，数据全部在本机
- 核心工作流：设计聊天 → 正式生成（AI 返回 JSON 自动填表）→ 聊天局部修改（只动指定字段）→ 导出
- 最高优先级约束（需求文档八十）：**AI 只修改用户明确要求修改的字段，且必须基于表单当前实际内容**（不覆盖手改）

### 技术栈

| 层 | 技术 |
|---|---|
| 桌面外壳 | Tauri 2（Rust 侧仅注册插件，无业务代码） |
| 前端 | React 19 + TypeScript + Vite 7 |
| 样式 | Tailwind CSS v4（`@tailwindcss/vite` 插件，无 config 文件，主题走 CSS 变量） |
| 包管理 | pnpm 11（`pnpm-workspace.yaml` 中 `allowBuilds: esbuild`） |
| 网络 | `@tauri-apps/plugin-http`（Rust 侧请求，**无 CORS 限制**，兼容任意中转站） |
| 文件 | `plugin-dialog` + `plugin-fs`（原生打开/保存对话框） |

### 常用命令

```bash
pnpm install            # 安装依赖
pnpm dev                # 仅浏览器调试（CORS 由浏览器决定，仅辅助）
pnpm tauri dev          # 桌面开发模式（主要开发方式）
pnpm build              # tsc 类型检查 + vite 构建（提交前必跑）
pnpm test:converter     # ST JSON 转换器回归测试（test/roundtrip.mjs，11 项断言）
pnpm tauri build        # 打包 NSIS 安装版
```

**环境坑（重要）**：
- `cargo` 不在默认 PATH：shell 里先 `export PATH="$HOME/.cargo/bin:$PATH"`
- pnpm 11 的构建脚本批准必须写在 `pnpm-workspace.yaml`（`allowBuilds`），package.json 的 `pnpm` 字段无效
- 首次 Rust 编译约 27 分钟（crates.io 下载慢），之后增量秒级
- **改 hooks/多文件后热更新可能半新半旧引发诡异状态，维护时改完最好杀掉 card-maker.exe 重启 tauri dev**

---

## 2. 目录结构

```
├─ public/fonts/            # Anthropic Sans / Serif 官方 ttf
├─ src/
│  ├─ ai/
│  │  ├─ types.ts           # ApiProfile / ProviderType / FeatureKey / newApiProfile / normalizeApiProfiles
│  │  ├─ http.ts            # httpRequest（超时+错误提取）、httpError（401/429 中文提示）
│  │  ├─ chat.ts            # chatStream 统一聊天（三 provider 请求构建 + SSE + 非流式降级）
│  │  ├─ sse.ts             # SSE 行解析 consumeSse + extractDelta（三格式）
│  │  ├─ provider.ts        # testProfileConnection(profile, model?) / listProfileModels
│  │  ├─ prompts.ts         # 全部内置提示词：FEATURE_SYSTEM_PROMPTS + 各功能 generate/modify 规则 + 字段级修改 prompt + getBasePrompt
│  │  └─ providers/         # openai.ts / gemini.ts / anthropic.ts（testConnection + listModels）
│  ├─ components/
│  │  ├─ ChatPanel.tsx      # 通用聊天面板（三模式 + 附件 + Skill + 布局，见 §5）
│  │  └─ LoadingIndicator.tsx # 9 种等待特效 + 主题映射
│  ├─ features/
│  │  ├─ character/         # characterContext.tsx（Provider+Controller）、useCharacterCards.ts
│  │  ├─ worldbook/         # worldbookContext.tsx、useWorldBook.ts
│  │  ├─ preset/            # presetContext.tsx（含状态管理，无单独 hook 文件）
│  │  └─ chat/              # useChat.ts（消息/流式/停止/重新生成/持久化）
│  ├─ pages/                # CharacterPage / WorldBookPage / PresetPage / JsonPage / SettingsPage
│  ├─ sillytavern/          # character.ts / worldbook.ts / preset.ts（导入导出转换器，见 §4）
│  ├─ storage/
│  │  ├─ workspace.ts       # Workspace 接口 + 所有设置类型 + 读写/串行写队列
│  │  └─ workspaceContext.tsx # 全局共享状态（profiles/主题/字体/skills/提示词），见 §3
│  ├─ styles/global.css     # Tailwind + @font-face + 9 主题 + 字体区 + 特效动画 + 组件类
│  ├─ types/                # index.ts（PageId/PAGES）、character.ts、worldbook.ts、preset.ts
│  └─ utils/                # json.ts（容错解析）、fileio.ts（对话框+浏览器降级）、id.ts
├─ src-tauri/
│  ├─ Cargo.toml            # crate: card-maker / lib: card_maker_lib，version 与 package.json 同步
│  ├─ tauri.conf.json       # productName、窗口 1440×900、devUrl :1420、bundle targets ["nsis"]
│  ├─ capabilities/default.json # core+opener+dialog+http+fs 权限（http scope **，fs scope **）
│  └─ src/{main.rs, lib.rs} # 仅注册 4 个插件，无业务命令
└─ test/roundtrip.mjs       # 转换器回归测试（esbuild bundle 后 node 运行）
```

---

## 3. 状态管理与持久化

### 3.1 workspace.json（编辑器持久化数据）

位置：`%APPDATA%/com.cardmaker.dev/workspace.json`（`appDataDir()`）。

```ts
interface Workspace {
  character?: unknown;              // 旧版单卡（只读迁移）
  characters?: CharacterCard[];     // 多角色卡
  activeCharacterId?: string;
  worldbook?: unknown;              // 旧版单本（只读迁移）
  worldbooks?: WorldBook[];
  activeWorldBookId?: string;
  preset?: unknown;                 // 旧版单个（只读迁移）
  presets?: Preset[];
  activePresetId?: string;
  jsonData?: string;                // JSON 工具页内容
  apiProfiles?: ApiProfile[];       // API 配置（含 models 数组）
  activeProfileIds?: Partial<Record<FeatureKey, string>>;  // 值格式 "profileId::model"
  chats?: Partial<Record<FeatureKey, ChatMessage[]>>;      // 四页独立聊天
  prompts?: Partial<Record<FeatureKey, string>>;           // 用户自定义内置提示词
  skills?: Skill[];                 // Skill 库（可复用提示词片段）
  activeSkills?: Partial<Record<FeatureKey, string[]>>;    // 每聊天启用的 skill
  settings?: AppSettings;           // theme / loadingEffect / fonts
}
```

**写机制（storage/workspace.ts）**：内存 cache + **串行写队列**（`updateWorkspace` 把快照排进 Promise 链）。多模块并发更新互不覆盖（各自只 patch 自己的 key；chats 这类 Record 类型更新前先 `loadWorkspace()` 拿最新再合并）。

**读取**：`loadWorkspace()` 返回 cache（首次从磁盘读）。`WorkspaceProvider` **加载完成前不渲染子树**（显示「正在加载工作区…」）——防竞态：用户刚添加的数据被迟到的加载覆盖（历史 bug，已修）。

**迁移规则**：旧单数字段（character/worldbook/preset）仅在对应数组为空时转成列表第一项；`normalizeApiProfiles` 把旧 `model: string` 转 `models: string[]`；卡/条目缺 id 时 `genId()` 兜底，重复 id 去重。

### 3.2 Provider 结构（两层）

```
WorkspaceProvider（全局：profiles/主题/字体/skills/自定义提示词）
 ├─ CharacterProvider（useCharacterCards + controller + 撤销栈）
 │   └─ WorldBookProvider
 │       └─ PresetProvider
 │           └─ App
```

- 页面私有编辑状态在各 Provider 的 hook 里（500ms debounce 自动保存）
- **所有页面与 ChatPanel 常驻挂载、`hidden` 切换**（App.tsx）——切页面/换模型聊天记录不丢、流式不中断；每个 feature 一个独立 ChatPanel 实例

### 3.3 Controller 模式（核心抽象）

```ts
interface ChatPanelController {
  phase: "design" | "ready";   // ready = 已有生成内容，普通聊天自动转修改模式
  systemFor(mode: "chat"|"generate"|"modify"): string;
  applyAiJson(obj, mode): { ok: boolean; message: string };
}
```

ChatPanel 接收可选 `controller`（character/worldbook/preset 各自提供）。新增功能页复用此模式即可接入三阶段聊天。systemFor = `getBasePrompt(customPrompts, feature)`（用户自定义优先）+ 阶段规则（程序拼接，用户改不了硬约束）。

---

## 4. SillyTavern JSON 转换（sillytavern/）

> 改这里**必须跑 `pnpm test:converter`**；新增格式先查官方文档/实际文件，不凭记忆猜字段。

### 4.1 角色卡 character.ts

- **导入**：V1 平铺 / V2（`spec: chara_card_v2`）/ V3 宽容解析；`data` 字段优先、根级副本兜底；`data` 内未知字段（nickname/character_book 等）存 `extra`，`data.extensions` 存 `extensions`
- **导出**：V2 双写 = 根级平铺（V1 兼容副本）+ 完整 `data`，与 ST 自身导出一致；tags/alternate_greetings 清理空项；extra/extensions 写回（**未知字段永不丢**，需求六十五）
- 内部模型 `CharacterCard` 含 `id`（内部用，导出时天然排除——build 显式列字段）

### 4.2 世界书 worldbook.ts

- **导入**：`entries` 对象形式（ST 标准 `{"0": {...}}`）/ 数组 / 顶层即数组都支持；`key`→keys、`disable`→enabled（反向）、`position` 0/1→before/after；条目未知字段存 extra
- **导出**：ST 原生字段名（`key`/`disable`/`order`/`position`/`keysecondary`）+ uid 索引 + extra 写回
- AI 辅助：`parseAiEntries`（generate/modify 解析）、`entryPatchFromAi`（单条 patch 提取）

### 4.3 预设 preset.ts（Chat Completion Preset）

- **导入**：`prompts[]` 按 `prompt_order`（优先 character_id 100000）展开为有序列表；marker 条目（chatHistory）只读保留；不在 order 中的追加且默认禁用；顶层未知字段（chat_completion_source 等）与 Prompt 级未知字段（injection_position 等）存 extra
- **导出**：按内部顺序重建 `prompts` + `prompt_order` + extra 写回；参数 temperature/top_p/max_tokens 空时用 ST 默认
- AI 修改按 **Prompt name 匹配**（identifier 不可预测）

---

## 5. 聊天面板（ChatPanel）与 AI 调用

### 5.1 布局（按 0.10.1 定稿）

- **顶部**：状态徽章（左）+ **⚙ 提示词按钮（绝对定位居中，`.btn` 同款样式）**
- 提示词展开面板：编辑 + 恢复默认
- **消息区**：气泡列表（用户左 accent、AI 右、错误红）、近底部自动跟随（向上翻阅不强拉）、流式尾部光标、空内容时显示 LoadingIndicator；Skill / 插件面板以绝对覆盖层弹出
- **底部**：工具行（**模型下拉（最左，optgroup 按配置分组）+ 📎文件 + 🔌插件（占位）+ 🧩Skill + 附件 chips**）→ 输入框 → 动作行（清空/正式生成/↻/发送 或 ⏹停止）
- 整个面板根节点挂 `chat-font-zone`（**聊天字体覆盖全区**）

### 5.2 三模式（mode）

| mode | 触发 | system | 响应处理 |
|---|---|---|---|
| chat | 普通发送（phase=design） | 基础提示词 | 流式自然语言 |
| generate | [正式生成]/[重新生成全部]（ready 时 confirm） | 基础 + generate 规则 | 流式收完 → tryParseJsonObject → applyAiJson 填表；失败显示原始回复 |
| modify | 普通发送（phase=ready） | 基础 + modify 规则 + **当前表单 JSON**（基于实际内容） | 解析 → 只 patch 返回的字段 |

**注入链**：`system = systemFor(mode) + buildExtraSystem()`，后者拼「已启用的 Skill」+「附件文件内容」（每文件截 2 万字符）。

### 5.3 useChat（features/chat/useChat.ts）

- send / runFromHistory（生成用，不追加 user 消息）/ stop（AbortController）/ regenerate / clear
- 流式 delta 追加到最后一条 assistant；abort 保留已生成部分；错误替换为红色消息
- 持久化：500ms debounce，与其他 feature 按 key 合并写 chats
- `finalize` 回调：结构化模式收尾（解析+应用+替换气泡为结果摘要，原始 JSON 不入历史，避免污染后续上下文）

### 5.4 AI 请求层（ai/chat.ts）

- `chatStream({profile, model, system, messages, signal, onDelta})`
- 三 provider 请求体各自构建；温度/max_tokens 取 profile 设置（Anthropic 必带 max_tokens 默认 4096）
- **流式**：`stream:true` + SSE 解析（ai/sse.ts：openai `choices[0].delta.content`、gemini `candidates[0].content.parts`、anthropic `content_block_delta.delta.text`）
- **非流式降级**：响应 content-type 非 `text/event-stream`（服务端忽略 stream 参数）→ 按 JSON 解析全文一次性 onDelta
- 错误：401/429 附加中文提示；`extractErrorMessage` 从响应体提取真实原因且**绝不包含 API Key**

---

## 6. API 配置（SettingsPage → API 配置）

- 多 Profile：名称/类型（OpenAI Compatible、Gemini、Anthropic）/Base URL（切类型自动换默认值）/API Key（密码框+👁）/models 列表/Temperature/MaxTokens
- **每个 model 行**：输入框（~55% 宽）+ `⚡测试` 按钮（单独测试该模型，成功显示 `✓ 延迟ms` 绿色、失败红 ✗ 悬停看原因）+ × 删除；`⟳ 一键获取模型`（openai `GET /models`、gemini `/v1beta/models` 去 `models/` 前缀、anthropic `/v1/models`，追加去重）
- 模型选择值格式：`"profileId::model"`（存 activeProfileIds，兼容旧纯 profileId 值→自动映射第一个模型）

---

## 7. 主题 / 字体 / 特效系统

### 7.1 主题（9 种）

- 实现：global.css 中 `@theme` 定义暗色 token；`html.light/claude/gemini/openai/steam/battlenet/telegram/wechat` 各自覆盖 `--color-*` 变量（Tailwind v4 工具类引用这些变量，覆盖即生效）
- 常量：`ThemeId` + `THEME_LABELS`（storage/workspace.ts）；`applyThemeClass` 增删 html class
- 入口：顶部**下拉选择**（setTheme）+ **循环按钮**（toggleTheme，行为保留）+ 设置页按钮
- 配色要点：claude=#faf9f5+橙 #c96442（对齐 anthropic style.md）、steam 深蓝 #66c0f4、wechat 绿 #07c160 等

### 7.2 字体（三区独立）

- 字体文件：public/fonts/anthropic-{sans,serif}.ttf，`@font-face` 注册；中文自动回退雅黑
- `FontConfig { family: default|anthropic-sans|anthropic-serif; size; bold; italic; shadow }` × system/chat/body
- **生效机制（关键）**：workspaceContext effect 把配置写到 documentElement 的 CSS 变量（`--font-{zone}[-size/-weight/-style/-shadow]`，空值 removeProperty）
  - **系统字号 = `html { font-size: var(--font-system-size, 16px) }`** —— rem 基准，改它全界面（含 Tailwind rem 值）等比缩放
  - **chat/body 区**：非 layer 规则 `.chat-font-zone, .chat-font-zone *` 直接覆盖所有子元素（优先级恒高于 Tailwind utilities）；变量空值→invalid at computed time→unset→继承回落
- UI：设置 → 界面与字体（含实时预览）

### 7.3 等待特效（9 种）

- `LoadingEffect = "auto" | claude | opencode | gemini | openai | steam | battlenet | telegram | wechat`（`LOADING_EFFECT_LABELS`）
- `LoadingIndicator {effect, theme}`：auto 时按 `THEME_EFFECT` 映射（dark→三点、light→细环、其余各自品牌风）
- CSS 动画全在 global.css（`stcm-loader-*` / `stcm-dots` / `stcm-spin` 等）；opencode 盲文帧用 React state 轮换

---

## 8. 文件附件 / Skill / 插件

- **📎 文件**：`importTextFile([])` 任意文件 → ChatPanel state `attachments`（chips 展示可删）→ 发送/生成时注入 system；>500KB 拒绝、每文件注入截 2 万字符
- **🧩 Skill**：`workspace.skills`（id/name/content 全局库，面板内增删改）+ `activeSkills[feature]`（每聊天勾选启用）→ 注入 system
- **🔌 插件**：占位面板（规划：自定义转换器/导出增强/工具调用）——**不要假装实现了**

---

## 9. Tauri 侧

- `lib.rs` 注册 opener、dialog、fs、http 插件以及窗口效果、工作区原子保存和受限图床预览命令。
- capabilities：`http:default` + scope `https://**`/`http://**`；fs 读写文本 + mkdir/exists + scope `**`；dialog 默认
- 应用版本在 package.json、tauri.conf.json、Cargo.toml 和 Cargo.lock 的 card-maker 条目中同步。当前版本为 0.13.0。
- 打包：`bundle.targets: ["nsis"]` → `src-tauri/target/release/bundle/nsis/SillyTavern Card Maker_0.13.0_x64-setup.exe`

---

## 10. 已修复的关键 Bug（防止回归）

| Bug | 根因 | 修复 |
|---|---|---|
| 刚加的 API 配置消失 | 异步加载完成后覆盖新状态 | Provider ready 门控，加载完才渲染 |
| 两张角色卡变一样 | 旧数据无 id，`<option>` 无 value 时浏览器用文本当值→名字被当 id 查找→永远显示第一张 | 加载时补 id/去重；selectCard 拒绝非存在 id；下拉绑定 activeCard.id |
| 删除一张卡全没了 | setState updater 内嵌套另一个 setState（React 反模式）+ 空态判断过宽 | 事件处理器里算好完整状态再 set；activeCard 兜底 cards[0]；空态仅 length===0 |
| 字号设置不生效 | 大量元素带 text-* 固定字号压过 body 继承 | 系统字号挂 html rem 基准；区域用非 layer 通配规则强制覆盖 |
| 导入后旧列表被替换 | importToActive 无当前卡时 setCards([imported]) | 改为追加 |

## 11. Future Ideas（未实现，勿顺手做）

- Monaco Editor 替换 JSON 页文本区（体积大暂缓）
- 插件框架（转换器/导出模板/工具调用）
- 多作品项目管理、世界书条目拖拽排序
- API Key 系统安全存储（当前明文在本地 workspace.json，符合需求文档第一版降级方案；**任何日志/错误/AI prompt 不得输出 Key**）

## 12. 维护守则

1. 改 `sillytavern/` 任何转换逻辑 → 先加 roundtrip.mjs 断言再改，`pnpm test:converter` 必须过
2. 改 hooks / 多文件结构性代码 → 重启应用再测（别信 HMR）
3. 新增功能页接入 AI 聊天 → 实现 `ChatPanelController` 传给对应 ChatPanel 即可获得三模式
4. 新增主题 → global.css 加 `html.<id>` 块 + ThemeId/THEME_LABELS/applyThemeClass/THEME_EFFECT 四处同步
5. 涉及 workspace 新字段 → 在 Workspace 接口加可选字段 + 加载时 normalize 兜底 + 旧数据迁移路径
6. 提交前：`pnpm build`（含 tsc）零错误


## 第一阶段第二批开发记录

- 基线为远端 `main` 的 `ed050f9`，包含第一批工作区和附件修改及 Windows NSIS 工作流。
- `WorldBook.folders` 保存 `{ id, parentId, name }`。同级文件夹取此数组中的相对顺序。`WorldBookEntry.folderId` 为 `null` 时表示根目录，`displayOrder` 仅在目录内排序。缺少显示序号时按原始数组顺序排在显式排序的条目之后。复制条目沿用目录和显示位置，复制世界书重建文件夹与条目 ID。
- 原有标准导出的 UID、同优先级条目顺序和 AI 联动参考范围均依赖 `entries` 数组。组织操作只改关系和显示序号，保留该数组的语义顺序。已有转换器会丢弃次要关键词以及 0/1 以外的位置，本批补齐读取与写回，并保留世界书级未知扩展。旧版已丢失且存档中无原值的字段需由原始标准 JSON 重新导入。
- `worldbookData.ts` 兼容旧单本和多本数据，修复失效引用及循环，首次保存后清理旧单本字段。文件夹变化立即排入原工作区写队列，正文沿用原有 500ms 防抖。应用目录、标识与第一批的工作区、聊天及 API 数据共用机制保持原状。
- `indexWorldBook(book)` 提供 `entriesInFolder(id, recursive)`、`entryPath(entryId)`、`resolveSelection(folderIds, entryIds)`。文件夹和条目 ID 以单本为范围，跨范围合并时按稳定条目 ID 去重，返回原始条目数组顺序。`null` 是根目录，递归选根即为全书。目录遍历和循环修复使用迭代。
- 应用内自动及手动存档沿用现有世界书快照，恢复时走同一归一化路径。外部备份使用 `{ format: "stcm.worldbook", version: 1, book }`，恢复为独立世界书，保留书内 ID。应用内 AI 撤销只撤销 AI 对条目的变动，避免回退随后的移动或目录修改。
- 自动验证命令为 `pnpm exec tsc --noEmit`、`pnpm build`、`pnpm test:converter`、`pnpm test:workspace`、`pnpm test:worldbook`。Windows 工作流在 PR 上检出 PR head SHA。

### Windows 实机反馈修订

- Tauri 2 配置说明指出，Windows 的 HTML5 拖放需要为相应窗口设置 `dragDropEnabled: false`。本项目的原生附件和工作区路径由 `plugin-dialog` 选择并通过 `plugin-fs` 读取，源码无 Tauri 原生拖入事件订阅。主窗口拦截外部文件拖入的网页默认导航，保留内部 HTML5 拖放和手动移动。 [Tauri 窗口配置](https://v2.tauri.app/reference/config/#dragdropenabled)
- 华灯默认分支 `e5006f3` 的 `LorebookSerializer` 用 Kotlin serialization 解码 `Map<String, SillyTavernEntry>`，且要求至少有一条条目。主、次关键词均为 `List<String>`，元素 `null` 使整本书的解码失败。条目类的字段都有默认值。解码开启 `ignoreUnknownKeys`，文件名用来给书命名，标准 JSON 顶层 `name` 和数字 `uid` 可保留。华灯为导入条目另建 UUID。 [华灯解码与转换](https://github.com/MiaoWuNYA/rikkahub-sillytavern-android/blob/e5006f36cf50451c1598f922cc0eacca40b04ac6/app/src/main/java/me/rerere/rikkahub/data/export/ExportSerializer.kt#L171) · [华灯条目数据类](https://github.com/MiaoWuNYA/rikkahub-sillytavern-android/blob/e5006f36cf50451c1598f922cc0eacca40b04ac6/app/src/main/java/me/rerere/rikkahub/data/export/ExportSerializer.kt#L578)
- 主、次关键词分别存为 `keys` 与 `secondaryKeys`，旧存档中的 `extra.keysecondary`、`secondary_keys` 和 `selective` 迁移到对应字段。空值和非字符串关键词清理为有效字符串数组。完整模板默认值取自 SillyTavern `82b64a4`，标准导出校验已知字段类型，继续写回有效的触发值和未知扩展。只设置了一侧的概率控制和从 `extensions` 回退的递归控制保留缺省行为。SillyTavern 可接受小数注入顺序，华灯用 `Int` 解码。本次保留有意填写的小数以维持 SillyTavern 排序。 [SillyTavern 新条目模板](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/world-info.js#L4082)
- 条目排序复用目录内 `displayOrder` 写回逻辑。工作区按原逻辑保存显示位置，导出使用底层 `entries` 顺序。UI 支持根目录和子文件夹。
- 当前角色卡页面支持 JSON 导入与导出、PNG 导出。PNG 回归从生成文件提取 `chara` 块并验证 JSON 往返。Windows WebView2 拖放和华灯应用内导入仍需安装新版后实机确认。
- 以华灯相同版本的 Kotlin serialization 独立编译上述原始数据类和 `DefaultJson` 配置。使用合成样本复现旧版 `[null]` 的反序列化失败，并验证修正后可解码空白条目、多主关键词、独立次要关键词和自定义触发参数。
## 第一阶段第三批开发记录

### 源码核对与实现

- 基线为远端 `main` 的 `083c5e9`。实际联动由聊天面板拼装，旧上限与任务书一致。实际单条精准修改走独立请求，旧参考为前 30 条 / 120 字，目标正文经过 `trim()`。新构造保留完整原文。重新生成和编辑重发旧路径只拼接工作区，本批也加入 Skill、联动和手选参考。正式生成继续使用已发送的会话历史。
- `authoringContext.ts` 将联动、手选、精准修改参考合并。条目身份是 `[worldBookId, entryId]`，目录和单条范围复用 `indexWorldBook`。手选引用只保存 ID，当前目录的全部后代会随目录变化重新计算。直接选中的条目跟随 ID，失效 ID 跳过。文件夹部分选中状态包括显式排除的单项。
- 普通世界书聊天仍按表单条目 ID 进行结构化修改。同一表单条目被手选时，在表单条目位置提供一次全文。跨书资料、联动世界书及精准修改参考均标明仅供参考。精准修改只提交目标书与条目 ID 对应的正文变更。
- 自定义角色卡联动沿用原有简介和性格字段。完整联动还提供场景、开场白、对话示例、备选问候语和角色提示词。世界书参考提供名称、主次关键词及正文，预设参考提供非 marker Prompt 的名称、角色与正文。
- 持久化字段为 `settings.linkInjection`、会话内的 `worldBookReferences` 和工作区的 `precisionReferences`。旧存档无字段时继续使用原联动和精准修改上限，额外手动参考默认关闭。这些选择仅在应用工作区中保存，标准 JSON、编辑器备份、现有聊天历史、工作区文件、API 数据和应用标识沿用原有格式。启动时从存档恢复界面主题，用户更改设置时才写回，避免原有主题初始化覆盖同一存档内的其他设置。
- `prepareChatRequest` 统计序列化到请求的同一批文字。历史附件归到手动附件，正文历史单独分类。模型分词与框架开销是估算。最大输出未配置时按 4,096 预留，Anthropic 按请求实际的 max_tokens（包括思考预算），Gemini 加上显式思考预算。OpenAI 格式请求启用 usage，兼容端点明确拒绝该参数时降级。
- 聊天面板仅打开统计时构造下一次发送的预览。每条实际聊天请求保留当时的估算，精准修改在编辑区提供本次和上次请求统计。角色卡字段、预设 Prompt 和 JSON 工具采用统一发送预检。统计无需调用额外接口。超限确认后按原请求发送。

### 操作说明

1. 在「设置 → AI 上下文」分别设定现有联动世界书、角色卡和预设的模式。自定义模式支持独立的条数、正文、描述或性格长度，设为 0 可清空对应范围。
2. 在 AI 聊天输入区打开「世界书参考」，选择整本或手动。在手动模式可切换世界书，勾选文件夹以纳入全部后代，点击文件夹名称浏览子目录。搜索结果可以逐条勾选或全选。通过「查看已选」移除资料或用「清空选择」重选。关闭额外参考后可随时重新启用保留的选择。
3. 展开世界书条目，点「AI修改内容」设定精准修改范围。使用手动范围时点「选择参考资料」。输入要求后点「执行」。精确修改范围以当前世界书为单位保存。
4. 聊天圆形「上下文容量」按钮显示下一次发送估算，展开「上一条请求」可查看当时的分类及 API 实际用量。精准修改也有「上下文容量」。出现超限提示时，可取消并调整上下文，或确认按当前内容发送。

### Windows 实机验收

- 使用 Windows 10 或 11 的既有安装升级并重启，核对角色卡、世界书、预设、聊天历史、API 设置及工作区路径。确认旧版数据默认采用原有联动和精准修改上限。
- 切换联动完整、自定义和关闭，验证长正文、条数、角色描述与性格、预设的独立配置。重启后检查手选与精准修改范围恢复，并切换会话和编辑对象确认相互隔离。
- 用大型世界书核对多级文件夹、部分选中、搜索、禁用条目、移动和重命名、删除失效引用。验证 Windows 原生附件、长文本和工作区读取，以及世界书 HTML5 拖放、条目排序、标准 JSON、编辑器备份和华灯导入。
- 设置一个小上下文窗口，分别测试普通发送、精准修改的取消与继续。确认取消保留输入，API 拒绝时出现上下文错误。使用支持 usage 的模型验证实际输入、输出和缓存数据，同时确认其与估算独立显示。

## 第一阶段第四批开发记录

基于 `018494a`。角色卡导出数据从当前角色卡与显式勾选的世界书构造。工作区引用、AI 联动、附件、聊天、Skill、API 配置和封面存储键不进入卡数据。

### 操作

1. 打开角色卡页，使用「导入 JSON / PNG」载入旧卡，或新建角色卡。点击「导出角色卡」。
2. 选择 JSON 或 PNG，再选 V2、V3 或 PNG 的 V2/V3 双数据块。V2 是默认选项。
3. 按书名搜索并多选。使用「选择已联动」「全选」或「全选搜索结果」「清空选择」。联动选择需要主动点击。
4. 导入含内嵌书的角色卡时默认提取并关联可编辑版本，也可取消提取。角色卡页面可查看原书、补提取或跳转编辑。导出默认使用关联编辑版，界面显示原有、编辑版、另选及最终条目数。
5. PNG 支持预览导入原图、选择或更换本地 PNG/JPG/JPEG/WebP，以及清除封面选择后用文字封面。导出在新文件中写入，Windows 已存在的文件不会被覆盖。导入封面在 IndexedDB 中按内容键保存。仅迁移 `workspace.json` 不会迁移图片字节。自定义封面选择作用于当前导出，源图文件保持原样。

### 格式与转换

| 项目 | 映射及限制 |
| --- | --- |
| 容器 | JSON 导出带正确 `spec` 和 `spec_version`，V2 保留根级兼容副本。PNG 使用 UTF-8 JSON → Base64 → `tEXt`。V2 写 `chara`，V3 写 `ccv3`。双块共用最终内嵌书，V2 的作者说明附有兼容提示。读双块时选有效 V3，内容损坏时可以回退到可读的 `chara`。 |
| V3 数据 | 保留 `group_only_greetings`、昵称、资源引用、多语言说明、来源和已有时间戳。V3 补齐必填的群聊开场数组以及世界书条目的 `use_regex`。V2 将 V3 专有字段存入 `stcm/ccv3_fields`，供再次导入恢复。只认识 V2 的客户端可能忽略这些字段。 |
| 条目 | 主次关键词分别进入 `keys` 和 `secondary_keys`，保留名称和备注、原文、常驻、选择性触发与空白条目。`disable` 取反后进入 `enabled`。`order` 写入 `insertion_order`。`priority` 若存在则独立保留。编辑器目录和显示次序没有参与注入排序。 |
| 注入与触发 | 基本位置使用 `before_char` / `after_char`。SillyTavern 的实际数字位置（包括作者注释、深度、示例及 Outlet）写入 `extensions.position`。深度、角色、选择逻辑、概率及开关、递归、条目扫描深度、全词匹配、分组权重、计分和覆盖、持续/冷却/延迟等写入 SillyTavern 或华灯读取的扩展名。独立书中没有标准对等字段的数据在来源扩展中保留。只识别规范字段的客户端可能忽略高级设置。斜线正则保持关键词原值，其他客户端是否执行取决于各自的匹配实现。 |
| 合并 | 先使用原内嵌书，再按工作区列表顺序追加所选书。替换时由所选列表第一本提供书级设置。每个来源只封装一次，不用标题或正文去重。保留可用数字 ID，冲突或无法兼容的 ID 分配数字并归档原值。后续书中的跨书重名分组获得独立名称。冲突的书级扫描深度、预算、递归开关以及其他书级数据存于来源扩展，运行时沿用第一来源的值或缺省值。合并会提示差异。 |
| PNG 底图 | PNG/APNG 原图直接复制有效图像数据块，包括像素、尺寸、透明通道和非角色卡图像元数据。清除原有 `chara` 和 `ccv3` 文本块，再写本次角色卡。JPEG/WebP 经 WebView 解码，并按原解码尺寸转换为 PNG。动态 WebP 使用首帧。复用原图可保留角色显式引用且原图中存在的 `__asset:` 资源块。更换封面或导出 JSON 后，引用仍在，原图中的二进制资源不可用。 |

华灯当前角色卡导入器读取 V2/V3 JSON 和 PNG，双块优先读取 `ccv3`。其内嵌书导入分支会将条目初始设为关闭，保留文件里写出的 `enabled` 值供其他客户端使用。华灯只用整数读取注入顺序，小数会按该客户端的优先级回退。SillyTavern 与华灯的内嵌书转换依赖客户端世界书设置，代码中的书级扫描深度、预算和递归独立配置在这两端可能不参与运行。 [Character Card V2](https://github.com/malfoyslastname/character-card-spec-v2/blob/main/spec_v2.md) · [Character Card V3](https://github.com/kwaroran/character-card-spec-v3/blob/main/SPEC_V3.md) · [SillyTavern PNG](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/src/character-card-parser.js) · [SillyTavern 内嵌书](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/world-info.js#L5617) · [华灯角色导入](https://github.com/MiaoWuNYA/rikkahub-sillytavern-android/blob/e5006f36cf50451c1598f922cc0eacca40b04ac6/app/src/main/java/me/rerere/rikkahub/ui/pages/assistant/detail/AssistantImporter.kt#L751) · [华灯 PNG](https://github.com/MiaoWuNYA/rikkahub-sillytavern-android/blob/e5006f36cf50451c1598f922cc0eacca40b04ac6/app/src/main/java/me/rerere/rikkahub/utils/ImageUtils.kt#L298)

### 本地 API 和上下文容量

- OpenAI Compatible 在服务无需认证时可留空 Key。环回地址可以只填 `http://localhost:11434` 或 `http://127.0.0.1:端口`，应用会补上 `/v1`。局域网或其他自定义地址保留填写的服务路径。可以拉取模型列表，也可手填模型。只在服务明确拒绝可选的流式计量或思考强度参数时重试。
- 在「设置 → API 配置」的模型行填写上下文窗口。留空使用 Profile 的默认窗口，仍为空则估算用 128,000。Max Tokens 独立决定输出上限与预留。普通聊天和精准修改发送前按已选模型预检，超限可取消或确认，不截断原文。
- 已用无密钥本地 HTTP 模拟验证。本次没有原报告的服务端名称、版本、完整 Base URL、模型名和实际报错，仍需在原服务重测。如果仍失败，提供上述信息及 HTTP 状态或去除密钥后的响应片段。原生 HTTP 权限与 TLS 校验沿用现有配置。

### 测试与实机验收

自动化运行 `pnpm exec tsc --noEmit`、`pnpm build`、前三批回归、`pnpm test:character-export` 和 `pnpm test:character-cover`。封面浏览器测试使用合成图，校验 JPEG、透明 WebP、重新加载后复用导入封面和双块内嵌书。可通过 `CHROMIUM_BIN` 指定 Chromium 或 Chrome 的可执行文件。Windows Artifact 由同一 PR 对应的 Windows x64 NSIS 工作流生成。

另外用合成样本执行了 SillyTavern `82b64a4` 的 PNG 读取器和内嵌书转换函数，以及华灯 `e5006f3` 的 Kotlin PNG 读取器与内嵌书解析函数。两个解析器均通过了 V2/V3 JSON 和三种 PNG 的对应路径验证。原生客户端中的触发与界面仍按以下清单确认。

- 用 PR 最新提交的 NSIS 安装包在 Windows 10/11 升级。确认旧存档、API、附件、工作区目录、嵌套世界书、联动及精准修改仍可使用。
- 导入合成 V2/V3 JSON 及三种 PNG。关闭并重新打开应用，确认编辑后仍可复用原图和原内嵌书。用中文及含空格路径验证原生文件选择、另存和保护已有文件。
- 选择透明 PNG、JPG/JPEG、透明 WebP，预览、更换、清除。确认导出图的尺寸、透明度、画面和当前卡块。用自带旧角色卡元数据的 PNG 检查只读到当前卡。
- 分别用 SillyTavern 和华灯导入五种组合。验证无新增书、单书、多书、原书保留/合并/替换，以及空白与关闭条目。华灯中按需启用，核对主次关键词、触发、位置、概率、分组、递归、持续/冷却/延迟。核对两个客户端使用各自全局世界书设置时的行为。
- 用原报告的本地 API 重新测试拉取模型、手动模型、连接和聊天。选较小的模型窗口并附上足量的资料，验证普通聊天和精准修改都在发送前提示，取消与继续均正确执行。

### Windows 实机反馈后的补充修复

- 角色卡导入后确认对话框默认勾选「提取并关联」。确认后新建工作区世界书、记录角色卡和书之间的来源 ID，同时建立 AI 联动。取消勾选则只留原内嵌数据。已导入旧卡可在角色卡页面使用「提取并关联」。同名独立书保留，原卡的旧编辑版即使丢失关联也保留在世界书工作区。
- 角色卡页面显示原书名称与条目数，能查看原始内嵌 JSON 和跳转关联编辑版。可通过联动面板调整 AI 参考。已提取的编辑版仍作为导出来源，AI 联动开关与来源关联分别记录。若编辑版被删除，角色卡回退到原书，可重新提取。
- 卡内原始 `character_book` 保留作来源。提取后的条目带原始索引，重新封装时将用户修改应用到对应条目并保留未知字段。导出按书的内部 ID 处理同源关系。默认写关联编辑版，原版合并模式取原书。重复选择该来源时只封装一次。不同来源书即使书名或正文相同，也分别保留。
- 角色卡和世界书页使用「批量导出」勾选或全选。角色卡可分别选择 JSON 与 PNG 版本，在「逐卡确认封装世界书」调整来源，也可点击「按联动选择世界书」。PNG 优先使用导入的持久化封面，找不到或读取失败时使用文字封面。自定义封面仍通过单卡导出选择。
- Windows 中为整批选一次文件夹。每本世界书写独立 SillyTavern 标准 JSON，每张角色卡写选中的一个或两个格式。同批重名按序号区分。目标已存在时跳过，文件写入使用独占创建。结果逐个显示文件名、状态及原因。浏览器预览可调整导出选项，统一文件夹写入使用桌面应用。
- 回归使用合成卡验证 V2/V3 导入、双块 PNG、旧卡补提取、工作区重载、更新后再封装和来源去重。在临时目录验证重名选项、既有文件和写入冲突的保护。使用 Windows 安装包复验导入勾选与取消、补提取、跳转、重启、编辑、原书和编辑版模式。分别批量导出两张卡及两本书，在目标文件夹已有同名文件的情况下核对结果和原文件。原报告本地模型问题按反馈暂缓。

## 第一阶段补充修复 · AI 世界书增量创作

基于 PR #4 合并后的 `4085043`。用合成存档复现了旧版发送路径。在已有条目的书中发送「在下层新增两条」，请求进入只接受既有 ID 的修改协议。请求包含真实条目 ID，但没有目录路径和条目归属。模拟模型返回两个虚构 UUID 后，程序报告找不到 ID，原条目保持完整。由此确认旧协议无法在这一路径同时新增和修改。用户实机所用的模型回复与完整会话未提供。

### 操作与设置

- 世界书聊天可切换「讨论设定」和「提出增量操作」。空书默认讨论，已有条目的书默认增量。输入需求后可直接点「生成操作计划」，也可用增量模式的「发送」。已有草稿和附件会随计划请求提交。重试和编辑重发按当前聊天模式运行。
- 在「创作选项」设置「AI 自动分类」「指定文件夹」或「放入根目录」。自动分类默认可使用已有文件夹。勾选「允许 AI 提议创建文件夹」后才允许新建目录。指定目录失效时，相关新增操作会报告失败。
- 增量请求单独携带本书 ID、目录 ID、父级和完整路径，以及当前条目 ID、名称和目录归属。正文可用每条最多 2,000 字符、仅手选或本书全文。手选和自动联动仍按之前的范围及去重规则运行。其他书继续作为只读参考。
- 收到结果后先显示逐项计划，含目标、路径、字段改动和失败原因。可确认应用有效项或放弃计划。删除条目和目录时列出影响并要求额外确认。整批目录调整也需要预览后确认。应用前如果书已改变，重新校验并等待再次确认。
- 「撤销 AI 修改」按组撤消。只有当前仍与 AI 修改结果一致的字段才回滚，新增文件夹在仍被后续手改使用时会留下。导入替换、删除整书或恢复存档前的 AI 操作不会套用到新版本。精准编辑入口继续只写指定条目的正文。

### 协议与回归

`{"bookId":"当前世界书真实 ID","operations":[...]}` 支持 `create_entry`、`update_entry`、`create_folder`、`move_entry`、`rename_folder`、`delete_entry`、`delete_folder`。新条目和目录由程序分配真实 ID。已有目标的 `id` 必须出现在本次发送时的清单里，且仍存在于请求绑定的书。目录字段可用真实 ID、`null` 或 `{"tempId":"同组已创建目录"}`。每组按顺序执行，先创建父目录，避免形成循环。旧 `entries` 回复中，无 ID 的条目按新增校验，声明 ID 的条目按修改校验。无效 ID 只报告失败。操作记录与文件夹不写入标准世界书 JSON。

执行 `pnpm test:worldbook-ai` 核对混合操作、同名资源、目录设置、会话过期 ID、跨书限制、撤销、参考去重及标准文件。Windows 实机可用任一配置好的模型，从空书和已分类的书分别提出增量请求，核对计划、文件夹归属、失败项目、删除确认与撤销，再执行单条精准修改与标准 JSON 导出。

## 第二阶段 2.1 · 正则资源库与角色卡封装

基于第一阶段补充修复合并后的 `5427dac`。正则页可新建、编辑、测试、分类、批量管理和导入导出。正则替换内容与测试结果以纯文本展示。

### 文件与字段

| SillyTavern 字段 | 类型与用法 |
|---|---|
| `id` | 脚本 ID 字符串。保留导入值，缺失时生成。独立复制生成新脚本 ID。 |
| `scriptName`、`findRegex`、`replaceString` | 名称、查找表达式、替换文本。查找和替换默认空白。支持普通表达式和 `/pattern/flags`。 |
| `trimStrings` | 字符串数组。对替换模板引用的各匹配或捕获值按顺序移除字面文本，默认 `[]`。 |
| `placement` | 位置数组。数字 `1` 用户输入、`2` AI 输出、`3` 斜杠命令、`5` 世界信息、`6` 推理。新建默认 `[1]`。导入缺字段时使用空数组，遗留的 `0`、`4` 及未知枚举仍保存。 |
| `disabled`、`markdownOnly`、`promptOnly`、`runOnEdit` | 独立布尔值，默认均为 `false`。SillyTavern 在两层选项均关时走普通消息路径，均开时在显示和提示词路径分别应用。 |
| `substituteRegex` | `0` 原样，`1` 替换宏，`2` 替换并转义宏值，默认 `0`。保留未知值。 |
| `minDepth`、`maxDepth` | 可空整数，默认 `null`，包含范围端点。SillyTavern 忽略小于 `-1` 的最小深度和小于 `0` 的最大深度。 |

独立 JSON 为单个脚本对象或有序脚本数组，未知字段随脚本保留。客户端导入时可重新分配脚本 ID。版本化的 `stcm.regex-library` 备份包含编辑器的文件夹、资源 ID、组、顺序和样本。恢复时按 ID 使用备份版本和顺序，并保留库中备份外的资源。批量另存沿用工作区的同名保护和逐文件报告。

卡内使用 SillyTavern 扩展约定 `data.extensions.regex_scripts`。五种卡输出共用封装流程，双块 PNG 写入相同脚本。导入默认从原内嵌索引建立可编辑资源，取消提取可只保留原数据，旧卡可补提取。导出默认取已关联的编辑版。同一资源 ID 只加入一次，同名独立资源分别保留。删除编辑版后，关联队列里的原内嵌槽位可回退。导出可保留原件、合并、仅封装选择队列或去掉正则，原内嵌数据仍保存在工作区。

### 关联与后续接口

- `RegexResource.id` 是工作区身份。`RegexScript.id` 是交换文件中的身份。文件夹只组织显示。库、组和角色卡的顺序各自维护。
- `RegexGroup.scriptIds` 有序引用资源。「动态引用组」保存组的稳定 ID，并读取当前组名、成员及顺序。「展开并逐条关联」按当时的顺序保存各脚本的稳定 ID，之后仅同步已选脚本的修改。「创建独立副本并关联」会分配新的工作区资源和客户端脚本 ID。
- `CharacterCard.regexAssociations` 依序保存组与脚本，可以混合重排。`resolveRegexAssociations` 按组内当前顺序展开，同一工作区脚本 ID 保留首次出现的位置。同名或同内容的独立资源分别导出。组成员改动、重排和删除会提示受影响的角色卡。失效引用在队列标记，可单独移除。默认导出数量、JSON 预览、单卡和批量封装共用解析逻辑。已写出的文件保留导出当时的内容。
- 工作区加载时按原顺序将旧 `regexIds` 迁移成逐条共享引用。空列表和未设置字段保留各自含义。`embeddedRegexIds` 继续记录原脚本槽位，提取来源凭稳定 ID 校验，已提取脚本经多条路径封装时只保留一份。直接关联的已提取资源失效时，默认封装可回退至原槽位。
- 角色卡页的「关联世界书」列出全部 AI 联动书和经过来源验证的内嵌书编辑版，提供书名、条目数、查看 JSON、前往编辑和管理联动。原内嵌书可在同一面板单独查看或提取。普通世界书的 AI 联动由 `Workspace.links` 保存，若要写入卡文件，在导出窗口单独选择。内嵌书编辑版沿用默认封装。
- `regexData.ts` 提供按稳定 ID 读取、更新与备份能力。`RegexRelatedTarget` 支持描述指定世界书条目、角色卡字段、输出格式及捕获绑定。`RegexSample` 与 `RegexTestResult` 定义保存样本及运行结果的结构。

### 测试器与兼容边界

测试使用 Web Worker 和原生 JavaScript 正则引擎，默认超时 1,500 毫秒，可调整。超时或取消后终止本次 Worker。结果包含完整文本、UTF-16 匹配范围和捕获组。替换支持 `{{match}}`、`$0`、`$1` 和 `$<name>`，裁剪作用于引用的匹配文本。模拟宏仅使用填写的文本映射，未知宏保留并提示。直接测试可检查空样本，消息模拟使用 SillyTavern 的消息条件。Flags 根据当前 WebView 严格校验，SillyTavern 的历史分隔符和无效 flags 回退可能产生差异。

华灯 `e5006f3` 的角色卡原生导入路径会将同时开启的 `markdownOnly` 和 `promptOnly` 映射为仅提示词，主要映射用户输入与 AI 输出，会把空 `placement` 扩成这两个范围，并使用本地深度值。此路径的 `AssistantRegex` 转换未携带裁剪、查找宏模式及编辑时运行选项。制卡器保存并导出这些标准字段，客户端生效方式取决于实际版本和兼容运行路径。 [SillyTavern 正则文档](https://docs.sillytavern.app/extensions/regex/) · [SillyTavern 执行与位置](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/extensions/regex/engine.js#L281-L469) · [华灯角色卡提取](https://github.com/MiaoWuNYA/rikkahub-sillytavern-android/blob/e5006f36cf50451c1598f922cc0eacca40b04ac6/app/src/main/java/me/rerere/rikkahub/ui/pages/assistant/detail/AssistantImporter.kt#L1205-L1219) · [华灯字段映射](https://github.com/MiaoWuNYA/rikkahub-sillytavern-android/blob/e5006f36cf50451c1598f922cc0eacca40b04ac6/app/src/main/java/me/rerere/rikkahub/data/export/ExportSerializer.kt#L494-L548)

### 人工验收清单

1. 用 PR 对应的 Windows x64 NSIS 包升级。建立嵌套目录及两个共享脚本的组，拖拽目录和条目，验证执行顺序独立。保存样本，重启，再验证备份恢复。
2. 导入单对象及数组，批量另存同名脚本，并检查已有文件保护。用超过 400,000 字符的合成替换内容测试编辑、撤销、查找、复制和完整输出。
3. 测试编号、命名和空捕获、裁剪与模拟宏，以及来源、深度和编辑条件。运行超时样本后测试正常样本。
4. 两张卡共享脚本，另一张用独立副本。修改共享脚本并检查影响提示。删除提取资源后确认回退，测试补提取及移除关联。
5. 导入及导出 V2/V3 JSON、V2/V3 PNG 和双块 PNG。依次检查默认提取、取消、旧卡补提取及编辑后封装，测试保留/合并/替换/无正则和批量导出。核对顺序、封面、世界书及其他扩展。
6. 在实际安装的 SillyTavern 和华灯中验证两层的四种组合、深度为零、宏和裁剪。用 Windows 安装版回归世界书增量、精准修改、AI 联动和 Skill 导入。
7. 两张卡动态引用同一组，另一张展开逐条关联，另建独立副本。改组名、增删和重排成员，检查影响卡片提示及各卡默认导出数量。混合多个组与独立脚本，并让同一脚本经不同路径进入，确认最终顺序只保留首次出现。删除组及脚本，检查失效提示、移除和原内嵌回退。重启后检查旧卡的逐条顺序和新卡的动态引用。
8. 自建角色卡，分别联动一本及多本世界书。检查每行书名和条目数，打开查看并跳转到该书。导出预览先保持默认，再显式选择联动书核对差异。导入带内嵌书的卡，分别检查原始数据、提取后的编辑版和另外联动的书。

自动回归使用 `pnpm test:regex` 和 `pnpm test:regex-browser`。后者在 Chromium 中实际终止 Worker 并验证恢复。完整客户端的交互与执行需要按清单实机验收。

## 第二阶段 2.2 · AI 正则创作与测试工作台

2.2 基于 `main` 的 `b7815a6`，已包含 PR #6 及动态组与关联世界书补修。正则页可在「正则编辑」「测试工作台」间切换，按需打开「AI 创作」。角色卡的「测试角色卡正则」按该卡的默认封装路径打开连续执行。应用标识、存档位置和原有标准格式沿用 2.1。

### 数据与操作

- 工作区新增可选 `regexTemplates` 与 `regexWorkbench`。旧存档分别回退到空模板库和默认工作台。模板记录保存 ID、名称、分类、原文、说明、可选模拟参数和时间戳。工作台保存原文、模板及正则 ID、模式、组队顺序、对比方案、模拟参数、当前预览类型、布局、背景和宽度。Worker 结果与渲染后的 HTML 只保存在本次会话内。重启后可从保存的配置重新运行。
- 公共模板以工作区级资源管理。选择模板会载入原文及可选参数。测试输入可独立编辑，覆盖或另存都有显式入口。模板库可导出带最近工作台配置的版本 1 JSON 备份，按 ID 恢复。2.1 的正则库备份继续独立可用。专属样本以原文快照保存，可选保留匹配次数和命名捕获预期。标准正则 JSON 与 V2/V3 JSON、PNG 和双块 PNG 都只封装原有标准数据。
- AI 使用原 ChatPanel、同一模型配置与提供商、Skill、附件、工作区文件、估算预算和会话持久化。世界书可整本、递归目录或逐条选取。正则参考支持全量、手选、自定义长度和关闭，覆盖正则、组、模板、专属样本、整张角色卡及指定字段。测试诊断可选择摘要或完整输入与输出。完整参考保留用户选择的原文。
- AI 用结构化 `operations` 和 `samples` 提议改动。现存资源按工作区稳定 ID 定位，新文件夹、正则与组可用同计划临时引用。确认前执行字段检查、正则语法检查和样本测试。含模拟宏的表达式以填入宏值后的测试为准。非法操作会阻止整批写入。请求期间若正则库变化，应用时要求重新生成。局部修改使用唯一的字面锚点，或用户明确选择的 UTF-16 区间。审核中可展开修改前后内容。
- 共享改动显示受影响角色卡和组。只修改正则字段的计划可改为保存独立副本。删除、批量移动、共享影响和样本失败需显式确认。AI 撤销回滚最近已确认的正则库批次。若后续手工编辑过库，或角色卡已引用此次新增资源，撤销会停止并说明原因。单独保存的公共模板可在模板库管理。
- 审核使用现有专属样本、AI 提议样本，以及可选的当前工作台原文。可从失败项继续讨论，选择完整测试结果或摘要，并从同一条原样本复测。已有样本的预期保留。样本提议可保存成专属快照与公共模板。

### 模拟与预览

- 单条测试和连续执行使用 2.1 的原生 RegExp、捕获及宏处理。进阶工作台可为多条正则、正则组或角色卡调整临时次序。组及角色卡的展开和首次出现去重直接调用封装逻辑。对比方案各自接收相同原文。报告展开每层的执行顺序、输入、捕获、输出、跳过原因及错误。执行错误保留当前文本后继续下一步，报告标记错误。
- 普通消息阶段处理两种 only 均未开启的脚本。显示和提示词阶段分别从普通消息结果出发。双开脚本在两条分支分别执行。模拟消息来源、深度、编辑门槛、禁用状态以及显式提供的宏；直接测试绕过应用条件。SillyTavern 的真实聊天深度计算、客户端内置宏、全局脚本与实际提示词拼装仍由客户端处理。华灯原生导入两种 only 双开时偏向提示词、空 placement 的映射及选项保留范围见 2.1 记录。工作台采用 SillyTavern 语义。 [SillyTavern 正则文档](https://docs.sillytavern.app/extensions/regex/) · [SillyTavern 正则执行](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/extensions/regex/engine.js#L336-L437) · [华灯字段映射](https://github.com/MiaoWuNYA/rikkahub-sillytavern-android/blob/e5006f36cf50451c1598f922cc0eacca40b04ac6/app/src/main/java/me/rerere/rikkahub/data/export/ExportSerializer.kt#L494-L548)
- 替换源码可查找和复制。玩家视图用 Markdown Worker 构造正文、HTML 围栏和 CSS 围栏，再从惰性 DOM 清理并装入无权限标志的沙箱 iframe。iframe 使用独立不透明来源，禁止脚本、表单、弹窗、顶层导航和嵌套框架。内容安全策略默认拒绝资源，只允许内联样式和 data 图片。HTML 图片的 `src` 仅允许内联 raster data URI。外链、事件属性和嵌入容器会在清理时删除。Tauri 能力与主窗口配置沿用现有范围。样式留在预览 iframe 里。依赖任意脚本、外部资源、酒馆助手、MVU、EJS 的效果需要在原客户端验证。
- 每个正则步骤使用独立可取消 Worker，跳过条件在工作台预先判定。对比最多同时执行两个方案，报告只创建当前展示布局需要的预览。切到源码、AI 视图或其他页时释放预览 iframe 与待处理的 Markdown Worker。运行及预览都保留完整大文本。

### 验证和性能

Debian 13 Cloud（3 vCPU，Xeon Platinum 8573C）、Node 24、Chromium 156 无头环境已跑原有回归及新增单元与界面套件。三方案含 430,546 字符、10,500 节点的合成替换模板，观察到完整源码约 0.22–0.27 秒可读，三份预览约 0.52–0.68 秒装载文档。重复切换三轮，离开玩家视图时 iframe 数回到零，测试资源请求计数为零。生产构建在浏览器中核对了模拟手机和桌面的 CSS 媒体查询及实际计算样式。另用 1,140,011 字符、30,000 节点的合成替换模板，执行至可见渲染约 1.46 秒。上述为 Cloud 自动化观测值，复杂 CSS、设备与 WebView2 性能还需实机复核。

Windows x64 NSIS 随 PR 的 Windows 工作流构建。Windows 安装、真实模型和实际 SillyTavern / 华灯验证按下文执行。

### 实机验收

1. 安装 PR 对应的 Windows x64 NSIS，打开现有工作区并回归世界书增量创作、角色卡主页面、动态组与标准卡导出。
2. 保存一段原文为公共模板。用它分别测试三个美化方案，修改临时原文，验证原模板稳定。调整手机/桌面宽度、深浅背景与布局，切换模块并重启后恢复测试。
3. 在角色卡发起连续测试，核对顺序与默认导出一致。用合成 HTML/CSS 查看多个渲染块，再用约 42 万字符的大型合成模板检查源码、切换与取消响应。验证客户端显示、AI 视图、深度与双 only 组合。
4. 配置真实模型，从空目录要求一次生成正则、目录和组。引用角色字段和世界书条目，验证它们只参与上下文。选择一小段大型替换模板，要求只改字体或颜色，审核前后文本并检查查找表达式保持原值。
5. 生成正反、边界样本，故意保留一个错误结果。查看失败详情，反馈给 AI，检查修复后使用原样本复测。对共享脚本查看关联影响、选择独立副本，确认并验证撤销。

## 第二阶段 2.3 · 跨模块协同创作与输出协议

基线为 main 的 65924d1，包含已合并的 PR #7。工作区增加「输出协议」页。原角色卡、世界书和正则创作入口仍可单独使用。

### 协议及引用

- 工作区的 outputProtocols 以 schemaVersion 区分数据结构，以 revision 记录每次协议修订。协议和字段各有编辑器分配的稳定 ID，字段数组的顺序即输出顺序。机器标识、标准输出名和玩家显示名分别编辑。字段保存别名、类型、必需状态、空值许可、长度或值域、枚举、说明和示例。字段值来源、更新规则和类型化初始值供后续变量模块读取。
- 结构化标签使用每行一个成对标签，带标签文本在每行用冒号分隔字段名和值。两种格式均使用独立行上的成对外层标签、严格字段顺序和单行字段值。输出默认采用标准名称。兼容模式只识别该协议的外层块和已登记别名，可接受 LF 与 CRLF；正文里的同名单行不会被生成的识别式命中。数字支持有限十进制，布尔为 true 或 false，字段值里的 &、<、> 和引号用 XML 实体。别名中的 XML 标签名也须有效。旧资源没有协议时沿用原执行与导出。
- 每个世界书条目可选多份协议，每份协议可供多个条目使用。关联后可预览规则并明确追加到正文。后续编辑可用现有精准工具或协同计划中的锚点操作。关联 ID 不参与世界书标准导出，明确写入正文的规则会正常导出。
- 正则保存协议与稳定字段 ID 的捕获映射，支持编号和命名组。正则组保存适用协议，原有成员与动态排序沿用 2.1。生成识别式可保留别名，捕获编号按协议字段顺序。既有脚本可以单独编辑映射。修改协议的匹配约定或删除字段时展示关联世界书条目、正则、组和角色卡。失效引用可查看或移除。
- 角色卡的「关联世界书」保留 AI 联动与原内嵌书管理。「RP 设计关联」显示协议及配套世界书、正则组和独立正则。「角色卡正则」管理执行/封装队列，实际封装按原导出对话框的选择计算和去重。建立 RP 设计关联不会更改导出选择。世界书与正则的编辑器备份可保留各自的引用和映射，恢复到另一工作区时需要有对应协议。

### 协同创作与测试

1. 打开「输出协议 → 协同参考与编辑范围」。勾选要发送的协议、目录、条目、正则、组、角色卡或字段、模板及专属样本。勾选「可编辑」授权模型提议指定既有资源的改动。选中目录只授权在该书创建条目，修改现有条目需手选该条目。组引用只提供所选组的信息，如需修改成员脚本须选中对应脚本。其他关联资源不会自动提供正文。工作台实测可发送摘要或全文。会话、模型、附件、工作区文件和上下文预检复用 ChatPanel。
2. 输入跨模块创作要求并点击「生成协同计划」。计划可通过临时 ID 引用同批新增的协议、世界书、条目、正则或组。对既有世界书正文和角色字段使用可定位锚点，对既有世界书也可显式追加规则。审核逐模块勾选，展开字段可看完整修改前后值。共享、删除、原匹配表达式待复核和预检失败均显示在审核中。
3. 点击「预检协议正则及保留样本」可用同一个 Worker 运行标准、别名、缺失字段和错误格式案例，并用原专属样本的预期复测。应用时按请求的稳定 ID 与待审核快照检查变化。任何无效操作或请求后资源冲突会阻止整批应用。确认后一起写入工作区，拒绝无资源变更。当前会话可整批撤销，后续工作区资源或关联变化会阻止自动覆盖。Windows 将工作区快照写到同目录临时文件，再用文件替换提交。保存失败会保留内存中的完整批次并提供重试。
4. 在协议页或正则工作台生成标准、缺必需字段、错误外层标签或旧别名原文。工作台复用公共模板、真实 Worker、单条/连续/对比和源码、玩家、AI 视图。测试报告检查格式、字段顺序、类型、约束和所选层实际捕获。正负预期独立，测试失败不会改写预期。按需保存测试原文到公共模板。一个阶段的多条正则可以共同提供字段捕获，报告按实际执行顺序检查。

### Windows 实机验收清单

1. 在 Windows 10/11 x64 安装本 PR 对应 NSIS 并升级打开旧工作区。检查原有目录、顺序、角色卡、共享组、模板和会话，关闭再打开确认快照恢复。
2. 创建状态栏协议，加入时间、地点、等级、状态四个字段。设置等级为必需数字并限制范围。先试标签格式，再新建带标签文本协议。在文本协议中登记「序列」为「等级」别名。记录字段 ID，改玩家显示名、移动顺序、重启后再查看。
3. 将协议和另一份协议关联到一条世界书，预览规则并追加。确认原正文和外部扩展保留。再用相同协议关联第二个条目，删除字段时核对两条世界书、引用的正则组和角色卡。
4. 用真实模型在「输出协议」同时参考一条规则、角色卡字段、正则及公共模板和测试结果。要求从空协议创建档案风格状态栏。逐模块看新协议、世界书规则、标准脚本、组和角色卡设计关联，先拒绝一次，再生成、预检并确认一次，随后执行整批撤销。
5. 要求将「序列」统一为「等级」并兼容旧卡。核对输出名、世界书局部规则、识别式与静态美化显示文字皆同步；模型生成期间切到世界书手改原条目，检查计划拒绝覆盖并重新生成。
6. 在工作台分别跑标准、别名、缺字段和错误格式。再手工输入越界数字、乱序及正文里的「等级」字样，检查捕获和预期。测试两条脚本或动态组的连续执行，切换手机/桌面玩家视图与 AI 视图，并保存样本到公共模板后复测。
7. 给两张卡关联同一组，复核共享影响及默认封装内容。仅建立 RP 设计关系时不要选中额外封装。手动选择相关书和组后，导出 V2/V3 JSON 和 PNG，检查原内嵌资源、动态引用和首次出现去重。
8. 将文件导入 SillyTavern 和华灯，在真实聊天触发世界书并验证显示层及 AI 层。华灯的宏兼容仍由客户端行为决定。通用协议内没有写入华灯特有的简写。外来 JavaScript、MVU、EJS 和酒馆助手运行时沿用原有边界。

自动回归命令为 pnpm test:output-protocol 和 pnpm test:output-protocol-browser。Windows 工作流在产出 NSIS 前运行上述两套测试及全部既有回归。

## 第二阶段 2.4 维护与验收记录

- 预设用顶层 `extensions.regex_scripts`。提取记录来源预设和内嵌索引，脚本资源与角色卡来源独立。保留原扩展，以便导出原件。关联与测试共用解组、去重及执行顺序。合并导出以最新脚本替换已提取的原槽位。
- SillyTavern `82b64a4` 从当前预设的扩展字段读取预设级数组，执行取决于客户端是否允许此预设的正则。华灯 `e5006f3` 的 JSON 预设导入同样读取该数组，但将它归入本地 `PRESET` 分组。同名更新分组成员，新组的总开关默认关闭。原生转换主要映射用户输入和 AI 输出，空位置会映射到这两者。同时启用两种 only 时优先提示词，深度空值映射为 0。转换不保留脚本 ID、`trimStrings`、`substituteRegex` 或 `runOnEdit`。华灯 `SpresetParse` 中的 `regexes` 和 `regexScripts` 等键用于读取启用绑定信息，制卡器保留该数据。 [SillyTavern 预设正则读取](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/extensions/regex/engine.js#L109-L155) · [华灯预设正则提取](https://github.com/MiaoWuNYA/rikkahub-sillytavern-android/blob/e5006f36cf50451c1598f922cc0eacca40b04ac6/app/src/main/java/me/rerere/rikkahub/data/export/ExportSerializer.kt#L493-L552) · [华灯预设分组写入](https://github.com/MiaoWuNYA/rikkahub-sillytavern-android/blob/e5006f36cf50451c1598f922cc0eacca40b04ac6/app/src/main/java/me/rerere/rikkahub/data/st/preset/StPresetBundleCompat.kt#L60-L88)
- 会话引用保存在创作会话中。额外授权在只读草稿上收集，验证所有操作后才可发起授权。新增授权会重新校验。未发送正文时，由用户选择授权读取并重新生成。实际提交仍经过差异审核和工作区比较。
- 模拟对话记录存于独立的工作区字段。处理管线复用正则 Worker、消息层及提示词层管线和隔离的玩家预览。手动规则注入和发送上下文可在单轮中核对。测试使用合成资源，已有正式资源仅在用户确认协同计划后修改。

验收时运行 `pnpm test:phase-24`、`pnpm test:phase-24-browser` 和现有回归。可给浏览器测试设置 `STCM_TEST_LOCAL_MODEL` 指向本地 OpenAI Compatible 测试端点，由本地模型执行模拟请求。Windows 运行产物名称为 `SillyTavern-Card-Maker-Windows-x64`。安装后分别在 SillyTavern 与华灯导入保留、合并、替换三个文件，核对启用、顺序及客户端映射，再复测规范、漏项、陌生字段和多条私信。

## 第四阶段 4.1 维护与验收

- `src/storage/workspacePersistence.ts` 维护共享工作区的读状态、暂存快照、串行写入、真实成功结果与重试。API 调用方检查 `{ ok, error }`。对共享映射传入读取最新暂存值的函数，避免两个调用方以旧值互相覆盖。`WorkspaceGate` 在读取损坏和未知版本时阻止旧 Provider 启动。
- `src-tauri/src/workspace_storage.rs` 按应用数据目录解析路径，使用文件锁与期望 SHA‑256 判定外部更新。同步临时文件后同目录替换，旧格式迁移及恢复可先写原件恢复点。浏览器沿用 localStorage，同源写用 Web Locks 或 IndexedDB 小事务协调。
- `src/features/art/storage.ts` 管理 `stcm.art` 的目录和哈希寻址内容，同一 IndexedDB 事务维护目录世代、恢复点与可达 Blob。`model.ts` 提供跟随/固定引用、反查、AI 安全目录和修订回收。大型内容独立于 `workspace.json`，完整备份格式为 `stcm-art-assets` schemaVersion 1。
- `ContextMenu` 在 Portal 中渲染并限制窗口位置。页面使用 `contextMenuAnchor` 接入目标表面，可复用 `ContextAction[]` 作为普通按钮入口和右键入口。业务函数统一处理忙碌状态、引用、事务、确认与结果。编辑控件保留原生菜单。
- `src/features/art/svg.ts` 维护静态 SVG 白名单。改动安全策略时增 `SVG_POLICY`，补上预览和原件回归。图床只走 `image_preview.rs` 的专用命令或符合限制的普通浏览器请求。Windows 实机验收、原生环境限制与运行命令见 [4.1 实施记录](docs/phase-4/06-art-assets.md)。
