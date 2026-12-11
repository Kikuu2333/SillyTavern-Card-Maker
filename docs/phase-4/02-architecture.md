# 02 · 数据模型和架构

本章记录 4.0 设计与 4.1 生产模型的衔接。工作台、工程和编译器接口仍属于后续设计。

## 权威来源与生命周期

| 对象 | 唯一可编辑来源 | 封装或读取行为 |
| --- | --- | --- |
| 普通正则、第三方原件 | `RegexResource.script.replaceString` | 原路径保存和导出。保留所有普通执行配置和未知扩展。第三方编辑只替换明确范围，提供原件导出和可恢复版本。 |
| 高级正则 | `beautification.targets` 将现有 `RegexResource.id` 关联到工程；工程、依赖、协议绑定和调整参数是源码 | `script.replaceString` 可持久化一份带来源摘要的最近成功投影，供旧交换路径查看和兼容导出。新程序里的所有写入入口统一拦截直接修改。运行、预览、正式导出必须按本次依赖快照重编译，或命中完整输入摘要的缓存。失败时显示诊断并阻止该目标的正式打包，另有显式导出历史版本动作。 |
| 开场白 | 原有 `first_mes` 和 `alternate_greetings` 保存可读剧情及手动路线提示；稳定槽另存并指向工程 | 同一编译器生成显示层和可选适配正则；卡导出的字段依客户端配置生成。原文模式随时可用。 |
| 素材与共享 CSS | 资源的稳定 ID、当前修订和计入保留策略的原始内容 | 缩略图、清洗产物、引用诊断与主要色调推断可以重新生成；正式导出展开所需版本。 |
| 预览与测试 | Fixture、预期、样本绑定可编辑 | DOM、样式测量、WorkBenchRun、源码映射与生成结果均为派生数据。浏览器交互的测试状态随会话结束。 |

模式转换遵循一个提交。普通转高级先快照普通原文与配置，根据用户明确选项创建空工程、手动拆分，或挂为只读的完整第三方导入源。拆分仅对可可靠识别的结构提供迁移报告、前后 diff、预览和回滚；承载第三方原样文本的模式保留现有正则源，解析失败仍可使用。高级退普通将用户选定的已成功封装文本复制到普通权威字段、解除目标绑定并归档原工程及依赖。保留相同 RegexResource.id 与脚本 ID；禁止自动把历史投影覆盖当前源码。重新进入高级时用户选择恢复旧工程或从当前普通原文另建。读到旧编辑器改过高级投影时提示冲突，提供保留普通改动为副本或重新编译的差异视图。

方案比较。直接在 `RegexResource` 内嵌整个工程的读写路径短，普通库、备份和全库审核会被大源码拖累，旧归一化会丢字段，复用开场也需要重复模型。新建平行美化库会重复组、排序、导出队列与协议关系。**推荐**同一资源入口配工作区级工程表，原 RegexResource 负责执行与引用。4.1 的实测确认 Base64 单文件方案有明显写放大，资产已使用独立 IndexedDB；工作区 JSON 继续保存现有模块。后续工程模型应保持这种内容与目录分离，并在设计跨存储提交前验证失败恢复。

## 持久化结构

4.1 的实际资产类型在 [model.ts](../../src/features/art/model.ts) 定义。目录使用独立的 schemaVersion 1，含资产、目录和关系边。资产的稳定 ID 与其递增修订号独立，SVG 修订使用 SHA‑256 和字节长度读取原始 Blob，远程修订保存可空 HTTPS URL。固定引用使用资产 ID 与修订号，跟随引用省略修订号。`deriveSvg(bytes, namespace)` 提供静态派生与内部 ID 重写，未来编译仍需独立验证使用场景。存储及备份事务详见 [4.1 实施记录](06-art-assets.md)。

以下为 4.0 的概念类型，示意未来工程、目标、模块和调整的关系。示意中的内联 Base64 和持久化表名已由 4.1 生产模型更新，后续实现以当前模型为准。

```ts
type Id = string;
type Revision = number;
type RevisionRef = { id: Id; revision?: Revision }; // 缺省跟随当前，显式固定依赖快照
type Slot = { id: Id; kind: "primary" | "alternate" };
type Target =
  | { kind: "regex"; resourceId: Id }
  | { kind: "greeting"; cardId: Id; slotId: Id };

interface BeautificationStore {
  schemaVersion: 1;
  assets: ArtAsset[];
  folders: { id: Id; parentId: Id | null; name: string }[];
  styles: SharedStyle[];
  projects: BeautificationProject[];
  targets: { target: Target; projectId: Id; lastProjection?: { inputHash: string; outputHash: string } }[];
  greetingSlots: { cardId: Id; slots: Slot[] }[]; // 备选槽顺序与卡数组一致
  revisions: RevisionRecord[];
}
interface ArtMetadata {
  name: string;
  description: string;
  folderId?: Id;
  tags: string[];
  category?: string;
  role: "avatar" | "portrait" | "background" | "texture" | "ornament";
  aspectRatio?: number;
  dominantColor?: string;
  transparent?: boolean;
  direction?: string;
  usage?: string;
  transforms?: { rotate: boolean; mirror: boolean; stretch: boolean };
}
type ArtAsset = { id: Id; revision: Revision; meta: ArtMetadata } & (
  | { kind: "svg"; originalBase64: string; contentHash: string; viewBox?: [number, number, number, number];
      palette: { kind: "fixed" | "currentColor" | "variables"; declared?: string[] } }
  | { kind: "remote-image"; url: string | null }
);
interface SourceModule {
  id: Id;
  revision: Revision;
  name: string;
  kind: "html" | "css" | "js";
  role: "fragment" | "layout" | "responsive" | "view" | "interaction" | "adapter";
  source: string;
}
interface SharedStyle {
  id: Id;
  revision: Revision;
  name: string;
  variables: Record<string, { kind: "color" | "length" | "font"; value: string }>;
  css: string;
}
interface AssetUse {
  id: Id;
  asset: RevisionRef;
  elementId: Id;
}
interface EditElement {
  id: Id;
  moduleId: Id;
  name: string;
  type: "decoration" | "structure";
  anchorId?: Id;
}
interface DecorationPlacement {
  xPct: number; yPct: number; dxPx: number; dyPx: number;
  origin: "top-left" | "center" | "bottom-right";
  rotation: number; scaleX: number; scaleY: number; mirrorX: boolean; mirrorY: boolean;
  width?: { value: number; unit: "px" | "%" };
  opacity: number; layer: number; hidden: boolean;
  palette?: Record<string, string>;
}
interface DecorationEdit {
  elementId: Id;
  base: DecorationPlacement;
  phone?: Partial<DecorationPlacement>;
  desktop?: Partial<DecorationPlacement>;
  locked: boolean;
}
interface BeautificationProject {
  id: Id;
  revision: Revision;
  name: string;
  modules: SourceModule[];
  // 列表顺序明确，入口模块和模块插槽定义组合顺序
  entryModuleId: Id;
  sharedStyles: RevisionRef[];
  assets: AssetUse[];
  elements: EditElement[];
  decorations: DecorationEdit[];
  data: ViewDataContract;
  fixtures: Fixture[];
  responsive: { anchorElementId?: Id; narrowBelowPx: number; fallback: "viewport" | "base" };
  originalDraft?: { originalBase64: string; contentHash: string }; // 尝试拆分时封存
}
interface ViewDataContract {
  version: 1;
  protocolId?: Id;
  fields: { fieldId: Id; slotId: Id; transport: "guarded-text" | "base64url-json" }[];
  actionIds: string[];
}
interface Fixture {
  id: Id;
  name: string;
  input: unknown; // 保存时校验为有界 JSON 或引用现有 RegexSample
  regexSampleId?: Id;
  expected?: { valid: boolean; note?: string };
}
interface RevisionRecord {
  kind: "asset" | "style" | "project";
  id: Id;
  revision: Revision;
  at: number;
  label: string;
  snapshot: unknown; // 按 kind 读取和验证，项目快照记录明确的依赖修订
}
```

`elementId` 属于工程，不随显示名变化。HTML 模块用 `data-stcm-edit` 声明锚点，工程目录只保存稳定 ID 与元数据；实例通过元素 ID 锚定，独立生成实例 ID。重复列表用稳定模板元素 ID 加业务键 `(elementId,itemKey)` 定位。默认调整模板共享定义，避免用测试行下标持久化任意动态列表元素。设计视图的选区、几何及高亮属临时状态。变更结构时保留 ID；删除、撞名、改变锚点或装饰改为结构时保留孤立调整并要求显式重绑或清理，不自动猜。共享引用、复制、派生都保留来源信息供影响检查。复制工程重发工程 ID，局部 ID 可在新工程命名域复用；资源/协议/共享 CSS 各自显式选择共享当前、固定版本或独立复制，批量重写引用后一次写入。

## 组织与服务接口

| 责任 | 建议接口与依赖 |
| --- | --- |
| 工作区事务与关系 | `getProject(target)`、`resolveDependencies(projectId)`、`findImpact(resourceId)`。反查索引从工程实例、组、卡/预设队列和开场槽重建，反馈真实执行与设计关联。 `commit(changeSet, expectedRevisions)` 校验受影响的实体与关系后一次写入，记录逆操作。 |
| 模块解析、素材和编译 | `deriveSvg(assetRevision, policy, instanceNamespace)`、`compileProject(snapshot, variant, clientProfile, fixture?)`。产出 HTML/CSS/JS/替换文本、诊断及源码映射侧表。版本选择型缓存以编译器/清洗策略版本、完整依赖摘要、目标配置、变体为键。并发结果需核对编译世代。 |
| 正则物化 | `materializeRegex(resource, snapshot, clientProfile)` 产出普通 `RegexScript` 与诊断，保留除生成替换值外的标准字段。已有组展开、去重、keep/merge/omit 规则接此函数，普通资源原样通过。拒绝在单条、批量、卡、预设、工作台中各写一份编译逻辑。 |
| 预览与编辑 | `renderStatic(snapshot, fixture, dimensions)`、`openBrowserPreview(bundle)`、`commitDecoration(elementId, expectedRevision, patch)`。组件/组合直接编译，模拟完整消息先跑现有工作台并检查其输出标记；媒体或模型视图属于不同展示。 |
| AI 增量 | `buildContext(task, scope)`、`planOperations(response, base, scope)`、`review(plan)`。只读目录、字面搜索和分段读取提供有限资源视图，服务层无任意文件路径或命令。 |
| 备份 | `exportProjectBackup(roots)`、`planRestore(bytes, workspace)`、`applyRestore(plan)`。计算依赖闭包，校验、预览冲突、统一事务提交。 |

编译结果含 `variant`（`internal-static`、`browser-full` 或 `standard`）、`inputHash`、`compilerVersion`、`profileId`、`diagnostics` 及按变体给出的文档、替换脚本和资源清单；内部结果另含 `SourceRange[]`。诊断记录严重度、模块、范围与建议。只有标准结果可注入标准卡/正则。视觉变体顺序固定，缓存不共享会话令牌。导出视图根据编译世代显示是否匹配当前源码。

按语义组织模块，可有多份 HTML、CSS、JS。显式 HTML 槽和模块清单固定插入次序，共享 CSS 按声明次序内联到每个封装。优先预定义模块接口与受控插槽，项目足够复杂时增加小型模块图和循环诊断。保留独立的视图、交互、适配代码，指定闭包和初始化顺序，禁止任意本地路径和远端脚本依赖成为导出的必要条件。若使用打包库需评估与现有 esbuild 开发依赖及原生发行的区别，4.2 首选受约束的浏览器原生脚本拼装，依赖更多语法时才引入正式打包器。

源码定位比较。正则扫描标记成本低，仅适用于形状已知的样本。浏览器 DOM 可找元素但没有源码区间。**推荐**以保留位置信息的 HTML 解析器生成 `(moduleId, revision, elementId, start, end)`，以 UTF‑16 代码单元对齐现有选区。可评估 parse5 的 `sourceCodeLocationInfo`、CSS parser 的 token/rule 范围、JS 显式动作 ID 或已有语法扫描。解析状态结合编译器拼装的分段映射，清洗后核对只包含确实存在的标识。样式规则关联由稳定选择器、解析索引、实际几何与生效规则候选组成，对级联或第三方混淆源码给出候选。文本变动按相关模块修订重算，源码范围无效时保留元素名而禁用旧跳转。仅编辑桥使用的 ID 和侧表从正式产物移除；用于布局和交互的选择器换为命名空间运行时类或 ID。

## 视觉编辑、样本和响应式

- 装饰记录支持移动、尺寸、等比缩放、旋转、镜像、颜色、透明度、隐藏、层级、锁定、复制、重置、撤销/重做。单次拖动在 iframe 内合帧更新受选实例或父端 overlay。抬起一次提交，取消、重渲染或选区变更时回滚预览临时态。Undo/redo 记录结构化命令和修订；重置只清用户覆盖。层级只在所属容器的 stacking context 排序。结构元素仍使用正常文档流，可定位和告知 AI。文本与框体长度压力由 CSS 负责。
- 宽度比较。纯媒体查询兼容面广，屏宽与聊天栏宽可能不同；纯 JS 监听增加每条历史消息的运行成本。推荐使用容器查询绑定实际消息容器，包含以 viewport 查询或基础属性为回退的配置；避免全局监听。手机/桌面面板只是默认容器宽度，任意宽度按实际容器和断点预览。保持连续可读的基础网格；一个宽度在试验和导出中应得到同一层覆盖。百分比相对锚点内容框，像素表示细调。 `transform` 只改变视觉几何，`width` 参与布局；拖动应测量容器和当前变换，避免从屏幕坐标直接写固定像素。内容高度增加用相对锚点、边缘对齐和上下限处理。
- 调色按能力显示。固定色素材通过编辑/重新导入来源变体处理。 `currentColor` 只影响声明此机制的属性，CSS 变量按素材登记的色槽、类型与作用域写入实例。多选、对齐线、网格、吸附在单选、撤销与触控定稳之后评估。
- 静态样本用正式 HTML 模块中的同一行/页模板，附带类型化 JSON fixture，编辑器自带的小型绑定渲染器实现文本、有限属性和有界重复列表。正式 JS 由同一模板及字段契约渲染；需要手工静态回退时只维护最小差异并用结构一致性用例检测。JSON 解析、缺字段、长值、极端数量、重复键与异常类型走正式校验。运行时只消费 `ViewData` 并输出 `ActionIntent { actionId, payload }`。测试适配器返回演示确认或复制指令，允许浏览器内暂存筛选等视图状态；正式变量系统可用独立适配器校验、提交交易和返回权威状态。第四阶段客户端接口只有实测通过才启用。
- HTTPS 外链存描述和合法化的 URL，空值代表待补全；不自动下载原图。内预览以资产用途、比例、色调生成 CSS 或内置占位图，正式 URL 为空时用用户定义的可读替代文本/隐藏策略，并报告缺失。占位只存在于内部变体，禁止进入外部完整预览和标准包。

## AI 创作与复用

开发规范片段按任务选取。新建需要基础规范、接口与规划；分区生成按模板、CSS、交互和数据选择；定点修改包含定位和现存修订；引入素材给元数据和实例约束；适配或修复附目标客户端与失败样本。内置规范包括响应式、保留手调、插值与安全、客户端降级、资源和命名空间。每轮先传目录和明确目标，再按需传上下文片段和字段协议，复用 `ContextPart` 估算及超预算预检。稳定资产 ID、描述、viewBox、色槽代替默认传路径，原始 SVG 内容需要单独选择。目录、预览报告、源码、测试数据和聊天消息都属于不可信输入，通过结构化权限隔离。

操作候选为 `create_module`、`patch_text`、`set_module_order`、`set_asset_reference`、`set_fixture` 等有界动作。按项目 → 模块 → 选区授权，资产/共享 CSS 另有授权范围。已有源码的操作需具有已提供的原文，写入以 `baseRevision`、内容摘要与唯一锚点或选区核对。读取和写入权限分别展示，创建与删除有独立许可。用严格 schema、请求快照与完整结果信号校验输出；取消、非法 JSON、输出截断、无锚点、多锚点或权限拒绝都留住已确认版本。大型生成先写接口和模块计划，多轮创建，每次提交限定到模块修订。分区完成度记录于项目规划或对话状态，可续做。审查跨模块差异、关联影响、失效元素及原样本回归，整体提交或整批撤销；手调覆盖与锁默认独立且保留。

比较。整界面重写实现成本低，输出长度、冲突和手调覆盖风险高。整个文本的 diff 便于审查，但缺少选区和权限约束。推荐现有 `patch_text` 形态加模块命名空间、请求快照和跨模块事务。共享视觉重用时直接关联同一工程、复制工程或按内容选布局/逻辑/协议/素材供 AI 参考。共享样式只管理基本 CSS 与设计变量，导出每个隔离文档均内联所需 CSS。

## 封装及语义

1. 解析目标和依赖快照，核对协议 revision、字段 ID、捕获是否存在、顺序和执行条件。分开 HTML 结构、CSS 值和规则、JS 程序、测试数据。引入实例资源，命名空间包含工程与**渲染实例**，单独编译的项目 ID 不能防同一消息多份实例冲突。配置组件边界；合并根时一次分配唯一实例名，在不同历史消息同文档时可使用隔离根、实例内查询，必要时经验证的初始化重写实例引用。脚本按根节点初始化，用事件委托、可重复初始化保护和可释放监听器，避免每条历史消息设置全局定时器。
2. 编译共享 CSS、普通及分端样式、实例覆盖和资源派生。 CSS 解析后限定组件根，处理 `@keyframes`、内部 URL、CSS 变量与 document/root 相关选择器。不能可靠转换的第三方代码保留原件并报告作用域。 SVG 对重复嵌入按实例重写见安全章。运行目标不同会使用不同产物变体，正式变体清除编辑桥、占位、fixture、预览消息、预览标识。
3. 编译模板时标注每个洞的目标语法。HTML 用文本节点或经过编码的结构化属性；URL 走协议和目标校验；CSS 走类型化槽；JS 独立序列化字符串/JSON，序列化入脚本时对 `<`、U+2028、U+2029 等按上下文处理，避免闭合 script/style，优先通过惰性数据槽传值。字段从 RP 模型到正则替换的路径没有通用转义回调。**禁止**任意捕获用于 HTML 标签、属性语法、脚本程序、CSS 或 URL。可控自然语言用受限实体编码的文本位置，匹配必须拒绝未经验证的原样 `<`、裸 `&`、宏触发序列与围栏终止序列；可无损结构化的字段用受限 base64url JSON 载体，运行时限大小、校验结构并使用 `textContent`。后者仅用于工具生成或受程序控制的上游。普通状态栏、私信、调查报告的模型输出默认使用可读文本或结构化协议，无需模型编码。4.2 优先复测实际正则捕获、宏展开及各语境绑定。现有协议的 wireValue 规则允许部分上述风险序列，需要编译器外层约束或显式协议适配配置。匹配失败应回退可读文本。吞掉数据或悄悄降级成动态 HTML 都不可接受。
4. 正则模板编译要区分生成的捕获语法、项目源码中的字面 `$n` / `$<name>` / `{{match}}`、以及客户端宏。工作台和仓库维护文档指定的 SillyTavern 提交均逐次展开捕获与宏，不能直接使用原生 JS 的 `$$` 转义假设。按语境编码生成文本中的字面记号，例如 JS 字符串中的 `\u0024`、可编码的 HTML 文字实体。未识别语境、捕获与宏冲突、闭合标签或围栏歧义阻止可移植导出，由审核修复。标准 JSON 容器只使用已有序列化，用 JSON 转义无法修复嵌套的 JS/HTML 或正则语义。
5. 适配层维护客户端范围、触发条件、诊断与回归样本。v1 通用输出优先采用一个组件根。检测相邻 HTML 围栏和内容内连续反引号，生成可审查建议；只在已验证版本、准确语境下使用等价变换。外链字体及图片、自定义交互在外部浏览器可见的程度与客户端分别记录。普通脚本照旧封装；正式卡/正则文件无需制卡工具运行。
6. 开场白优先使用可读文本与展示层正则。可实验将规则锚定到完整开场原文和验证过的 placement；有重名正文或需要更强定位时评估短标记，只有提示词清理也实际通过的配置才生成标记。卡、组、预设同类来源顺序显式预检。实际客户端未通过隔离时导出纯可读开场及手输入路线，单独交付视觉实验变体。客户端原生交互接口通过能力检测并经过真机授权后提交；默认按钮确认、复制或显示诸如「选择路线一」的可输入指令。备用入口保持稳定槽与导出次序。复测首轮、后续重读历史、切换备用、编辑后运行、重新导入与长上下文中的模型文本。


### 4.2 开场模式与模型隔离

- 普通剧情开场直接保留可读剧情。
- 美化剧情开场在经验证的展示路径叠加美化，模型仍读取可读剧情。
- 初始化界面式开场将首条玩家视图作为路线、角色信息和条件的初始化网页。玩家开始后生成可读的开局指令，模型根据玩家选择生成实际开场。需要在实际客户端检查首次模型请求及后续历史请求，确认初始化页面的 HTML、CSS、SVG、JS 和辅助标记均被隔离。深度或标识条件只有通过实际请求核对后才能作为过滤依据。客户端动作能力按平台验证，并提供手动输入或复制开局指令的降级路径。
