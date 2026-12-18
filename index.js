import { taskReview, revisionReview } from './presets/review.js'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { registerPresets } from './presets/register.js'
import { tasks } from './presets/tasks.js'
import { materials } from './presets/materials.js'
import { materialInstructions, materialSkillName } from './presets/material.js'
import { guidedIntake } from './presets/guided-intake.js'
import { beijingWeek } from './presets/task.js'

export const inject = ['systemPrompt', 'loader', 'agentPresets', 'skills']

const invocation = { modelInvocable: true, userInvocable: true }

export async function apply(ctx) {
  const taskSkills = await Promise.all(tasks.map(async ({ skill, name, detail, firstQuestion }) => {
    const directory = new URL(`./presets/skills/${skill}/`, import.meta.url)
    const source = await readFile(new URL('SKILL.md', directory), 'utf8')
    const content = source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, '').trim()
    return {
      name: skill,
      description: `${name} · ${detail}`,
      content: `${guidedIntake(firstQuestion)}\n\n${content}\n\n${taskReview(skill)}`,
      source: 'bundled',
      resourceBase: { kind: 'directory', path: fileURLToPath(directory) },
      invocation,
    }
  }))
  for (const skill of taskSkills) ctx.skills.register(skill)
  for (const material of materials) {
    ctx.skills.register({
      name: materialSkillName(material),
      description: `${material.name} · ${material.detail}`,
      content: materialInstructions(material),
      source: 'bundled',
      invocation,
    })
  }
  registerPresets(ctx)
  ctx.systemPrompt.section({
    name: 'workbench-cloud-pm-reporting',
    order: 90,
    text: () => {
      const [start, end] = beijingWeek()
      return [
        '用户本轮通过原生斜杠菜单显式调用的技能决定本轮工作流程。会话预设仅提供默认任务。使用现有会话中的相关资料，避免重复询问已知信息。后续追问按用户意图继续。',
        '按用户实际意图选择任务。没有指定工作台预设、用户直接提出需求分析、竞品研究、版本排期或周报任务时，分别用 skill 加载 product-pm-requirements、product-pm-competition、product-pm-roadmap 或 product-pm-weekly。只问概念或改一句话时直接回答。',
        '新会话没有选择其他预设、没有既有任务且第一条消息只有明确的产品或业务方向时，默认从需求分析开始，用 skill 加载 product-pm-requirements。直接给出有取舍的首版分析和可编辑文件，不猜测项目已有数据。此规则不适用于问候、普通问答、查词、已有会话追问或明确限定只要文字的请求。',
        revisionReview,
        '制作 PPT 时，先遵循本轮显式指定的技能或所选材料预设。两者都没有时按实施、验收、进展规划、发布或通用汇报加载对应 product-pm 技能，并用 pm-report 核对生成工具。用户指定的模板优先。',
        `如需生成个人周报，默认使用北京时间 ${start} 至 ${end}，以用户明确指定的周期为准。`,
      ].join('\n')
    },
  })
}
