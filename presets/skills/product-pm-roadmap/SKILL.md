---
name: product-pm-roadmap
description: 通用版本路线图和可编辑 Excel
---

# 通用版本路线图

读取本次提供的业务目标、需求、竞品差距、合同承诺、已知资源和跨团队依赖。将规划关联到可观察结果，例如开通效率、试点验收、客户留存或交付成本。指标基线、工期和负责人未知时标待确认。

1. 单列有证据的合同承诺、安全合规和既定交付硬约束，说明责任方、时限和依据。
2. 将事项分为**本版交付、下版候选、后续验证**，写明取舍理由、预期结果、跨团队依赖、负责人、里程碑和验收门槛。存在依赖冲突时标明排期条件，区分承诺与候选。
3. 当覆盖范围、影响、证据置信度和工作量均有可比依据时，使用 RICE（覆盖范围 × 影响 × 置信度 ÷ 工作量），注明假设和单位。任一项无可靠依据时，采用定性排序并列明待补数据，省略分数。
4. 输出一页正文摘要，包含目标、三档取舍、硬约束、依赖和待决策事项。

用 `office_list_templates` 核对 `pm-release-plan-v1`，用 `office_generate_workbook` 生成可编辑 Excel。用现有 `version` 列记录三档和已知的版本号，`requirementId` 填证据标识或待确认，`riskDependencies` 记录依赖、里程碑及验收门槛，`evidence` 仅填已存在的完成证据。时间和预计人日未知时留空，明确写出候选项目的状态，保持与正文一致。用官方 `present` 交付。

## 方法来源

- [Product Manager Skills 路线图规划](https://github.com/deanpeters/Product-Manager-Skills/blob/main/skills/roadmap-planning/SKILL.md)
- [Intercom RICE 优先级框架](https://www.intercom.com/blog/rice-simple-prioritization-for-product-managers)
