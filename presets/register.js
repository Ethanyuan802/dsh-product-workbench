import { materials } from './materials.js'
import { tasks } from './tasks.js'

export function registerPresets(ctx) {
  ctx.effect(async function* () {
    const standard = [...ctx.loader.entries()].find(({ options }) =>
      options.id === 'preset-standard' && options.name === '@deepseek-ai/dsh-agent-preset')
    const rows = standard?.options.config?.plugins
    if (!Array.isArray(rows)) throw new Error('未找到官方 Web 标准预设')

    const groups = [
      { kind: 'task', entries: tasks, order: 10 },
      { kind: 'material', entries: materials, order: 20 },
    ]
    for (const { kind, entries, order } of groups) {
      for (const [index, entry] of entries.entries()) {
        yield await ctx.agentPresets.register({
          id: entry.id,
          name: entry.name,
          description: entry.detail,
          order: order + index,
          plugins: [
            ...rows,
            {
              id: `product-pm-${kind}`,
              name: `dsh-product-workbench/${kind}`,
              config: { [`${kind}Id`]: entry.id },
            },
          ],
        })
      }
    }
  }, 'Product workbench presets')
}
