import * as React from 'react'
import { tasks } from '../presets/tasks.js'
import { materials } from '../presets/materials.js'
import { entries, errorKey } from './locales.js'
import { guidance, initialize, prepareTaskPrompt, weeklyBody, weeklyIssue } from './workflows.js'
import { Icon } from './common.jsx'
import { FileChecks, VersionChanges } from './selection.jsx'
import { changedFiles, pin, versionLabel, sizeLabel, draftKey, mergeAttachments, checkAttachments } from './selection.js'
import styles from './workbench.css'

function Entry({ id, t, reason, start, general = false }) {
  const description = React.useId()
  const name = t(id + '.name')
  const format = t(id + '.format')
  return <button type="button" className={general ? 'pm-link pm-general' : 'product-pm-card'}
    disabled={!!reason} data-pm-task={id} aria-label={name}
    aria-describedby={description + (reason ? ' pm-reason' : '')}
    onClick={() => start(id)}>
    {!general && <span className="pm-symbol"><Icon name={id} size={19} /></span>}
    <span className="pm-words">
      <strong>{name}</strong>
      <span id={description} className={general ? 'pm-sr' : 'pm-muted'}>
        <span className="pm-sr">{t(id + '.detail')} · </span>{format}
      </span>
    </span>
    <Icon name={general ? 'right' : 'open'} size={15} />
  </button>
}

export function TaskRail({ t, reason, start }) {
  const general = materials.find(item => item.id === 'material-general-report')
  return <div className="pm-rail">
    {[['tasks', tasks], ['materials', materials.filter(entry => entry !== general)]].map(([name, rows]) =>
      <section key={name} aria-labelledby={'pm-' + name}>
        <div className="pm-row pm-spread pm-heading">
          <h2 tabIndex={-1} id={'pm-' + name} aria-describedby={reason ? 'pm-reason' : undefined}>{t(name + '.title')}</h2>
          {name === 'materials' && <Entry general id={general.id} {...{ t, reason, start }} />}
        </div>
        <div className="pm-entries">{rows.map(({ id }) => <Entry key={id} {...{ id, t, reason, start }} />)}</div>
      </section>)}
  </div>
}

function Suggestions({ t, id, fill, guided, onGuide, pending = false, disabled = false, showExample }) {
  return <div className="pm-row pm-starters">
    <button type="button" role="switch" aria-checked={guided}
      disabled={disabled || pending} className="pm-guide"
      onClick={() => onGuide(!guided)}>
      <span className="pm-track" aria-hidden="true" />{t('task.guide')}
    </button>
    {showExample && <button type="button" disabled={disabled} className="pm-link" onClick={() => fill(t(id + '.example'))}>{t('example')}</button>}
  </div>
}

function resolveDraft(drafts, id, file, resume = false) {
  const saved = drafts.get(draftKey(id, file))
  if (saved) {
    // An explicit resume may restore the same selected files, never a project-wide grant.
    const sameFile = file && saved.scope === 'files' && saved.selected.length === 1 && saved.selected[0].path === file.path
    const needsChoice = !resume && !sameFile && (file || saved.scope === 'files' || saved.attachments.length)
    return { ...saved, scope: saved.scope === 'project' ? 'input' : saved.scope,
      reconfirm: saved.scope === 'project', needsChoice:!!needsChoice }
  }
  return { draft: '', scope: file ? 'files' : 'input', selected: file ? [pin(file)] : [],
    guided: false, attachments: [], mode: 'auto', plan: false }
}

export function Compose({ t, initial, files, start, back, reason, drafts, workspace, data, canList, project, refresh }) {
  const [id, setId] = React.useState(initial.id)
  const source = id === initial.id ? initial.file : undefined
  const key = draftKey(id, source)
  const [editor, edit] = React.useState(() => resolveDraft(drafts, id, source, initial.resume))
  const { draft, scope, selected, guided, attachments, mode, plan, reconfirm } = editor
  const [busy, setBusy] = React.useState(false)
  const [checking, setChecking] = React.useState(false)
  const [failure, setFailure] = React.useState('')
  const [duplicates, setDuplicates] = React.useState([])
  const [unavailable, markUnavailable] = React.useState(null)
  const picker = React.useRef(null)
  const heading = React.useRef(null)
  const field = React.useRef(null)
  const pending = React.useRef()
  const locked = busy || checking
  React.useLayoutEffect(() => {
    heading.current.focus()
    return () => pending.current?.abort()
  }, [])
  React.useEffect(() => {
    let live = true
    markUnavailable(null)
    if (attachments.length) checkAttachments(attachments).then(file => { if (live) markUnavailable(file) })
    return () => { live = false }
  }, [attachments])
  function update(next) {
    const value = { ...editor, ...next }
    drafts.set(key, value)
    edit(value)
    setFailure('')
  }
  function switchTask(next) {
    edit(resolveDraft(drafts, next, next === initial.id ? initial.file : undefined))
    setId(next)
    setDuplicates([])
    setFailure('')
  }
  async function addFiles(event) {
    const batch = Array.from(event.currentTarget.files || [])
    event.currentTarget.value = ''
    if (!batch.length || locked) return
    const controller = new AbortController()
    pending.current = controller
    setChecking(true)
    setDuplicates([])
    try {
      const result = await mergeAttachments(attachments, batch)
      if (controller.signal.aborted) return
      update({ attachments: result.files })
      setDuplicates(result.duplicates)
    } catch { setFailure('attachRead') }
    finally { setChecking(false) }
  }
  const outline = t(id + '.outline').split('\n').filter(Boolean)
  const fields = t(id + '.recommendedFields').split('\n').filter(Boolean)
  const template = materials.find(item => item.id === id)?.templateId
  const changes = data.loading ? [] : changedFiles(selected, files)
  const missing = scope === 'files' && ((!selected.length && !attachments.length) || changes.length > 0 || (data.loading && selected.length > 0))
  async function enter() {
    if (locked || missing || reason || unavailable || editor.needsChoice) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setFailure('')
    try {
      const bad = await checkAttachments(attachments)
      controller.signal.throwIfAborted()
      if (bad) { markUnavailable(bad); return }
      const sources = scope === 'files' ? selected : []
      const notes = [template && mode !== 'auto' && t('deck.' + mode + 'Text'), template && plan && t('deck.planText')].filter(Boolean)
      const prompt = prepareTaskPrompt(t, { scope: scope === 'files' && !sources.length ? 'input' : scope, files: sources,
        draft: notes.length ? [draft, ...notes].filter(Boolean).join('\n\n') : draft })
      await start(workspace, id, prompt, controller.signal, sources, guided, attachments)
      if (!controller.signal.aborted) {
        drafts.delete(key)
        const last = drafts.get('lastDraft')
        if (last && draftKey(last.id, last.file) === key) drafts.delete('lastDraft')
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setFailure(error.message === 'DRAFT_EXISTS' ? 'task.keep' : errorKey(error, 'task.failed'))
        if (selected.length && ['WORKSPACE_CHANGED','VERSION_UNKNOWN','INVALID_FILE'].includes(error.message)) refresh()
      }
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }
  return <section className="pm-compose">
    <div className="pm-row pm-spread">
      <button type="button" className="pm-link" onClick={() => back(drafts.get(key) ? { id, file:source, resume:true, displayFile:scope === 'files' ? selected[0] : null } : null)} disabled={locked}>‹ {t('back')}</button>
      <select aria-label={t('task.switch')} value={id} disabled={locked} onChange={event => switchTask(event.target.value)}>
        {entries.map(item => <option key={item.id} value={item.id}>{t(item.id + '.name')}</option>)}
      </select>
    </div>
    <div className="pm-row pm-title" aria-live="polite"><h2 tabIndex={-1} ref={heading}>{t(id + '.name')}</h2>
      <span className="pm-accent">{t(id + '.format')}</span></div>
    <p>{t(id + '.detail')}</p>
    {!!fields.length && <p className="pm-muted">{t('task.fields')} · {fields.join(' / ')}</p>}
    {outline.length > 0 && <details key={id} className="pm-outline-list">
      <summary>{t('task.outline')} · {outline.length}</summary>
      <ol>{outline.map((line, index) => <li key={index}>{line}</li>)}</ol>
    </details>}
    {template && <div className="pm-deck">
      <label>{t('deck.mode')} <select value={mode} disabled={locked} onChange={event => update({ mode:event.target.value })}>
        {['auto', 'discussion', 'full'].map(value => <option key={value} value={value}>{t('deck.' + value)}</option>)}
      </select></label>
      <p className="pm-muted">{t('deck.' + mode + 'Hint')}</p>
      <label><input type="checkbox" checked={plan} disabled={locked} onChange={event => update({plan:event.target.checked})} /> {t('deck.plan')}</label>
    </div>}
    <div className="pm-editor">
      {scope === 'files' && selected.length > 0 && <div className="pm-source-tags">
        {selected.map(file => <span key={file.path} title={file.version}><bdi>{file.name}</bdi> · {versionLabel(file) || t('unknown')}</span>)}
      </div>}
      <textarea ref={field} aria-label={t('task.prompt')} value={draft} disabled={locked}
        rows={draft.length > 200 ? 9 : draft.length > 90 ? 6 : 4}
        placeholder={t('task.placeholder')} onChange={event => update({draft:event.target.value})} />
      <Suggestions t={t} id={id} guided={guided} disabled={locked} showExample={!draft.trim()}
        onGuide={value => update({guided:value})}
        fill={value => { update({draft:value}); field.current.focus() }} />
      {attachments.length > 0 && <div className="pm-row pm-attachments" aria-live="polite">
        <span className="pm-muted">{t('attachCount')} {attachments.length} · {sizeLabel(attachments.reduce((sum, f) => sum + f.size, 0))}</span>
        {attachments.map((file, index) => <button key={index} type="button" disabled={locked}
          aria-label={t('scope.remove') + ' ' + file.name + ' ' + (index + 1)} title={file.name}
          onClick={() => { update({attachments:attachments.filter((_, i) => i !== index)}); setDuplicates([]); field.current.focus() }}>
          <Icon name="file" /><bdi>{file.name}</bdi><span>{attachments.filter(f => f.name === file.name).length > 1 && '#' + (index + 1) + ' · '}{sizeLabel(file.size)}</span><span aria-hidden="true">×</span>
        </button>)}
      </div>}
      {unavailable && <p role="alert" className="pm-warning"><bdi>{unavailable.name}</bdi> · {t('attachRead')}</p>}
      {checking && <p className="pm-muted" role="status">{t('attachChecking')}</p>}
      {duplicates.length > 0 && <p role="status" className="pm-muted">{t('attachDuplicates')} · {duplicates.join('、')}</p>}
      {new Set(attachments.map(file => file.name)).size < attachments.length && <p className="pm-muted">{t('attachSameName')}</p>}
      {editor.needsChoice && <div className="pm-warning pm-changes" role="status">
        <div>{t('scope.prior')}</div>
        <div className="pm-row">
          <button type="button" className="pm-link" disabled={locked} onClick={() => update({needsChoice:false})}>{t('scope.keep')}</button>
          <button type="button" className="pm-link" disabled={locked}
            onClick={() => update({needsChoice:false, attachments:[], selected:source ? [pin(source)] : [], scope:source ? 'files' : 'input'})}>
            {t(source ? 'scope.baseOnly' : 'scope.inputOnly')}</button>
        </div>
      </div>}
      {reconfirm && <p className="pm-warning">{t('scope.reconfirm')}</p>}
      <div className="pm-row pm-spread pm-editor-actions">
        <div className="pm-row">
          <label>{t('scope.title')} <select aria-label={t('scope.title')} value={scope} disabled={locked}
            onChange={event => update({scope:event.target.value, reconfirm:false})}>
            {['input', 'files', 'project'].map(key => <option key={key} value={key}>{t('scope.' + key)}</option>)}
          </select></label>
          <input ref={picker} hidden type="file" multiple disabled={locked} onChange={addFiles} />
          <button type="button" className="pm-link" disabled={locked} onClick={() => picker.current.click()}>
            <Icon name="file" />{t('scope.choose')}
          </button>
        </div>
        {busy && <button type="button" className="pm-link" onClick={() => { pending.current?.abort(); setBusy(false) }}>{t('cancel')}</button>}
        <button type="button" className="pm-primary" disabled={locked || !!reason || missing || !!unavailable || !!editor.needsChoice} onClick={enter}>
          {t(busy ? 'task.wait' : 'task.next')} <Icon name="right" />
        </button>
      </div>
      {scope === 'project' && <p role="status" className="pm-source-hint">{t('scope.allow')} · <bdi>{project}</bdi></p>}
      {scope === 'files' && <>
        <VersionChanges {...{ t, changes, selected }} disabled={locked} onSelect={value => update({selected:value})} />
        <fieldset className="pm-checks" aria-label={t('scope.list')} disabled={locked}>
          <div className="pm-row pm-spread">
            <strong>{t('scope.list')} · <bdi>{project}</bdi> · {t('rootOnly')}{selected.length > 0 && ' · ' + t('selected') + ' ' + selected.length}</strong>
            <button type="button" className="pm-link" disabled={data.loading} onClick={refresh}>{t('refresh')}</button>
          </div>
          <FileChecks {...{t, files, selected}} onSelect={value => update({selected:value})} />
          <div role="status" className="pm-muted">
            {data.loading ? t('diag.loading') : data.error ? t(data.error) :
              attachments.length > 0 && !selected.length ? t('scope.localOnly') : !canList ? t('scope.noSession') :
              !files.length && !data.limited ? t('scope.empty') : !selected.length && missing ? t('scope.pick') : null}
            {data.limited && t('limited')}
          </div>
        </fieldset></>}
    </div>
    {failure && <p className="pm-warning" role="alert">{t(failure)}</p>}
    <p className="pm-muted">{t(attachments.length ? 'scope.local' : 'task.note')}</p>
  </section>
}

// RC5 exposes a session-scoped dock above the real editor. Keep the native
// workspace/preset switchers and never replace host-owned DOM or send text.
export function TaskDock({ t, session, input, useProjection, fillDraft, sessionKey, syncGuide }) {
  const id = useProjection('agentPreset')
  if (!session.blank || !entries.some(item => item.id === id)) return null
  return <BlankTask key={sessionKey + '/' + id} {...{ t, id, input, fillDraft, syncGuide }} />
}

function BlankTask({ t, id, input, fillDraft, syncGuide }) {
  const [failed, setFailed] = React.useState(false)
  const [state, setState] = React.useState({ enabled: false, pending: true })
  const request = React.useRef(0)
  const sync = async enabled => {
    const current = ++request.current
    setState(old => ({ enabled: old.enabled, pending: true }))
    try {
      const value = await syncGuide(id, enabled)
      if (current === request.current) setState({ enabled: value })
    } catch {
      if (current === request.current) setState(old => ({ enabled: old.enabled, error: true }))
    }
  }
  React.useEffect(() => {
    sync()
    return () => { ++request.current }
  }, [id])
  const empty = input.phase === 'plain' && input.draft === '' && !input.attachmentIds.length
  return <section className="pm-ui pm-dock"><style>{styles}</style>
    <div className="pm-row"><h2>{t(id + '.name')}</h2><span className="pm-accent">{t(id + '.format')}</span></div>
    <p className="pm-muted">{t(id + '.detail')}</p>
    <Suggestions t={t} id={id} guided={state.enabled} pending={state.pending} disabled={!!state.error}
      onGuide={sync} showExample={empty} fill={value => {
        try { fillDraft(value); setFailed(false) } catch { setFailed(true) }
      }} />
    {state.error && <p role="alert" className="pm-warning">{t('GUIDE_FAILED')} <button type="button"
      className="pm-link" onClick={() => sync()}>{t('task.retryGuide')}</button></p>}
    {failed && empty && <p role="alert">{t('task.keep')}</p>}
  </section>
}

export function WeeklyCopy({ t, useProjection, useChat, turn, seq }) {
  const id = useProjection('agentPreset')
  const body = useChat(snapshot => id === 'task-weekly' ? weeklyBody(snapshot, turn.turn ?? turn, seq) : '')
  const [result, setResult] = React.useState('')
  const issue = useChat(snapshot => id === 'task-weekly' && !body ? weeklyIssue(snapshot, turn.turn ?? turn, seq) : '')
  if (!body) return issue ? <div className="pm-ui"><style>{styles}</style><p className="pm-warning">{t(issue)}</p></div> : null
  return <div className="pm-ui pm-row"><style>{styles}</style>
    <button type="button" className="pm-outline" onClick={async () => {
      try { await navigator.clipboard.writeText(body); setResult('copy.done') }
      catch { setResult('copy.failed') }
    }}>{t('copy.body')}</button>
    {result && <span role="status">{t(result)}</span>}
  </div>
}

export function registerTaskExtensions(ctx, locale) {
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: 'product-pm-task', locale,
    inject: sessionId => ({
      sessionKey: sessionId,
      syncGuide: (preset, enabled) => guidance(ctx, sessionId, preset, enabled),
      fillDraft(prompt) {
        initialize(ctx, sessionId, prompt)
        const binding = ctx.sessions.binding(sessionId)
        ctx.conversation.input.for(binding.ctx).focus()
      },
    }),
  }, TaskDock))
  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: 'product-pm-weekly-copy', locale,
  }, WeeklyCopy))
}
