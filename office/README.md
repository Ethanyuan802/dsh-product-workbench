# Office 工具和运行资源

插件通过官方 DSH 注册 PPTX、DOCX 和 XLSX 生成及另存编辑工具。通用 PPTX 采用联通数科双 Logo 汇报模板。产品落地实施、研发验收、产品进展与规划、产品发布分别采用内置场景模板。PDF 导出通过官方 Web 的 Office 转换服务。

解释器从同一个插件包中按平台选择。当前资源目标为 macOS arm64 和 Windows x64。解释器只运行随包的 Office 引擎，工作区路径与访问权限由 DSH 的文件和沙箱服务控制。工具将生成文件交给官方 `present`。

## PPT 场景模板


`office_list_presentation_templates` 查询目录，传 `templateId` 查看字段。 `office_create_template_presentation` 按该 ID 和 `fields` 生成新文件。每个字段对应所在页的 `slot:<key>` 文本框或正文表格中的 `{{key}}` 单元格。占位内容使用单段单样式文本，生成时沿用该样式，遗漏选填字段会留空。

## 构建

从插件根目录执行。Python 3.12 或更新版本只用于构建和检查，使用者从插件包获得解释器。

```sh
node office/build.mjs
python3 office/prepare-runtime.py --cache /absolute/path/to/build-cache
npm pack
python3 office/tests/verify-archive.py /absolute/path/to/plugin.tgz
```

运行资源基于 DSH 现有锁定的 CPython 构建和 Office 库。原始地址及 SHA-256 在 `runtime-lock.json`。构建期逐项校验，保留 CPython 和 Python wheel 内的许可证文件。安装与使用时由包管理器安装插件，Office 工具加载已随包交付的资源。
