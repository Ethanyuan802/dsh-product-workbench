import { tasks } from './tasks.js'

export const inject = ['systemPrompt']

const beijingDate = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: 'numeric', day: 'numeric',
})

export function beijingWeek(now = new Date()) {
  const parts = Object.fromEntries(beijingDate.formatToParts(now).map(({ type, value }) => [type, value]))
  const monday = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)))
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7)
  const sunday = new Date(monday)
  sunday.setUTCDate(sunday.getUTCDate() + 6)
  return [monday, sunday].map(date => date.toISOString().slice(0, 10))
}

export function apply(ctx, { taskId }) {
  const task = tasks.find(item => item.id === taskId)
  if (!task) throw new Error('工作台常用任务预设配置无效')
  ctx.systemPrompt.section({
    name: 'product-pm-task',
    order: 90,
    text: `本会话默认任务为「${task.name}」。本轮没有另行选择技能或提出其他任务时，先通过官方 skill 工具加载 ${task.skill}，按该流程执行。用户明确选择其他技能时，按该技能处理本轮请求。`,
  })
}
