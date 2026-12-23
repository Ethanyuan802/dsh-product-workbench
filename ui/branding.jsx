import * as React from 'react'
import { Reading } from './reading.jsx'
import { version } from '../package.json'
import { en, zh, locale, errorKey } from './locales.js'
import { createDeliveries } from './deliveries.js'
import { pin, matches } from './selection.js'
import { Icon, FileName, Modal } from './common.jsx'
import { Compose, registerTaskExtensions } from './tasks.jsx'
import { ProjectHome } from './project-home.jsx'
import { useFillFlow } from './fill-flow.jsx'
import { useFiles } from './recent.jsx'
import { chooseWorkspace, projectSession, projectName, shortLocation, launch, readBaseline, draftStore } from './workflows.js'
import logo from './assets/product-workbench.png'
import styles from './workbench.css'

const panel = 'product-pm-workbench'
export const inject = ['slots', 'locale', 'uiWorkspace', 'workspaces', 'sessions', 'remote', 'remote.workspaceFiles', 'remote.productPmKnowledge', 'remote.workspace', 'layout', 'conversation', 'uiSession', 'sidebarRight']

function WorkbenchIcon({ size = 20 }) {
  return <img src={logo} width={size} height={size} alt="" aria-hidden="true" />
}

function keepVisible(element) {
  element?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function SaveLocation({ t, path }) {
  const [visible, setVisible] = React.useState(false)
  const { parent, leaf } = shortLocation(path)
  const label = t(visible ? 'workspace.hideLocation' : 'workspace.location')
  return <>
    <button type="button" className="pm-path pm-muted" title={label} aria-expanded={visible}
      onClick={() => setVisible(value => !value)}>
      <Icon name="folder" /><span>{t('workspace.save')}</span>
      {parent && <span className="pm-parent">{parent} /</span>}
      <span className="pm-leaf"><bdi>{leaf}</bdi></span><Icon name={visible ? 'down' : 'right'} size={12} />
    </button>
    {visible && <p className="pm-full-path">{path}</p>}
  </>
}

function SessionLink({ t, workspace, session, open, useSessionAccess }) {
  const visible = useSessionAccess(session.id, 'session/follow')
  if (!visible || !session.title) return null
  return <div className="pm-last"><span className="pm-muted">{t('latest')}</span>
    <button type="button" className="pm-link" title={session.title} onClick={() => open(workspace, session)}>
      <span>{session.title}</span><Icon name="open" />
    </button>
  </div>
}

function Project({ t, workspace, sessions, snapshot, retry, retrying, error, add, adding, canAdd, change,
  useSessionAccess, useWorkspaceAccess, service, start, remember, open, draftCache, initialReason }) {
  const allowed = useWorkspaceAccess(workspace.workspaceId, 'session/create')
  return <ProjectPanel {...{ t, workspace, sessions, snapshot, retry, retrying, error, add, adding, canAdd, change,
    useSessionAccess, service, start, remember, open, draftCache, initialReason: allowed ? initialReason : 'workspace.noAccess' }} />
}

function ProjectPanel({ t, workspace, sessions, snapshot, retry, retrying, error, add, adding, canAdd, change,
  useSessionAccess, service, start, remember, open, draftCache, initialReason }) {
  const [reading, setReading] = React.useState(null)
  const [switching, switchProject] = React.useState(false)
  const [compose, setCompose] = React.useState(null)
  const drafts = workspace && draftCache.forProject(workspace)
  const [lastDraft, saveDraft] = React.useState(() => drafts?.get('lastDraft') ?? null)
  const [focusPath, setFocusPath] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const [revision, reload] = React.useReducer(value => value + 1, 0)
  const [checked, setChecked] = React.useState(null)
  const returnTarget = React.useRef(null)
  const latest = workspace && projectSession(workspace, sessions, snapshot.archivedSessionIds)
  const stale = !!workspace && !initialReason && ((snapshot.recovered && workspace.sessionIds.length > 0 && !snapshot.freshOnly) || snapshot.state === 'error' || snapshot.state === 'loading')
  React.useEffect(() => {
    if (!stale || !service.canCheck) return
    let live = true
    service.check(workspace).then(() => { if (live) setChecked({ snapshot, ok: true }) })
      .catch(() => { if (live) setChecked({ snapshot, ok: false }) })
    return () => { live = false }
  }, [stale, snapshot, service, workspace])
  const checkedNow = checked?.snapshot === snapshot
  const reason = initialReason || (stale && (!checkedNow || !checked.ok)
    ? service.canCheck && !checkedNow ? 'workspace.checking' : 'workspace.missing' : '')
  const status = reason || (snapshot.recovered ? 'workspace.recovered' : stale ? 'workspace.cached' : '')
  const eligible = workspace?.sessionIds.filter(id => sessions.byId[id]?.cwd === workspace.path && !snapshot.archivedSessionIds?.includes(id)) ?? []
  const data = useFiles(service, workspace, !reason || (reason === 'workspace.noAccess' && !!eligible.length), revision, eligible)
  const opened = remember.opened.get(workspace?.workspaceId)
  const last = data.files.find(file => matches(opened, file))
  const choose = value => {
    if (reason) return
    returnTarget.current = document.activeElement?.closest('dialog') ? null : document.activeElement
    setCompose(value)
  }
  async function run(operation) {
    setNotice('')
    try { await operation() } catch (e) { setNotice(errorKey(e)) }
  }
  const preview = file => run(async () => {
    if (service.reading) setReading(file)
    else await service.preview(workspace, file)
    remember.opened.set(workspace.workspaceId, pin(file))
  })
  const refresh = () => { setNotice(''); reload() }
  const back = draft => {
    if (draft) { saveDraft(draft); drafts.set('lastDraft', draft) }
    setCompose(null)
    requestAnimationFrame(() => {
      const target = returnTarget.current
      const id = target?.dataset.pmTask
      if (id && target.isConnected) target.focus()
      else {
        const row = document.querySelector('.pm-file-choice[aria-pressed="true"]')
        const targetRow = row || document.getElementById('pm-recent')
        targetRow?.focus()
      }
    })
  }
  const fill = useFillFlow({ t, service, start, workspace, data, reason, drafts, refresh, canList:!!eligible.length })
  const projectHeader = <div className="pm-row pm-spread pm-project">
      <div className="pm-project-id">
        <h1><button type="button" title={t('workspace.choose')} aria-haspopup="dialog"
          disabled={!snapshot.items.length || adding} onClick={() => switchProject(true)}>
          <span>{workspace ? projectName(workspace) : t('workspace.title')}</span>
          {snapshot.items.length > 0 && <Icon name="down" size={20} />}
        </button></h1>
        {workspace && <SaveLocation t={t} path={workspace.path} />}
      </div>
      {workspace && !reason && (last && service.canPreview ? <div className="pm-last">
        <span className="pm-muted">{t('last')}</span>
        <button type="button" className="pm-link" onClick={() => preview(last)}><FileName file={last} /><Icon name="open" /></button>
      </div> : latest && <SessionLink {...{ t, workspace, useSessionAccess }} session={latest}
        open={(project, session) => run(() => open(project, session))} />)}
    </div>
  return <>
    {compose && projectHeader}
    {fill.content}
    {(status || error) && <div className="pm-row pm-warning" role="status">
      {status && <span id="pm-reason">{t(status)}</span>}
      {error && error !== status && <span>{t(error)}</span>}
      {['workspace.required', 'workspace.missing', 'workspace.changed'].includes(reason) && canAdd &&
        <button type="button" className="pm-outline" onClick={add} disabled={adding}>{t('workspace.add')}</button>}
      <button type="button" className="pm-outline" onClick={retry} disabled={retrying}>{t(retrying ? 'workspace.loading' : 'retry')}</button>
    </div>}
    {notice && <p role="alert" className="pm-warning">{t(notice)}</p>}
    {compose && workspace && <Compose {...{ t, workspace, start, back, reason, refresh, data }} canList={!!eligible.length} project={projectName(workspace)} initial={compose} drafts={drafts} files={data.files} />}
    <div hidden={!!compose || !!fill.content} className="pm-home-body">
      <ProjectHome {...{ t, workspace, service, data, refresh, reason, choose, run, start, preview, focusPath, setFocusPath,
        lastDraft, drafts, projectHeader }} {...fill.actions} canList={!!eligible.length} />
    </div>
    {reading && <Reading {...{workspace,service,t}} file={reading} close={()=>setReading(null)}/>}
    {switching && <Modal title={t('workspace.choose')} closeLabel={t('close')} close={() => switchProject(false)}>
      {snapshot.items.map(item => <button type="button" className="pm-menu" key={item.workspaceId}
        aria-pressed={item.workspaceId === workspace?.workspaceId}
        onClick={() => { switchProject(false); change(item.workspaceId) }}>
        <strong>{projectName(item)}</strong><span className="pm-muted">{item.path}</span>
      </button>)}
      {canAdd && <button type="button" className="pm-link pm-add" onClick={() => { switchProject(false); add() }}>
        <Icon name="add" /> {t('workspace.add')}</button>}
    </Modal>}
  </>
}

export function Workbench({ t, useRemoteAccess, useWorkspaces, useWorkspaceAccess, useSessions, useSessionAccess,
  service, remember, start, open, read, pick }) {
  const host = useWorkspaces(snapshot => snapshot)
  const sessions = useSessions(snapshot => snapshot)
  const allowed = useRemoteAccess('session/create')
  const canAdd = useRemoteAccess('workspace/create')
  const [selected, select] = React.useState(() => chooseWorkspace(host.items, sessions, host.archivedSessionIds, remember.id)?.workspaceId)
  const [override, replace] = React.useState()
  const [retrying, setRetrying] = React.useState(false)
  const [adding, setAdding] = React.useState(false)
  const [error, setError] = React.useState('')
  const [draftCache] = React.useState(draftStore)
  const operation = React.useRef()
  const root = React.useRef(null)
  const snapshot = override?.base === host ? override.value : host
  React.useEffect(() => {
    if (snapshot.phase === 'ready' && snapshot.state === 'idle') draftCache.retain(snapshot.items)
  }, [draftCache, snapshot])
  const workspace = selected ? snapshot.items.find(item => item.workspaceId === selected)
    : chooseWorkspace(snapshot.items, sessions, snapshot.archivedSessionIds)
  React.useEffect(() => {
    if (!selected && workspace) select(workspace.workspaceId)
  }, [selected, workspace])
  React.useEffect(() => {
    const pane = root.current
    const observer = new ResizeObserver(() => {
      if (pane.contains(document.activeElement) && pane !== document.activeElement) keepVisible(document.activeElement)
    })
    observer.observe(pane)
    return () => { observer.disconnect(); operation.current?.abort() }
  }, [])
  function change(id) {
    setError('')
    remember.id = id
    select(id)
  }
  async function retry() {
    operation.current?.abort()
    const controller = new AbortController()
    operation.current = controller
    setRetrying(true)
    setError('')
    try {
      const value = await read(controller.signal)
      value.freshOnly = host.items.length === 0
      if (!controller.signal.aborted) {
        service.recover?.(host, value)
        replace({ base: host, value })
      }
    } catch {
      if (!controller.signal.aborted) {
        service.recover?.(host, undefined)
        replace({ base: host, value: { ...host, state: 'error' } })
        setError('workspace.error')
      }
    } finally { if (!controller.signal.aborted) setRetrying(false) }
  }
  async function add() {
    setAdding(true)
    setError('')
    try {
      const chosen = await pick()
      if (chosen) { replace(undefined); change(chosen.workspaceId) }
    } catch { setError('workspace.addFailed') }
    finally { setAdding(false) }
  }
  let initialReason = ''
  if (!allowed) initialReason = 'workspace.noAccess'
  else if (!workspace) {
    if (snapshot.state === 'error') initialReason = 'workspace.error'
    else if (snapshot.phase === 'pending' || snapshot.state === 'loading') initialReason = 'workspace.loading'
    else if (snapshot.items.length) initialReason = 'workspace.changed'
    else initialReason = canAdd ? 'workspace.required' : 'workspace.denied'
  }
  const Area = workspace ? Project : ProjectPanel
  return <main ref={root} className="pm-ui product-pm-home" aria-label={t('brand.name')}
    onFocus={event => { if (event.target !== root.current) keepVisible(event.target) }}>
    <style>{styles}</style>
    <header className="pm-row pm-brand"><WorkbenchIcon size={23} /> {t('brand.name')}
      <span className="pm-muted">{t('plugin.version')} {version}</span>
    </header>
    <div className="pm-content">
      <Area key={JSON.stringify([workspace?.workspaceId, workspace?.path])}
        {...{ t, workspace, sessions, snapshot, retry, retrying, error, add, adding, canAdd, change,
          useSessionAccess, useWorkspaceAccess, service, start, remember, open, draftCache, initialReason }} />
    </div>
  </main>
}

export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(locale, { en, zh }))
  const t = ctx.locale.bind(locale)
  const service = createDeliveries(ctx)
  const remember = { opened: new Map() }
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: panel, locale, label: () => t('brand.name'),
  }, WorkbenchIcon))
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: panel, locale,
    inject: () => ({
      service, remember,
      start: async (workspace, preset, prompt, signal, files = [], guided = false, attachments = []) => {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)])
        const verify = async () => {
          for (const file of files) {
            deadline.throwIfAborted()
            await service.verify(workspace, file, deadline)
          }
          deadline.throwIfAborted()
        }
        await verify()
        return launch(ctx, workspace, preset, prompt, deadline, guided, attachments, files.length ? verify : undefined)
      },
      read: signal => readBaseline(ctx.remote, signal),
      pick: async () => {
        const path = await ctx.uiWorkspace.pickDirectory()
        return path ? ctx.workspaces.create({ path }) : null
      },
      open: (workspace, row) => service.openProjectSession(workspace, row),
    }),
  }, Workbench))
  registerTaskExtensions(ctx, locale)
}
