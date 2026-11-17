# 产品工作台 · Product Workbench

<img src="ui/assets/product-workbench.png" width="96" height="96" alt="产品工作台 Logo">

面向 DeepSeek Harness Web 的产品管理插件。可在同一会话中整理需求、研究用户指定的竞品、制定版本路线图、撰写周报，并生成可编辑的 Word、Excel 和 PowerPoint 文件。

## 安装与使用

1. 打开 DSH Web 的「插件 → 添加插件」。输入 [GitHub 发布页的安装包地址](https://github.com/Ethanyuan802/dsh-product-workbench/releases/download/v0.1.0-alpha.21/dsh-product-workbench-0.1.0-alpha.21.tgz)，也可以下载后输入本地 `.tgz` 的绝对路径。
2. 在官方设置中选择可用的模型，添加或选定工作区。
3. 从侧栏打开「产品工作台」，挑选任务或材料类型。也可在已有会话中输入 `/`，通过 DSH 原生技能菜单选择工作台技能。生成文件保存在当前工作区。
4. 从 DSH 的插件管理页卸载。用户导入的知识库资料留在本地数据目录。

## 功能

- 需求评审与 PRD、竞品对比、版本路线图和周报。
- 四种可编辑的 PPTX 场景模板，覆盖产品实施、研发验收、进展规划和发布方案。材料助手的四套场景和通用汇报保留中国联通与联通数科双 Logo。用户提供模板时可以另存编辑副本。
- 本地知识库用于导入支持的文档、搜索和引用来源。Word、Excel、PowerPoint 的生成及另存编辑由随包的 Office 运行资源提供。
- 钉钉与微信渠道默认没有账号。真实授权及收发属于实验能力。配置渠道时需要用户自备账号和权限。PDF 导出依赖宿主的 Office 转换能力。

候选包兼容声明为 DSH Web `0.2.2-rc.1`。macOS arm64 是首发验证平台。包内有 Windows x64 Office 运行资源，Windows 实机验收待补。

## Build

Use Node.js 24. Run `npm install`, then `npm run build:office`, `npm run build:channels`, `npm run build:knowledge` and `npm run build:client` in order. Public release tarballs ship the generated modules.

See [Office build and runtime instructions](office/README.md) to prepare the pinned platform runtimes and regenerate the template files before packing. See [third-party notices](THIRD_PARTY_NOTICES.md) for redistributed components.
