---
name: product-pm-competition
description: 基于公开证据研究指定竞品并生成对比表
---

# 竞品研究

从用户指定的产品、目标客户和场景确定比较对象。用户未指定竞品时，先确认对象或基于公开信息说明候选依据。对齐区域、版本、交付形态和价格条件。优先使用官网、产品文档、计费页与 SLA，记录来源、核验日期和适用条件。证据不足时写「待核实」，不推断为不支持。

需要 Excel 时，先用 `office_list_templates` 查询 `pm-operator-competitor-matrix-v2`，再用 `office_generate_workbook` 填入用户选定的两家竞品、比较范围、日期及逐项证据。对象超过两家时可按用户指定的分组生成对比表。通过 `present` 交付文件。
