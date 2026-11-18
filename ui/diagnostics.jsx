import * as React from 'react'
import { version } from '../package.json'

const phases = { pending: '等待依赖', loading: '载入中', active: '已启用', failed: '启动失败', unloading: '正在卸载' }

const capabilities = [
  ['product-pm-workbench', '材料助手'],
  ['product-pm-knowledge', '知识库'],
  ['product-pm-office', 'Office'],
  ['product-pm-channels', '钉钉和微信'],
]

function Diagnostics({ read }) {
  const [status, setStatus] = React.useState({ state: 'idle' })
  async function refresh() {
    setStatus({ state: 'pending' })
    try {
      const plugins = await read()
      setStatus({ state: 'ready', plugins })
    } catch {
      setStatus({ state: 'unavailable' })
    }
  }

  return <section aria-labelledby="workbench-diagnostics-title">
    <h3 id="workbench-diagnostics-title">产品工作台诊断</h3>
    <p>工作台插件版本 {version}</p>
    <button type="button" disabled={status.state === 'pending'} onClick={refresh}>检查能力状态</button>
    {status.state === 'unavailable' && <p role="status">当前无法读取官方插件状态。</p>}
    {status.state === 'ready' && <ul>
      {capabilities.map(([id, label]) => {
        const row = status.plugins.find(plugin => plugin.patchId === id || plugin.id === id)
        const state = row?.enabled ? phases[row.fiberPhase] ?? '未装载' : '未启用'
        return <li key={id}>{label} · {state}</li>
      })}
    </ul>}
  </section>
}

export const inject = ['slots']

export function apply(ctx) {
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item', id: 'product-pm-workbench-diagnostics',
    inject: () => ({
      read: async () => {
        const method = 'pluginManager/listPlugins'
        const rpcId = crypto.randomUUID()
        const response = await fetch(new URL(`api/${method}`, document.baseURI), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args: {} } }),
          signal: AbortSignal.timeout(5000),
        })
        if (!response.ok) throw new Error('Plugin inventory unavailable')
        const message = await response.json()
        if (message.rpcId !== rpcId || !message.result?.ok || !Array.isArray(message.result.value)) {
          throw new Error('Plugin inventory unavailable')
        }
        return message.result.value
      },
    }),
  }, Diagnostics))
}
