# 第三方依赖与参考

## 第二阶段 2.2

- `markdown-it@15.0.3`（MIT），在 Worker 转换 Markdown，HTML/CSS 围栏由本项目配置。类型声明 `@types/markdown-it@14.2.0`（MIT）只用于开发。 [markdown-it](https://github.com/markdown-it/markdown-it) · [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/markdown-it)
- `dompurify@3.5.1`（MPL-2.0 或 Apache-2.0，本项目采用 Apache-2.0 选项），用于清理进入 iframe 的预览标记。第三方实现保持原样，通过包管理器锁定安装。 [DOMPurify](https://github.com/cure53/DOMPurify)
- 间接依赖的锁定版本与完整许可证文本随 npm 包附带。SillyTavern 与华灯公开资料继续仅用作规范和行为核对。项目原许可证保持原样。

## 第二阶段 2.1

本批新增依赖为零。测试使用平台的 JavaScript RegExp 和 Web Worker，编辑器使用项目已有 React 表单及浏览器文本编辑行为。第三方代码复用为零，原有依赖沿用锁定版本。

以下公开资料用于核对交换格式和客户端行为。

- [SillyTavern 正则文档](https://docs.sillytavern.app/extensions/regex/) · [SillyTavern 正则源码 82b64a4](https://github.com/SillyTavern/SillyTavern/tree/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/extensions/regex)
- [华灯源码 e5006f3](https://github.com/MiaoWuNYA/rikkahub-sillytavern-android/tree/e5006f36cf50451c1598f922cc0eacca40b04ac6)
- [Character Card V2 规范](https://github.com/malfoyslastname/character-card-spec-v2) · [Character Card V3 规范](https://github.com/kwaroran/character-card-spec-v3)
