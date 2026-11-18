---
name: pm-report
description: 按用途选择联通数科汇报模板，生成可编辑 PPTX
---

# 工作汇报

先确认目标受众、项目和汇报用途，复用已有会话资料。通过 `office_list_presentation_templates` 查询实施、验收、进展规划和发布四种场景及字段。匹配场景时调用 `office_create_template_presentation`，通用报告调用 `office_create_presentation`。默认保留中国联通与联通数科双 Logo、白底和红色标题横线。用户指定已有文件时，按其要求另存编辑副本。

只填写有依据的事实，未知项保留待确认。区分结果、计划、风险与决策。生成后通过 `present` 交付实际 PPTX。
