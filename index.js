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
      content: `${guidedIntake(firstQuestion)}\n\n${content}`,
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
        '收到制作 PPT 的请求时，如果本轮没有显式调用某项 PPT 技能，先加载 pm-report。以用户指定的模板为准，按场景选择相应生成工具。',
        `如需生成个人周报，默认使用北京时间 ${start} 至 ${end}，以用户明确指定的周期为准。`,
      ].join('\n')
    },
  })
}
