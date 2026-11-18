import * as React from 'react'
import { materials } from '../presets/materials.js'
import { version } from '../package.json'
import { en, zh } from './locales.js'
import { tasks } from '../presets/tasks.js'
import logo from './assets/product-workbench.png'
import styles from './workbench.css'

const panel = 'product-pm-workbench'
const locale = 'productPmWorkbench'

export const inject = ['slots', 'locale', 'uiWorkspace']

function WorkbenchIcon({ size = 20 }) {
  return <img src={logo} width={size} height={size} alt="" aria-hidden="true" />
}

function MaterialAssistant({ t, canStart, start }) {
  return <section aria-labelledby="product-pm-materials-title">
    <h2 id="product-pm-materials-title">{t('materials.title')}</h2>
    <p className="product-pm-muted">{t('materials.hint')}</p>
    <div className="product-pm-tasks">
      {materials.map(({ id }) => <button key={id} type="button" disabled={!canStart}
        className="product-pm-card product-pm-material"
        onClick={() => start(id)}>
        <strong>{t(`materials.${id}.name`)}</strong>
        <span className="product-pm-muted">{t(`materials.${id}.detail`)}</span>
        <span className="product-pm-format">{t('materials.format')}</span>
      </button>)}
    </div>
  </section>
}

function Workbench({ t, useRemoteAccess, useWorkspaces, start }) {
  const allowed = useRemoteAccess('session/create')
  const workspaceStatus = useWorkspaces(snapshot => {
    if (snapshot.items.length > 0) return undefined
    if (snapshot.state === 'error') return 'workspace.error'
    return snapshot.phase === 'pending' ? 'workspace.loading' : 'workspace.required'
  })
  const status = allowed ? workspaceStatus : 'workspace.noAccess'
  const canStart = !status
  return <main className="product-pm-home" aria-label={t('brand.name')}>
    <style>{styles}</style>
    <div className="product-pm-content">
      <header className="product-pm-brand">
        <WorkbenchIcon size={64} />
        <h1>{t('brand.name')}</h1>
      </header>
      <section aria-labelledby="product-pm-tasks-title">
        <h2 id="product-pm-tasks-title">{t('tasks.title')}</h2>
        <p className="product-pm-muted">{t('tasks.hint')}</p>
        {status && <p role="status" className="product-pm-muted">{t(status)}</p>}
        <div className="product-pm-tasks">
          {tasks.map(({ id }) => <button key={id}
            className="product-pm-card product-pm-task" type="button" disabled={!canStart}
            onClick={() => start(id)}>
            <strong>{t(`tasks.${id}.label`)}</strong>
            <span className="product-pm-muted">{t(`tasks.${id}.detail`)}</span>
          </button>)}
        </div>
      </section>
      <MaterialAssistant t={t} canStart={canStart} start={start} />
      <section aria-labelledby="product-pm-plugin-info-title">
        <h2 id="product-pm-plugin-info-title">{t('plugin.info')}</h2>
        <dl className="product-pm-plugin-info">
          <dt>{t('plugin.version')}</dt>
          <dd>{version}</dd>
        </dl>
      </section>
    </div>
  </main>
}

export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(locale, {
    en,
    zh,
  }))
  const t = ctx.locale.bind(locale)
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: panel, locale, label: () => t('brand.name'),
  }, WorkbenchIcon))
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: panel, locale,
    inject: () => ({
      start: agentPreset => ctx.uiWorkspace.startSession(undefined, { agentPreset }),
    }),
  }, Workbench))
}
