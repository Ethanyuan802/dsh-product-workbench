import { materials } from './materials.js'
import { guidedIntake } from './guided-intake.js'

export const inject = ['systemPrompt']

export function materialSkillName(material) {
  return material.id.replace(/^material-/u, 'product-pm-')
}

export function materialInstructions(material) {
  const route = material.templateId
    ? `用 office_list_presentation_templates 查询 ${material.templateId} 的页序和字段，再用 office_create_template_presentation 传入同一 templateId 和 fields，生成可编辑 PPTX。`
    : '用 office_create_presentation 生成通用 PPTX，省略 themeId 使用联通数科双 Logo 汇报版式。'
  return [
    `按「${material.name}」制作可编辑 PPTX。使用本会话已确认的信息、相关附件和有权访问的资料。`,
    guidedIntake('这份 PPT 主要讲哪个产品、项目或主题？'),
    `用户在本次请求另行指定模板时，以其指定为准。否则按以下方式生成。\n${route}`,
    '区分事实、计划和待确认项。用户要求直接生成时使用已有材料，缺失信息标为待确认。通过官方 present 交付实际文件。',
  ].join('\n')
}

export function apply(ctx, { materialId }) {
  const material = materials.find(item => item.id === materialId)
  if (!material) throw new Error('工作台材料预设配置无效')
  ctx.systemPrompt.section({
    name: 'product-pm-material',
    order: 90,
    text: `本会话默认制作「${material.name}」。本轮没有另行选择技能或提出其他任务时，先加载 ${materialSkillName(material)}，按其中的指引制作。用户明确选择其他技能时，按该技能处理本轮请求。`,
  })
}
