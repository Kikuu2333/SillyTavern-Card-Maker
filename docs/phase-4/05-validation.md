# 05 · 4.0 技术验证记录

4.1 的 [生产容量、回归与 Windows 验收记录](06-art-assets.md) 单列。

基线 `494a4a9fcab7ffe1ec240809144e78093304242b`。环境为 Debian 13 Cloud、3 vCPU（AMD EPYC 9V74）、Node 24.22.3、Chromium 156.0.8078.79、DOMPurify 3.5.1。仅使用合成资料。Chromium 的 Linux SUID 进程沙箱在此工作区无法启动，按仓库测试入口使用 `CHROMIUM_NO_SANDBOX=1` 重跑。HTML iframe 的来源、sandbox 与 CSP 断言仍独立执行；本轮未验证浏览器进程级隔离。运行说明见 [原型 README](../../test/phase-4-prototype/README.md)。

| 优先验证 | 实测结论 | 验收前的缺口 |
| --- | --- | --- |
| 1–2 复杂 SVG 与清洗 | 清洗后确认 `path/defs/linearGradient/pattern/mask/clipPath/filter/use` 存在，隔离文档中 `use.getBBox().width` 为 80。将同一清洗产物另行栅格化，渐变内两个采样位置为 RGBA `[222,0,33,255]` 和 `[30,0,225,255]`。删除事件、作者脚本、foreignObject、动画标签及外链；另有一条作者脚本留在合成包装中验证 hash 拦截。css canary 与剥离的图片引用均无网络请求。 | 复杂样式块、SVG CSS 子集、所有滤镜混合、外链图和更大语料尚待回归。栅格化采样来自隔离文档所用的清洗 SVG 的独立图片解码，不能等同原生 WebView 截图。 |
| 3–4 选择、通信及源码映射 | opaque iframe 的文档对父不可读，固定脚本上报元素 ID 与几何；父端以来源、会话和子窗口过滤消息。夹具中将 `crest` 定位到该模块的 UTF‑16 开始/结束位置并核对原始起始标签；来自父窗自己的消息和错误会话未通过对应校验。 | 夹具定位只扫描固定形状。生产用保留位置的 HTML 解析器，验证旧映射、重复模板、CSS 关联、协议版本/值域及原生桥隔离。 |
| 5 局部拖动 | 合成派发 40 次 pointermove，可信桥合并为一次 rAF 样式写入；检查仍是同一个 document、同一个目标及同一个兄弟节点，结束总偏移 40 px。 | 尚无真实鼠标/触控、pointer capture、连续帧、丢失焦点、锁定和持久化。上报次数支持验证更新路径，不能据此推算帧率。 |
| 6 分端参数 | 序列化再读取 base 20% 与 phone 45%，生成 CSS，Chromium 的消息容器为 634／334 px 时左偏移分别为 127／150 px。 | 测试只往返内存 JSON，未落工作区；视口回退、锚点与布局尺寸变化待生产验证。 |
| 7 临时浏览器 | 启动无头 Chromium 访问短期内存 HTTP 服务。脚本运行并生成「完整 交互」，不能访问父文档或 localStorage，网络 canary 未收到请求。错误 Host、错误 Origin、其他会话令牌、未知路径及已消费凭证均返回 404。显式结束和测试 TTL 经连接失败确认。 | Linux 默认浏览器配置可查询，但 Cloud shell 无桌面显示及当前机器无 Cargo 工具链。本轮未验证 Windows Tauri opener、系统默认浏览器的自动启动、真实 HTTPS 图床/字体及应用异常退出。按安全章节用 Windows NSIS 和目标浏览器执行。 |
| 8 大型源码局部修改 | 400,033 UTF‑16 码元／700,037 UTF‑8 字节。使用既有 `planRegexOperations` 和选区实现，SHA‑256 对比完整预期；原件不变，断裂 JSON、冲突及重复锚点拒绝。标准正则 JSON 往返完整。 | 编译器、模块事务、真实模型生成、文本编辑 UI 与写盘性能独立验收。 |
| 9 SVG 重复嵌入 | 一页两份共 12 个独立图形 ID，两个 `use` 分别指向 `#symbol0-shape`、`#symbol1-shape`，绘制与样式引用核对。 | SVG 样式内引用、xlink 交叉组合、相同封装多次出现在一条/多条实际消息时的隔离仍需测。 |
| 10 捕获、封装及模型视图 | 走现有 `testRegex` 和标准正则 JSON，核对数字/命名捕获、复杂 UTF‑8 JSON 的 base64url 载体、非法载体拒绝。测试证实任意捕获能改变 HTML 文本结构、捕获后宏展开及 `$$1` 无法保护字面。模拟工作台的展示层专用开场，对玩家生成围栏、模型保持原剧情。JS 中三个反引号的字面匹配与字符类重复的匹配位置相等。 | base64url 的模型生成可靠性、guarded-text 标准编译器、第三方 JS/HTML 跨语境转义、实际客户端围栏提取和实际请求隔离均未验证。 |

证据边界补充。仓库文档所引用的 [SillyTavern 正则引擎固定版本](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/extensions/regex/engine.js#L391-L445) 本次读取了源码，确实先解释捕获再调用 `substituteParams`。这属于源码证据。相邻 HTML、围栏提前终止、华灯禁用异常和变量异常仍按用户此前的版本特定观察记录，4.0 没有在这些客户端上运行。

## 指标样本

| 度量 | 观测 |
| --- | --- |
| 大文本唯一锚点查找 | 30 次热跑，中位 0.017 ms，P90 0.021 ms |
| 现有选区补丁计划 | 同批，中位 0.034 ms，P90 0.117 ms |
| 生成标准脚本 JSON 并读回核对 | 同批，中位 3.182 ms，P90 4.346 ms |
| 原型静态处理与两档测量加拖动 | 一次记录 296 ms，包含异步图片解码、视口等待和测试消息 |
| 现有工作台浏览器回归 | 合成 430,546 字符，源码可见 111 ms，预览加载 222 ms |

计时未计入原生工作区写盘或目标客户端加载。绝对数值用于复测时对照。待形成生产阈值时按 [验收计划](04-delivery-plan.md#性能和发布门槛) 重新采样。

## 测试执行

- `pnpm install --frozen-lockfile` 使用工作区 scratch store 完成，锁文件无变动。
- 既有 Node 验证完成。 `test:converter`、`test:workspace`、`test:worldbook`、`test:ai-context`、`test:worldbook-ai`、`test:character-export`、`test:batch-export`、`test:regex`、`test:regex-workbench`、`test:output-protocol`、`test:phase-24`。
- 已跑既有 Chromium 套件。 `test:character-cover`、`test:regex-browser`、`test:regex-workbench-browser`、`test:output-protocol-browser`、`test:phase-24-browser`。模型请求使用现有合成应答。
- 新原型 Node 三案和 Chromium 内部/外部两项通过。 `pnpm build` 成功；Vite 提示现有主 chunk 超过 500 kB。
- Windows NSIS、WebView2、真实模型与版本确定的 SillyTavern、华灯、RikkaHub ST 分支为下一阶段验证。未进行生产数据迁移。
