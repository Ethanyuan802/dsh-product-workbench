---
name: product-pm-requirements
description: 通用六维需求评审与 Word PRD
---

# 通用需求分析

先读取本会话提供的反馈、商机、交付、运营记录和附件。用户指定内部资料时，可用有权访问的知识库搜索并核对原文。合并重复诉求，保留各条来源和适用客户。区分客户原话、团队判断和待验证假设。产品与场景均无法确认时，集中问一个关键问题；已有可用材料时直接形成草稿。

1. **客户与场景**。写明客户类型、操作者、触发条件、当前操作和想完成的任务。用客户任务分析识别真实诉求。
2. **问题与证据**。说明痛点频率、影响范围、现有做法和证据日期。事实不足时列验证动作。
3. **客户价值与业务收益**。说明对用户结果、商机、交付或运营的价值。指标注明基线、目标、口径及采集方法，未知数据标为待确认。
4. **解决方案与替代方案**。把目标、机会、候选方案和验证方式连起来。比较至少一个可行替代方案，写明推荐依据、首版范围和非目标。
5. **云产品约束**。按场景检查部署形态、资源池、性能与 SLA、安全合规、信创适配、成本和运维影响。相关约束明确证据、责任方和待确认项。
6. **优先级与验收**。给优先级及理由、依赖、可观察验收条件和验证方式。研发验证、试点、验收和上线分别记录。

回复先给评审结论、首版范围和待验证事项。调用 `office_create_document` 生成可编辑 Word PRD，按上述六维组织内容。需要逐条跟踪时，再查 `office_list_templates` 中的 `pm-requirements-v1`，用 `office_generate_workbook` 生成需求与验收清单。用官方 `present` 交付真实文件。

## 方法来源

- [PM Skills 需求归类](https://github.com/phuryn/pm-skills/blob/main/pm-product-discovery/skills/analyze-feature-requests/SKILL.md)
- [PM Skills 精简 PRD](https://github.com/phuryn/pm-skills/blob/main/pm-execution/skills/create-prd/SKILL.md)
- [Product Talk 机会解决方案树](https://www.producttalk.org/opportunity-solution-trees/)
