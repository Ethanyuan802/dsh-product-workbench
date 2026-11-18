# 通用知识库

知识库通过官方 DSH Web 的 Typert Remote、文件服务、沙箱策略和界面插槽挂载。存储位于 DSH Home 下的 `product-pm-workbench/knowledge`。所有管理接口仅向当前 DSH owner 开放。模型检索还要求当前会话为由 owner 直接发起的根任务。Windows 按 DSH Home 的继承 ACL 管理文件访问，macOS 使用 owner-only 文件模式。

## 构建

在插件根目录运行 `node knowledge/build.mjs`。构建依赖 `esbuild` 和与目标 DSH 版本一致的 `@deepseek-ai/dsh-typert-protocol`。若 SDK 装在独立官方环境，可用 `PRODUCT_PM_DSH_NODE_MODULES` 指定该环境的 node_modules。生成 Host、Typert 和 Web 客户端产物到 `knowledge/lib`，运行时无需源码 checkout。

## 验证

`node --test knowledge/tests/stock-smoke.mjs` 通过官方 CLI 在临时配置中安装并启动模块。将 `PRODUCT_PM_DSH_CLI` 设为原版 DSH 的 `lib/bin.js`。测试覆盖 TXT、MD、CSV、PDF、DOCX、XLSX、PPTX 导入、搜索、行级原文、未登录拒绝、重启留存和卸载。设置 `PRODUCT_PM_PLAYWRIGHT` 指向 Playwright 模块后，增加浏览器与回环合成模型的来源卡片验证。Windows 上可用 `PRODUCT_PM_NPM_CLI` 指定打测试包使用的 npm-cli.js。测试仅使用合成文件。
