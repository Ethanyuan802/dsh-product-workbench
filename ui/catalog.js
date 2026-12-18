import catalog from '../office/assets/presentation-templates/catalog.json' with { type: 'json' }

const english = {
  'product-delivery-plan': ['Cover', 'Current situation and needs', 'Experience tests and improvements', 'Development plan and technical approach', 'Marketing and rollout', 'Product team', 'Closing', 'Appendix'],
  'rd-acceptance': ['Cover', 'Prior decisions', 'Project overview', 'Requirements delivered', 'Product improvements', 'Delivery and handover', 'Project tasks completed', 'Outsourced development', 'Project results', 'Decisions needed', 'Closing', 'Appendix · Expert review', 'Appendix · Capability improvements', 'Appendix · Key development work', 'Appendix · Evidence of results', 'Appendix · Test report', 'Appendix · Capitalization assessment'],
  'product-progress-roadmap': ['Cover', 'Contents', 'Current capabilities', 'Contents', 'Background and findings', 'Positioning, architecture and milestones', 'Scenarios and product value', 'Development and rollout', 'Closing'],
  'product-launch-plan': ['Cover', 'Prior decisions', 'Features delivered', 'Deployment plan', 'Pricing', 'Launch materials', 'Decisions needed', 'Closing', 'Appendix · Internal settlement quote'],
}

export function applyCatalog(words, index) {
  for (const template of catalog.templates) {
    const id = 'material-' + template.id
    const outline = index ? english[template.id] : template.slides.map(slide => slide.title)
    words[id + '.outline'] = outline.join('\n')
    words[id + '.format'] = (index ? 'PPTX · Full template ' : 'PPTX · 完整模板 ') + template.slides.length + (index ? ' slides' : ' 页')
  }
  words['material-rd-acceptance.recommendedFields'] = index
    ? 'Prior decisions\nBudget execution\nExpert review\nTest report\nEvidence of results\nCapitalization assessment'
    : '前置决议\n预算执行\n专家预审意见\n测试报告\n成果证明\n资本化条件论证'
  words['material-general-report.format'] = index ? 'PPTX · Flexible length' : 'PPTX · 按需定页'
  words['task-requirements.format'] = index ? 'Word PRD · Optional Excel' : 'Word PRD · 可选 Excel'
  words['task-roadmap.format'] = index ? 'Excel schedule + summary' : 'Excel 排期表 + 摘要'
  words['task-competition.format'] = index ? 'Excel comparison + findings' : 'Excel 对比表 + 研究结论'
}
