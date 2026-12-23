import * as React from 'react'
import { entries, errorKey } from './locales.js'
import { FileName, Icon, Modal } from './common.jsx'
import { preparePrompt, validRelativePath } from './workflows.js'
import { FileChecks, VersionChanges } from './selection.jsx'
import { changedFiles, knownVersion, pin, moveFile, versionLabel, sizeLabel } from './selection.js'

export function useFiles(service, workspace, active, revision, eligible) {
  const [state, setState] = React.useState({ files: [], loading: false })
  const sessionKey = JSON.stringify(eligible)
  React.useEffect(() => {
    if (!active || !workspace) { setState({ files: [], loading: false }); return }
    const controller = new AbortController()
    const { signal } = controller
    setState(old => ({ files: old.files, loading: true }))
    service.list(workspace, signal).then(list => {
      if (!signal.aborted) setState({
        files: list.filter(file => file.workspaceId === workspace.workspaceId && (!file.workspacePath || file.workspacePath === workspace.path) && validRelativePath(file.path)),
        limited: list.truncated,
      })
    }).catch(error => {
      if (!signal.aborted) setState({ files: [], error: errorKey(error, 'READ_FAILED') })
    })
    return () => controller.abort()
  }, [active, workspace?.workspaceId, workspace?.path, sessionKey, revision, service])
  return state
}

function Time({ file }) {
  const date = new Date(file.updatedAt)
  if (file.updatedAt == null || !Number.isFinite(date.valueOf())) return null
  return <time className="pm-muted" dateTime={date.toISOString()} title={date.toLocaleString()}>
    {new Intl.DateTimeFormat(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)}
  </time>
}

function FileMark({ file }) {
  const type = file.name.split('.').at(-1).toLowerCase()
  return <span className={'pm-symbol pm-' + type}><Icon name={type === 'xlsx' ? 'sheet' : type === 'pptx' ? 'material-product-launch-plan' : 'file'} size={18} /></span>
}

function Summary({ file, t, service, workspace }) {
  const [text, setText] = React.useState(file.summary)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const request = React.useRef()
  React.useEffect(() => () => request.current?.abort(), [])
  async function load() {
    setBusy(true)
    const controller = new AbortController()
    request.current = controller
    setError('')
    try {
      const result = await service.loadSummary(workspace, file, controller.signal)
      if (!controller.signal.aborted) setText(result || t('summaryEmpty'))
    } catch (err) { if (!controller.signal.aborted) setError(errorKey(err, 'READ_FAILED')) }
    finally { if (!controller.signal.aborted) setBusy(false) }
  }
  if (text) return <p className="pm-summary">{text}</p>
  return service.loadSummary && <div className="pm-row">
    <button type="button" className="pm-link" disabled={busy} onClick={load}>{t(busy ? 'filesLoading' : 'summary')}</button>
    {error && <span role="alert">{t(error)}</span>}
  </div>
}

function filterFiles(files, query) {
  const term = query.trim().toLowerCase()
  return files.filter(file => file.path.toLowerCase().includes(term))
}

function Review({ t, workspace, data, start, refresh, close, review, setReview }) {
  const { files, loading } = data
  const { selected, search, draft } = review
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState('')
  const request = React.useRef()
  React.useEffect(() => () => request.current?.abort(), [])
  const rows = filterFiles(files, search)
  const changes = loading ? [] : changedFiles(selected, files)
  const count = Array.from(draft.trim()).length
  const pdf = selected.some(file => /\.pdf$/iu.test(file.path))
  const pair = !pdf && selected.length === 2 && selected[0].path.split('.').pop().toLowerCase() === selected[1].path.split('.').pop().toLowerCase()
  const blocked = pending || loading || !!changes.length || selected.length < 2 || count > 800
  function update(patch) { setReview({ ...review, ...patch, edited:review.edited || !('search' in patch) }); setError('') }
  function onSelect(next) { update({ selected:next }) }
  async function enter() {
    if (blocked) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setError('')
    try {
      const prompt = preparePrompt(t, { scope: 'files', files: selected, review: true, draft })
      await start(workspace, 'standard', prompt, controller.signal, selected)
      if (!controller.signal.aborted) { setReview(null); close() }
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(errorKey(e, 'task.failed'))
        if (['WORKSPACE_CHANGED','VERSION_UNKNOWN','INVALID_FILE'].includes(e.message)) refresh()
      }
    } finally { if (!controller.signal.aborted) setPending(false) }
  }
  return <Modal title={t('compare')} close={() => { request.current?.abort(); close() }} closeLabel={t(pending ? 'cancel' : 'close')}>
    <div className="pm-review">
      <p className="pm-muted">{t('compareHint')}</p>
      <label>{t('reviewDecisionLabel')}
        <textarea disabled={pending} value={draft} rows={2} placeholder={t('reviewDecisionHint')}
          onChange={event => update({ draft:event.target.value })} /></label>
      {count > 800 && <p role="alert" className="pm-warning">{t('REVIEW_TOO_LONG')}</p>}
      <div className="pm-row pm-spread"><strong>{t('selected')} · {selected.length}</strong>
        <button type="button" className="pm-link" disabled={pending || !selected.length} onClick={() => onSelect([])}>{t('clear')}</button></div>
      <VersionChanges {...{ t, changes, selected, onSelect }} disabled={pending}/>
      <div className="pm-review-order">
        {selected.map((item, i) => <div className="pm-order" key={item.path}>
          <div className="pm-row"><strong className="pm-accent">{i === 0 ? t('baseline') : t('revised') + ' ' + i}</strong>
            <FileName file={item} /><span className="pm-muted" title={item.version}>{versionLabel(item)}</span></div>
          <div className="pm-row">
            <label><input type="checkbox" disabled={pending} checked={!!item.archived}
              onChange={event => onSelect(selected.map(row => row === item ? {...item, archived:event.target.checked} : row))} /> {t('reference')}</label>
            {!!i && <button type="button" disabled={pending} className="pm-link" onClick={() => onSelect(moveFile(selected, i, 0))}>{t('asBase')}</button>}
            {i > 1 && <button type="button" disabled={pending} className="pm-link" onClick={() => onSelect(moveFile(selected, i, i-1))}>{t('up')}</button>}
            {i < selected.length - 1 && <button type="button" disabled={pending} className="pm-link" onClick={() => onSelect(moveFile(selected, i, i+1))}>{t('down')}</button>}
            <button type="button" disabled={pending} className="pm-link" onClick={() => onSelect(selected.filter(row => row !== item))}>{t('remove')}</button>
          </div>
        </div>)}
      </div>
      <div className="pm-row pm-lookup">
        <input type="search" disabled={pending} value={search} aria-label={t('search')} placeholder={t('search')}
          onChange={event => update({search:event.target.value})} />
        {search && <button type="button" disabled={pending} className="pm-link" onClick={() => update({search:''})}>{t('clearFilter')}</button>}
        <button type="button" className="pm-icon" title={t('refresh')} aria-label={t('refresh')} disabled={pending || loading} onClick={refresh}><Icon name="refresh" /></button>
      </div>
      <fieldset className="pm-checks" disabled={pending || loading} aria-label={t('scope.list')}>
        <FileChecks {...{t, selected, onSelect}} files={rows} />
        {!rows.length && <p>{t(loading ? 'filesLoading' : data.error || 'findEmpty')}</p>}
      </fieldset>
      <p className="pm-muted">{t(!selected.length ? 'reviewBase' : selected.length < 2 ? 'reviewPick' : pair ? 'reviewPair' : 'reviewOffice')} {pdf && t('reviewPDF')}</p>
      {selected.length > 12 && <p className="pm-muted">{t('reviewBatches')} · {Math.ceil((selected.length - 1) / 11)}</p>}
      {error && <p className="pm-warning" role="alert">{t(error)}</p>}
      <div className="pm-row pm-spread"><span className="pm-muted">{t('task.note')}</span>
        <button type="button" className="pm-primary" disabled={blocked} onClick={enter}>{t(pending ? 'task.wait' : 'task.next')} <Icon name="right" /></button>
      </div>
    </div>
  </Modal>
}

export function Recent({ t, workspace, service, data, refresh, reason, choose, run, start, preview, focusPath, setFocusPath, lastDraft, canList, drafts }) {
  const [all, setAll] = React.useState(false)
  const [search, setSearch] = React.useState('')
  const [mode, setMode] = React.useState('')
  const [review, changeReview] = React.useState(() => drafts?.get('review') ?? null)
  function setReview(next) {
    changeReview(next)
    if (next?.edited && (next.selected.length || next.draft.trim())) drafts?.set('review', next)
    else drafts?.delete('review')
  }
  const [pinned, setPinned] = React.useState(null)
  const { files, loading, error, limited } = data
  const rows = all ? filterFiles(files, search) : files.slice(0, 4)
  const file = rows.find(item => item.path === focusPath) || rows[0]
  function close() {
    if (mode === 'compare' && (!review?.edited || (!review.selected.length && !review.draft.trim()))) setReview(null)
    setMode('')
  }
  const canRead = !!workspace && (!reason || reason === 'workspace.noAccess')
  function compare() {
    const others = review?.selected.filter(item => item.path !== file.path) ?? []
    const current = review?.selected.find(item => item.path === file.path)
    if (!review || review.selected[0]?.path !== file.path)
      setReview({ ...review, selected:[current ?? pin(file), ...others], search, draft:review?.draft ?? '' })
    setMode('compare')
  }
  function next() { setPinned(pin(file)); setMode('next') }
  return <section className="pm-recent" aria-labelledby="pm-recent">
    <div className="pm-row pm-spread pm-heading">
      <h2 tabIndex={-1} id="pm-recent">{t('current')}</h2>
      <button type="button" className="pm-link pm-new" disabled={!!reason} onClick={() => { setPinned(null); setMode('next') }}>
        <Icon name="add" />{t('newTask')}
      </button>
    </div>
    {!reason && lastDraft && <button type="button" className="pm-link pm-resume-draft" onClick={() => choose(lastDraft)}>
      <strong>{t('resumeDraft')}</strong> · {t(lastDraft.id + '.name')} {lastDraft.displayFile && <><FileName file={lastDraft.displayFile} /><span title={lastDraft.displayFile.version}>· {versionLabel(lastDraft.displayFile)}</span></>}<Icon name="right" /></button>}
    {!reason && review && !mode && <div className="pm-row pm-spread pm-pending">
      <button type="button" className="pm-link" onClick={() => setMode('compare')}>
        <strong>{t('reviewPending')} · {review.selected.length}</strong>{review.selected[0] && <FileName file={review.selected[0]} />}<Icon name="right" /></button>
      <button type="button" className="pm-link" onClick={() => setReview(null)}>{t('remove')}</button>
    </div>}
    {canRead && (loading ? <p role="status">{t('filesLoading')}</p>
      : error ? <p className="pm-warning" role="alert">{t(error)} <button type="button" className="pm-link" onClick={refresh}>{t('retry')}</button></p>
      : !files.length ? <div className="pm-brief pm-empty">
        <p>{t(reason && !canList ? 'scope.noSession' : reason ? 'noFiles' : workspace.sessionIds.length ? 'noFiles' : 'newProject')}</p>
        {!reason && <p className="pm-muted">{t('firstHint')}</p>}
        <button className="pm-link" type="button" onClick={refresh}><Icon name="refresh" />{t('refresh')}</button>
      </div> : <>
        {file && <article className="pm-brief">
          <div className="pm-row pm-spread">
            <div className="pm-row pm-head-file"><FileMark file={file} /><h3><FileName file={file} /></h3></div>
            {file.sessionId && <button type="button" className="pm-link" title={file.sessionTitle || t('original')}
              onClick={() => run(() => service.openSession(workspace, file))}>{t('original')} <Icon name="open" /></button>}
          </div>
          <div className="pm-row pm-muted">
            <span>{t('origin.' + (file.origin || 'unknown'))}</span><Time file={file} />
            {Number.isFinite(file.size) && <span>{sizeLabel(file.size)}</span>}
            {knownVersion(file) && <span title={file.version}>{t('plugin.version')} {versionLabel(file)}</span>}
          </div>
          {!knownVersion(file) ? <p role="alert" className="pm-warning">{t('VERSION_UNKNOWN')}</p> : <>
            <div className="pm-row pm-access">
              {service.canPreview && <button type="button" className="pm-link" aria-label={t('preview') + ' ' + file.name} onClick={() => preview(file)}><Icon name="eye" />{t('preview')}</button>}
              {service.canDownload && <button type="button" className="pm-link" onClick={() => run(() => service.download(workspace, file))}>{t('download')}</button>}
              {service.canReveal && <button type="button" className="pm-link" onClick={() => run(() => service.reveal(workspace, file))}>{t('reveal')}</button>}
              <Summary key={JSON.stringify([file.path,file.version])} {...{ t, file, workspace, service }} />
            </div>
            {!reason && <div className="pm-row pm-action-row">
              <button type="button" className="pm-primary" onClick={next}>{t('resume')} <Icon name="right" /></button>
              {files.length >= 2 && <button type="button" className="pm-outline pm-compare" onClick={compare}>
                {t(!review ? 'compare' : review.selected[0]?.path === file.path ? 'reviewResume' : 'asBase')}</button>}
            </div>}
          </>}
        </article>}
        <div className="pm-row pm-spread pm-ledger-heading">
          <h3>{t('recent')} <span className="pm-muted">· {t('rootOnly')}</span></h3>
          <div className="pm-row">
            <button type="button" className="pm-link" onClick={() => { setAll(!all); setSearch('') }}>
              {t(all ? 'fewer' : 'all')} <Icon name="right" size={13} /></button>
            <button type="button" className="pm-icon" disabled={loading} title={t('refresh')} aria-label={t('refresh')} onClick={refresh}>
              <Icon name="refresh" /></button>
          </div>
        </div>
        {all && <input className="pm-search" type="search" value={search} aria-label={t('search')} placeholder={t('search')}
          onChange={event => setSearch(event.target.value)} />}
        {limited && <p className="pm-muted">{t('limited')}</p>}
        <div className="pm-ledger">
          {!rows.length && <p role="status">{t('findEmpty')}</p>}
          {rows.map(row => <div className="pm-file" key={row.path} data-selected={file === row}>
            <button type="button" className="pm-file-choice" aria-pressed={file === row} aria-label={row.name} title={row.path}
              onClick={() => setFocusPath(row.path)}><FileMark file={row} /><FileName file={row} /></button>
            <span className="pm-muted pm-origin">{t('origin.' + (row.origin || 'unknown'))}</span>
            <Time file={row} />
            {service.canPreview && <button type="button" className="pm-icon" title={t('preview') + ' ' + row.name}
              disabled={!knownVersion(row)} aria-label={t('preview') + ' ' + row.name} onClick={() => preview(row)}><Icon name="eye" /></button>}
          </div>)}
        </div>
      </>)}
    {mode === 'next' && !reason && <Modal title={t(pinned ? 'next' : 'newTask')} close={close} closeLabel={t('close')}>
      {pinned && <p className="pm-muted">{pinned.name} · {versionLabel(pinned)}</p>}
      {entries.map(entry => <button type="button" className="pm-menu" key={entry.id}
        onClick={() => { close(); choose({ id:entry.id, file:pinned }) }}>
        <strong>{t(entry.id + '.name')}</strong><span className="pm-muted">{t(entry.id + '.format')}</span>
      </button>)}
    </Modal>}
    {mode === 'compare' && review && !reason && <Review {...{t, workspace, data, start, refresh, close, review, setReview}} />}
  </section>
}

export { Review, Summary }
