import * as React from 'react'
import { version } from '../package.json'
import { locale, errorKey } from './locales.js'
import { createDeliveries } from './deliveries.js'
import { projectName } from './workflows.js'
import styles from './workbench.css'

const phases = { pending: 'pending', loading: 'loading', active: 'active', failed: 'startFailed', unloading: 'unloading' }
const capabilities = ['workbench', 'knowledge', 'office', 'channels']

export function Diagnostics({ t, read, smoke, useWorkspaces }) {
  const [inventory, update] = React.useState({})
  const [selected, select] = React.useState('')
  const [test, result] = React.useState({})
  const snapshot = useWorkspaces(value => value)
  const workspace = snapshot.items.find(item => item.workspaceId === selected)
  async function refresh() {
    update({ pending: true })
    try { update({ plugins: await read() }) }
    catch { update({ failed: true }) }
  }
  async function check() {
    if (!workspace || test.pending) return
    result({ pending: true })
    try { result({ name: await smoke(workspace), path: workspace.path }) }
    catch (error) { result({ error: errorKey(error), path: workspace.path }) }
  }
  return <section className="pm-ui pm-diagnostics" aria-labelledby="workbench-diagnostics-title">
    <style>{styles}</style>
    <h3 id="workbench-diagnostics-title">{t('diag.title')}</h3>
    <p className="pm-muted">{t('plugin.version')} {version}</p>
    <button type="button" className="pm-outline" disabled={inventory.pending} onClick={refresh}>
      {t(inventory.pending ? 'diag.wait' : inventory.failed ? 'retry' : 'diag.load')}
    </button>
    {inventory.failed && <p role="alert">{t('diag.failed')}</p>}
    {inventory.plugins && <ul aria-live="polite">
      {capabilities.map(key => {
        const id = 'product-pm-' + key
        const row = inventory.plugins.find(plugin => plugin.patchId === id || plugin.id === id)
        const phase = !row ? 'unknown' : row.enabled ? phases[row.fiberPhase] ?? 'unknown' : 'off'
        return <li key={id}>{t('diag.' + key)} · {t('diag.' + phase)}</li>
      })}
    </ul>}
    <p className="pm-muted">{t('diag.info')}</p>
    <div className="pm-row">
      <label>{t('workspace.title')} <select value={selected} disabled={test.pending}
        onChange={event => { select(event.target.value); result({}) }}>
        <option value="">{t('workspace.choose')}</option>
        {snapshot.items.map(item => <option key={item.workspaceId} value={item.workspaceId}>{projectName(item)} · {item.path}</option>)}
      </select></label>
      <button type="button" className="pm-primary" disabled={!workspace || test.pending || snapshot.state !== 'idle'} onClick={check}>
        {t(test.pending ? 'diag.wait' : 'diag.run')}
      </button>
    </div>
    {workspace && <p className="pm-muted">{t('workspace.save')} {workspace.path}</p>}
    {snapshot.state !== 'idle' && <p role="status">{t(snapshot.state === 'error' ? 'workspace.error' : 'workspace.loading')}</p>}
    {snapshot.state === 'idle' && !snapshot.items.length && <p>{t('workspace.required')}</p>}
    {test.path === workspace?.path && test.name && <p role="status">{t('diag.done')} · {test.name}</p>}
    {test.path === workspace?.path && test.error && <p className="pm-warning" role="alert">{t(test.error)}</p>}
  </section>
}

export const inject = ['slots', 'locale', 'sessions', 'workspaces', 'remote', 'remote.workspaceFiles', 'remote.productPmKnowledge', 'sidebarRight']

export function apply(ctx) {
  const { smokeTest } = createDeliveries(ctx)
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item', id: 'product-pm-workbench-diagnostics', locale,
    inject: () => ({
      smoke: smokeTest,
      read: async () => {
        const method = 'pluginManager/listPlugins'
        const rpcId = crypto.randomUUID()
        const response = await fetch(new URL('api/' + method, document.baseURI), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args: {} } }),
          signal: AbortSignal.timeout(5000),
        })
        if (!response.ok) throw new Error('UNAVAILABLE')
        const message = await response.json()
        if (message.rpcId !== rpcId || !message.result?.ok || !Array.isArray(message.result.value)) throw new Error('UNAVAILABLE')
        return message.result.value
      },
    }),
  }, Diagnostics))
}
