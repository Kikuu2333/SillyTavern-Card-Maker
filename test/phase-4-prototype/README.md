# 4.0 独立技术原型

本目录使用合成内容记录可行性。代码不进入 Vite 生产入口，无 npm/Rust 新依赖，也不改变现有测试脚本。

```sh
pnpm install --frozen-lockfile
pnpm exec esbuild test/phase-4-prototype/core.test.ts --bundle --platform=node --format=esm --outfile=test/tmp-phase40.mjs
node --test test/tmp-phase40.mjs
CHROMIUM_BIN=/usr/bin/chromium node test/phase-4-prototype/run.mjs
```

在 Linux Chromium 进程沙箱无法启动的隔离测试环境中，可对合成资料运行 `CHROMIUM_NO_SANDBOX=1`。保持浏览器实际使用中的进程沙箱。

- `core.test.ts` 使用现有正则替换、标准序列化、工作台及 AI 局部操作。
- `editor.browser.mjs` 验证防脚本静态预览、SVG 引用重写、独立梯度绘制、固定桥、源码锚点、合帧更新与容器参数。
- `run.mjs` 用随机 loopback 端口和临时 Chromium profile 自动运行。浏览器的测试配置目录位于 OS 临时目录，退出后删除。临时服务使用内存数据，关闭监听、连接及计时器。结果路由只服务于测试。
- 原型使用已知夹具的简单 HTML 定位和保守 SVG 策略。正式安全、解析及生命周期设计与待测项目见 [验证记录](../../docs/phase-4/05-validation.md)。删除此目录即可移除原型。
