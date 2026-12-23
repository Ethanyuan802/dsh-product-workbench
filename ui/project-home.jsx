import * as React from 'react'
import { en } from './locales.js'
import { Icon, FileName, Modal } from './common.jsx'
import { Review, Summary } from './recent.jsx'
import { knownVersion, pin, sizeLabel, versionLabel } from './selection.js'
import { DingIcon, FileIcon, HomeIcon, Illustration } from './project-home-icons.jsx'
import styles from './project-home.css'

const shortcuts = [
  ['fill', '填表格', 'Fill a sheet', '从通知或原表开始', 'Start with a notice or a spreadsheet'],
  ['task-weekly', '写周报', 'Weekly report', '汇总进展和下周计划', 'Summarize progress and next steps'],
  ['task-requirements', '整理需求', 'Requirements', '把反馈整理成需求清单', 'Turn feedback into requirements'],
  ['task-roadmap', '版本排期', 'Release plan', '安排里程碑和交付时间', 'Plan milestones and delivery dates'],
  ['task-competition', '竞品研究', 'Competitor research', '对比产品能力与差异', 'Compare product capabilities'],
]
const templates = ['material-product-progress-roadmap', 'material-product-delivery-plan',
  'material-rd-acceptance', 'material-product-launch-plan']
const general = 'material-general-report'

function Tasks({ t, label, reason, open, showAll, menu, withFile }) {
  const list = withFile ? shortcuts.slice(1) : menu ? shortcuts : shortcuts.slice(0, 4)
  const action = id => ({
    type:'button', disabled:!!reason, 'data-pm-task':id, onClick:() => open(id),
    'aria-describedby':reason ? 'pm-reason' : undefined,
  })
  return <>
    <section>
      <div className="ph-heading">
        <h2>{t('tasks.title')}</h2>
        {!menu && <button type="button" className="ph-sub" onClick={showAll} aria-haspopup="dialog" disabled={!!reason}>
          {label('全部任务', 'All tasks')}<Icon name="right" size={14} />
        </button>}
      </div>
      <div className="ph-tasks">
        {list.map(([id, name, english, description, englishDescription]) =>
          <button key={id} {...action(id)} className="ph-task" title={id === 'fill' ? label(description, englishDescription) : t(id + '.name') + ' · ' + t(id + '.format')}>
            <span className="ph-chip"><HomeIcon name={id} size={22} /></span>
            <span><strong>{label(name, english)}</strong><small>{label(description, englishDescription)}</small></span>
            <Icon name="right" size={15} />
          </button>)}
      </div>
    </section>
    <section className="ph-templates">
      <div className="ph-heading">
        <h2>{label('汇报模板', 'Presentations')}</h2>
        <button {...action(general)} className="ph-sub pm-general" title={t(general + '.name')}>
          {label('通用汇报', 'General report')}<Icon name="open" size={14} />
        </button>
      </div>
      {templates.map(id => <button key={id} {...action(id)} className="ph-template" title={t(id + '.format')}>
        <Icon name="material-product-launch-plan" size={18} />{t(id + '.name')}<Icon name="right" size={15} />
      </button>)}
    </section>
  </>
}

function FileDate({ file, english }) {
  const date = new Date(file.updatedAt)
  if (file.updatedAt == null || !Number.isFinite(date.valueOf())) return null
  const format = { month:'short', day:'numeric' }
  if (date.getFullYear() !== new Date().getFullYear()) format.year = 'numeric'
  return <time dateTime={date.toISOString()} title={date.toLocaleString()}>
    {date.toLocaleDateString(english ? 'en' : 'zh-CN', format)}
  </time>
}

function FileDetails({ t, workspace, file, service, run, preview, next, compare, reason, review, canCompare }) {
  const known = knownVersion(file)
  return <article className="pm-brief ph-details">
    <div className="pm-row pm-muted">
      <span>{t('origin.' + (file.origin || 'unknown'))}</span>
      {Number.isFinite(file.size) && <span>{sizeLabel(file.size)}</span>}
      {known && <span title={file.version}>{t('plugin.version')} {versionLabel(file)}</span>}
      {file.sessionId && <button type="button" className="pm-link" title={file.sessionTitle || t('original')}
        onClick={() => run(() => service.openSession(workspace, file))}>{t('original')}<Icon name="open" /></button>}
    </div>
    {!known ? <p className="pm-warning" role="alert">{t('VERSION_UNKNOWN')}</p> : <>
      <div className="pm-row pm-access">
        {service.canPreview && <button type="button" className="pm-link" onClick={() => preview(file)}>
          <Icon name="eye" />{t('preview')}</button>}
        {service.canDownload && <button type="button" className="pm-link" onClick={() => run(() => service.download(workspace, file))}>{t('download')}</button>}
        {service.canReveal && <button type="button" className="pm-link" onClick={() => run(() => service.reveal(workspace, file))}>{t('reveal')}</button>}
        <Summary key={file.version} {...{ t, file, workspace, service }} />
      </div>
      {!reason && <div className="pm-row">
        <button type="button" className="pm-primary" onClick={() => next(file)}>{t('resume')}<Icon name="right" /></button>
        {canCompare && <button type="button" className="pm-outline pm-compare" onClick={() => compare(file)}>
          {t(!review ? 'compare' : review.selected[0]?.path === file.path ? 'reviewResume' : 'asBase')}
        </button>}
      </div>}
    </>}
  </article>
}

function Feature({ tag, title, detail, action, onAction, secondary, onSecondary, fromDing }) {
  return <section className="ph-feature">
    <div className="ph-copy">
      <div className="ph-status"><strong>{tag}</strong>{fromDing && <span><DingIcon />{fromDing}</span>}</div>
      <h2>{title}</h2>
      {detail && <p>{detail}</p>}
      {onAction && <div className="ph-actions">
        <button type="button" className="pm-primary" onClick={onAction}>{action}<HomeIcon name="arrow" size={17} /></button>
        {onSecondary && <button type="button" className="ph-sub" onClick={onSecondary}>{secondary}</button>}
      </div>}
    </div>
    <Illustration />
  </section>
}

export function ProjectHome({ projectHeader, t, workspace, service, data, refresh, reason, choose, run, start, preview,
  focusPath, setFocusPath, lastDraft, drafts, canList, onFill, onDing, onResume, reviewSummary }) {
  const english = t('workspace.choose') === en['workspace.choose']
  const label = (zh, en) => english ? en : zh
  const [mode, setMode] = React.useState('')
  const [pinned, setPinned] = React.useState(null)
  const [all, setAll] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [review, changeReview] = React.useState(() => drafts?.get('review') ?? null)
  const search = React.useRef(null)
  const { files, loading, error, limited } = data
  const rows = all ? files.filter(file => file.path.toLowerCase().includes(query.trim().toLowerCase())) : files.slice(0, 4)
  const canRead = workspace && (!reason || reason === 'workspace.noAccess')
  const latest = files[0]
  const newTask = label('新建任务', 'New task')
  const dingTask = label('从钉钉找任务', 'Find tasks in DingTalk')
  const activeSheet = !reason && reviewSummary && onResume
  function setReview(next) {
    changeReview(next)
    if (next?.edited && (next.selected.length || next.draft.trim())) drafts?.set('review', next)
    else drafts?.delete('review')
  }
  function close() {
    if (mode === 'compare' && (!review?.edited || (!review.selected.length && !review.draft.trim()))) setReview(null)
    setMode('')
  }
  function compare(file) {
    const others = review?.selected.filter(item => item.path !== file.path) ?? []
    const current = review?.selected.find(item => item.path === file.path)
    if (review?.selected[0]?.path !== file.path)
      setReview({ ...review, selected:[current ?? pin(file), ...others], search:query, draft:review?.draft ?? '' })
    setMode('compare')
  }
  function next(file) {
    setPinned(file ? pin(file) : null)
    setMode('tasks')
  }
  function open(id) {
    if (reason) return
    close()
    if (id === 'fill') onFill()
    else choose({ id, file:mode === 'tasks' ? pinned : null })
  }
  function feature() {
    if (activeSheet) {
      const { name, count, pending, fromDing, onView } = reviewSummary
      const checked = pending === 0
      return <Feature tag={checked ? label('已核对', 'Reviewed') : label('待核对', 'Ready for review')}
        fromDing={fromDing && label('来自钉钉', 'From DingTalk')} title={<span title={name}>{name}</span>}
        detail={checked ? label(count + ' 行内容已核对', count + ' rows reviewed') :
          label(<>共 <b>{count}</b> 行，<b>{pending}</b> 处建议核对</>, <>{count} rows · {pending} to review</>)}
        action={checked ? label('查看结果', 'View results') : label('继续核对', 'Continue review')} onAction={onResume}
        secondary={label('查看通知', 'View notice')} onSecondary={fromDing && onView} />
    }
    if (!reason && lastDraft) return <Feature tag={label('上次草稿', 'Last draft')} title={t(lastDraft.id + '.name')}
      detail={lastDraft.displayFile ? <FileName file={lastDraft.displayFile} /> : t(lastDraft.id + '.detail')}
      action={t('resumeDraft')} onAction={() => choose(lastDraft)} />
    if (canRead && latest) {
      const resume = !reason && knownVersion(latest)
      const canPreview = service.canPreview && knownVersion(latest)
      return <Feature tag={label('最近文件', 'Latest file')} title={<FileName file={latest} />}
        detail={<>{t('origin.' + (latest.origin || 'unknown'))} {Number.isFinite(latest.size) && ' · ' + sizeLabel(latest.size)}</>}
        action={resume ? label(t('resume'), 'Continue') : t('preview')} onAction={resume ? () => next(latest) : canPreview && (() => preview(latest))}
        secondary={t('preview')} onSecondary={resume && canPreview && (() => preview(latest))} />
    }
    return <Feature tag={label('当前项目', 'Current project')}
      title={reason ? t('workspace.title') : loading ? t('filesLoading') : error || workspace?.sessionIds?.length ? t('current') : label('开始第一项工作', 'Start your first task')}
      detail={!reason && !loading && label('选择任务，或直接写下你的想法。', 'Choose a task and describe what you need.')}
      action={newTask} onAction={!reason && (() => next())} />
  }
  const taskProps = { t, label, reason, open }
  return <div className="pm-project-home" lang={english ? 'en' : 'zh-CN'}>
    <style>{styles}</style>
    <div className="ph-top">
      {projectHeader}
      <div className="ph-actions">
        <button type="button" className="pm-outline ph-find" aria-label={dingTask} onClick={onDing} disabled={!!reason || !onDing}>
          <DingIcon /><span>{dingTask}</span>
        </button>
        <button type="button" className="pm-primary pm-new" aria-label={newTask} disabled={!!reason} onClick={() => next()} aria-haspopup="dialog">
          <Icon name="add" size={19} /><span>{newTask}</span>
        </button>
      </div>
    </div>
    <div className="ph-grid">
      <div className="ph-left">
        {feature()}
        <section className="ph-panel ph-files" aria-labelledby="pm-recent">
          <div className="ph-heading">
            <h2 tabIndex={-1} id="pm-recent">{label('最近文件', 'Recent files')}</h2>
            {canRead && <div className="ph-tools">
              <button type="button" className="pm-icon" aria-label={t('refresh')} title={t('refresh')} disabled={loading} onClick={refresh}><Icon name="refresh" /></button>
              <button type="button" className="pm-icon" aria-label={t('search')} title={t('search')}
                onClick={() => { setAll(true); requestAnimationFrame(() => search.current?.focus()) }}><HomeIcon name="search" /></button>
              <button type="button" className="ph-sub" aria-expanded={all} onClick={() => { setAll(!all); setQuery('') }}>
                {t(all ? 'fewer' : 'all')}<Icon name={all ? 'down' : 'right'} size={14} />
              </button>
            </div>}
          </div>
          {activeSheet && lastDraft && <button type="button" className="pm-link pm-resume-draft" onClick={() => choose(lastDraft)}>
            <strong>{t('resumeDraft')}</strong> · {t(lastDraft.id + '.name')} {lastDraft.displayFile && <FileName file={lastDraft.displayFile} />}<Icon name="right" />
          </button>}
          {!reason && review && mode !== 'compare' && <div className="pm-row pm-pending">
            <button type="button" className="pm-link" onClick={() => setMode('compare')}>
              <strong>{t('reviewPending')} · {review.selected.length}</strong>{review.selected[0] && <FileName file={review.selected[0]} />}<Icon name="right" /></button>
            <button type="button" className="pm-link" onClick={() => setReview(null)}>{t('remove')}</button>
          </div>}
          {canRead && all && <div className="pm-row ph-search">
            <input type="search" ref={search} value={query} aria-label={t('search')} placeholder={t('search')} onChange={event => setQuery(event.target.value)} />
            <span className="pm-muted">{t('rootOnly')}</span>
          </div>}
          {limited && <p className="pm-muted">{t('limited')}</p>}
          {!canRead ? <p className="ph-empty">{t('firstHint')}</p> :
            loading ? <p className="ph-empty" role="status">{t('filesLoading')}</p> :
            error ? <p className="pm-warning" role="alert">{t(error)} <button type="button" className="pm-link" onClick={refresh}>{t('retry')}</button></p> :
            !files.length ? <div className="ph-empty">
              <p>{t(reason && !canList ? 'scope.noSession' : 'noFiles')}</p>
              {!reason && <p className="pm-muted">{t('firstHint')}</p>}
            </div> :
            !rows.length ? <p role="status" className="ph-empty">{t('findEmpty')}</p> :
            <div className="ph-list" data-all={all}>
              {rows.map(file => {
                const expanded = focusPath === file.path
                return <div className="ph-row" key={file.path}>
                  <button type="button" className="pm-file-choice" aria-label={file.name} title={file.path}
                    aria-pressed={expanded} aria-expanded={expanded} onClick={() => setFocusPath(expanded ? '' : file.path)}>
                    <FileIcon file={file} /><FileName file={file} />
                    {activeSheet && reviewSummary.pending > 0 && knownVersion(file) &&
                      reviewSummary.name === file.path && reviewSummary.version === file.version &&
                      <span className="ph-flag">{label('待核对', 'To review')}</span>}
                    <FileDate {...{ file, english }} /><Icon name={expanded ? 'down' : 'right'} size={15} />
                  </button>
                  {expanded && <FileDetails {...{ t, workspace, file, service, run, preview, next, compare, reason, review }} canCompare={files.length > 1} />}
                </div>
              })}
            </div>}
        </section>
      </div>
      <aside className="ph-panel ph-side"><Tasks {...taskProps} showAll={() => next()} /></aside>
    </div>
    {mode === 'tasks' && !reason && <Modal title={pinned ? t('next') : label('全部任务', 'All tasks')} close={close} closeLabel={t('close')}>
      {pinned && <p className="pm-muted">{pinned.name} · {versionLabel(pinned)}</p>}
      <div className="ph-choices"><Tasks {...taskProps} menu withFile={!!pinned} /></div>
    </Modal>}
    {mode === 'compare' && review && !reason && <Review {...{ t, workspace, data, start, refresh, close, review, setReview }} />}
  </div>
}
