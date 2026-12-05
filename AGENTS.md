# 开发规范

- 保留 React、TypeScript、Tauri 架构和现有交互。以当前分支及 `docs/REQUIREMENTS.md` 为准。
- 新存档字段使用向后兼容的默认值。保留应用标识、存储位置和格式转换中的未知扩展字段。
- 修改文件权限时只补齐实际调用所需的能力。原生路径操作使用 Tauri 路径 API。
- 使用 `pnpm install --frozen-lockfile`、`pnpm test:converter`、`pnpm test:workspace` 和 `pnpm build` 验证。Windows 安装包通过 CI 或 MSVC 工具链验证。
- 测试使用合成资料。提交、日志和构建产物不得包含用户存档、私人文本或密钥。
