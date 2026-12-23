import * as React from 'react'
import { Icon, Modal } from './common.jsx'
import { HomeIcon } from './project-home-icons.jsx'
import { validRelativePath } from './workflows.js'
import styles from './fill-materials.css'

const maxAuto = 6
const maxLocal = 4
const leaf = path => path.split(/[\\/]/).at(-1)
const shortDate = time => /^\d{4}-\d\d-\d\d/.test(time) ? time.slice(5, 10).replace('-', '/') : time
const byDate = (a, b) => (a.date || '').localeCompare(b.date || '')
const isSource = (item, form) => (item.path || item.name) !== form

// Compare local wall-clock minutes, just as the discovery service does.
function cutoffIssue(value, noticeTime, t) {
  const ms = Date.parse(value.replace(' ', 'T') + ':00')
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(value) || !Number.isFinite(ms)
    || new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0,16).replace('T', ' ') !== value) {
    return t('请输入有效时间，格式为 YYYY-MM-DD HH:mm。', 'Enter a valid time in YYYY-MM-DD HH:mm format.')
  }
  if (ms > Date.now()) return t('截至时间不能晚于现在。', 'The cutoff cannot be in the future.')
  if (noticeTime && value < noticeTime.slice(0,16)) return t('截至时间不能早于通知时间。', 'The cutoff cannot precede the notice.')
  return ''
}

function Cutoff({ t, asOf, noticeTime, locked, apply }) {
  const [draft, edit] = React.useState(asOf)
  const issue = cutoffIssue(draft, noticeTime, t)
  return <form className="pm-fm-cutoff" onSubmit={e => { e.preventDefault(); if (!locked && !issue) apply(draft) }}>
    <label>{t('截至时间', 'Cutoff time')}
      <input type="text" aria-label={t('复盘截止时间', 'Historical cutoff')} autoFocus autoComplete="off"
        maxLength={16} placeholder="YYYY-MM-DD HH:mm" value={draft} disabled={locked}
        aria-invalid={!!draft && !!issue} onChange={e => edit(e.target.value.replace('T', ' '))} />
    </label>
    {draft && issue && <p role="alert" className="pm-warning">{issue}</p>}
    <p className="pm-muted">{t('按本机时间复盘，仅采用截至当时有发送记录的钉钉材料。手选项目文件将移出本次填报。',
      'Use local time. Only dated DingTalk sources up to this time qualify. Manually selected project files will be removed.')}</p>
    <button className="pm-primary" disabled={locked || !!issue} type="submit">{t('按此时间查找', 'Search up to this time')}</button>
  </form>
}

function ProjectFiles({ t, value, update, files = [], loading, limited, locked, stale = [], onRefresh }) {
  const [expanded, expand] = React.useState(false)
  const [filter, setFilter] = React.useState('')
  const { refs = [], refVersions = {}, autoItems = [], form, discovery } = value
  const missing = !loading && stale.length > 0
  const open = expanded || missing
  const term = filter.trim().toLowerCase()
  const matches = new Set([form, discovery?.template?.path, ...autoItems.map(item => item.path || item.name)])
  const available = new Map()
  if (open) for (const file of files) {
    const path = file?.path
    if (validRelativePath(path) && /\.(?:docx|pdf|pptx|xlsx)$/i.test(path) && !leaf(path).startsWith('~$')
      && !matches.has(path) && (refs.includes(path) || path.toLowerCase().includes(term))) available.set(path, file.version)
  }
  function select(next) {
    update({ refs: next, refVersions: Object.fromEntries(next.map(path => [path, refVersions[path] ?? available.get(path) ?? ''])) })
  }
  return <section className="pm-fm-local">
    <button type="button" aria-expanded={open} className="pm-fm-head" disabled={missing} onClick={() => expand(!open)}>
      <Icon name={open ? 'down' : 'right'} size={15} />{t('手选项目文件', 'Add project files')}
      <small>{refs.length} / {maxLocal}</small>
    </button>
    {open && <>
      {missing && <div role="alert" className="pm-warning">
        {t('材料已变更或不可用，请移除后重选。', 'Some files changed or are unavailable. Remove them and select again.')}
        {stale.map(path => <div key={path}><bdi>{path}</bdi></div>)}
        <button type="button" className="pm-link" disabled={locked} onClick={() => select(refs.filter(path => !stale.includes(path)))}>
          {t('移除以上材料', 'Remove these files')}</button>
      </div>}
      <div className="pm-fm-tools">
        <input type="search" value={filter} disabled={locked} aria-label={t('筛选参考材料', 'Filter references')}
          placeholder={t('按文件名或路径筛选', 'Find a project file')} onChange={e => setFilter(e.target.value)} />
        {onRefresh && <button type="button" className="pm-link" disabled={locked || loading} onClick={() => onRefresh()}>
          <Icon name="refresh" size={14} />{t('刷新', 'Refresh')}</button>}
      </div>
      <div className="pm-fm-files">
        {[...available.keys()].map(path => {
          const selected = refs.includes(path)
          const name = leaf(path)
          return <label key={path}>
            <input type="checkbox" checked={selected} disabled={locked || loading || (!selected && refs.length >= maxLocal)}
              onChange={() => select(selected ? refs.filter(ref => ref !== path) : [...refs, path])} />
            <span><bdi>{name}</bdi>{name !== path && <small><bdi>{path.slice(0, -name.length)}</bdi></small>}</span>
          </label>
        })}
        {loading ? <small>{t('正在读取项目文件…', 'Loading project files…')}</small>
          : !available.size && <small>{term ? t('没有匹配的文件。', 'No matching files.')
            : t('可在项目中添加 Word、PPT、PDF 或 Excel 文件。', 'Add Word, PowerPoint, PDF or Excel files to this project.')}</small>}
      </div>
      {limited && <small>{t('仅列出部分项目文件。', 'Only some project files are listed.')}</small>}
    </>}
  </section>
}

function Mark({ kind }) {
  if (kind === 'progress') return <HomeIcon name="task-competition" size={16} />
  if (kind === 'history') return <Icon name="file" />
  const path = kind === 'reminder' ? 'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4zM10 20q2 3 4 0M12 1v2'
    : kind === 'shield' ? 'M12 2 4 5v7q0 6 8 10 8-4 8-10V5zM9 12l2 2 4-4'
    : 'M3 6h7l10-3v14l-10-3H3zM10 6v8m-5 0 3 7h3l-3-7'
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
}

function SourceLine({ kind, name, date, onView, status }) {
  return <button type="button" className="pm-fm-line" onClick={onView} title={[name, date].filter(Boolean).join(' · ')}>
    <Mark kind={kind} /><span><bdi>{name}</bdi>{status && <small>{status}</small>}</span>
    {date && <small>{shortDate(date)}</small>}<Icon name="right" size={13} />
  </button>
}

export function FillMaterials(props) {
  return <MaterialsPanel key={props.value.notificationId} {...props} />
}

function MaterialsPanel(props) {
  const { t, value, update, locked, pending, onRetry, onCutoff, moduleName, compact } = props
  const { notice, task, asOf = '', discovery, autoItems = [], autoKeys = [], refs = [] } = value
  const [all, showAll] = React.useState(false)
  const [detail, preview] = React.useState(null)
  const [editing, setEditing] = React.useState(false)
  const events = task?.events || []
  const noticeTime = value.noticeTime || events.find(event => event.kind === 'notice')?.time
  const reminders = events.filter(event => event.kind === 'reminder')
  const returned = events.filter(event => event.kind === 'return' && event.time).map(event => event.time).sort()[0]
  const suggested = returned && reminders.map(event => event.time)
    .filter(time => time && time < returned && !cutoffIssue(time, noticeTime, t)).sort().at(-1)
  const sources = autoItems.filter(item => isSource(item, value.form))
  const selected = item => !item.excluded && autoKeys.includes(item.key)
  const count = sources.filter(selected).length
  const heading = t('依据与进展', 'Sources and updates')
  const closeLabel = t('关闭', 'Close')
  const close = () => { preview(null); setEditing(false); showAll(false) }
  function apply(time) {
    setEditing(false)
    onCutoff(time)
  }
  function toggle(item) {
    if (locked || pending || item.excluded || (!selected(item) && count >= maxAuto)) return
    const keys = new Set(autoKeys)
    const omitted = new Set(value.omittedKeys)
    if (keys.has(item.key)) { keys.delete(item.key); omitted.add(item.key) }
    else { keys.add(item.key); omitted.delete(item.key) }
    update({ autoKeys: sources.filter(source => !source.excluded && keys.has(source.key)).map(source => source.key), omittedKeys: [...omitted] })
  }
  const status = item => item.excluded ? t('晚于截至时间', 'After cutoff')
    : selected(item) ? '' : t('已排除', 'Excluded')
  const action = (item, full = false) => !item.excluded && <button type="button" className="pm-link"
    aria-label={(selected(item) ? t('排除 ', 'Exclude ') : t('恢复 ', 'Restore ')) + item.name}
    disabled={locked || pending || (!selected(item) && count >= maxAuto)} onClick={() => toggle(item)}>
    {selected(item) ? full ? t('本次排除', 'Exclude source') : t('排除', 'Exclude')
      : full ? t('恢复使用', 'Restore source') : t('恢复', 'Restore')}
  </button>
  function group(kind, title, expanded) {
    const items = sources.filter(item => item.kind === kind && (expanded || !item.excluded)).sort(byDate)
    if (kind === 'progress') items.reverse()
    const n = items.filter(selected).length
    return <section>
      <div className="pm-fm-head"><h3>{title}</h3><small>{t(n + ' 份', n + ' selected')}</small></div>
      {!items.length && <small>{t('暂无匹配材料', 'No matching sources')}</small>}
      {items.map(item => <div className="pm-fm-item" key={item.key}>
        <SourceLine kind={kind} name={item.name} date={item.date} status={status(item)} onView={() => preview({ key: item.key })} />
        {expanded && action(item)}
      </div>)}
    </section>
  }
  const info = detail?.key ? sources.find(item => item.key === detail.key) : detail
  const cutoff = t('交稿前', 'Before submission')
  const mode = <div className="pm-fm-mode" role="group" aria-label={t('材料时间范围', 'Source period')}>
    <button type="button" aria-pressed={!asOf} disabled={locked} onClick={() => { if (asOf) apply('') }}>{t('查最新', 'Latest')}</button>
    <button type="button" aria-pressed={!!asOf} disabled={locked} onClick={() => {
      if (!asOf && suggested && !refs.length) apply(suggested)
      else setEditing(true)
    }}>{cutoff}</button>
  </div>
  function panel(expanded) {
    const noticeLabel = t('填报要求', 'Instructions')
    const reminderLabel = t('填报提醒', 'Reminder')
    const failed = discovery?.failed
    const partial = discovery?.partial
    return <div className="pm-fm-body">
      <section>
        <div className="pm-fm-head"><h2>{t('填报依据', 'Draft sources')}</h2>
          {expanded ? <small>{t((count + refs.length) + ' 份', (count + refs.length) + ' selected')}</small>
            : <button type="button" className="pm-link" onClick={() => showAll(true)}>{t('查看全部', 'View all')}<Icon name="right" size={14} /></button>}
        </div>
        {onCutoff && value.notificationId && <>
          {mode}
          {asOf ? <div className="pm-fm-head">
            <small>{t('截至 ', 'As of ') + asOf}</small>
            <button type="button" className="pm-link" disabled={locked} onClick={() => setEditing(true)}>{t('修改时间', 'Edit time')}</button>
          </div> : <small>{moduleName ? moduleName + (pending ? t(' · 正在筛选', ' · Filtering') : failed ? '' : t(' · 已按模块筛选', ' · Filtered'))
            : t('按任务查找，选模块后自动筛选', 'Choose a module to narrow the search.')}</small>}
        </>}
      </section>
      {(notice || task?.requirementMissing || reminders.length > 0) && <section>
        <div className="pm-fm-head"><h3>{t('任务通知', 'Task notice')}</h3>
          {value.notificationId && !task?.requirementMissing && <span className="pm-fm-linked">{t('已关联', 'Linked')}</span>}</div>
        {task?.requirementMissing ? <small>{t('只找到原表，未找到通知正文。', 'Workbook found without an accompanying notice.')}</small>
          : notice && <SourceLine kind="notice" name={noticeLabel} date={noticeTime}
          onView={() => preview({ name: noticeLabel, date: noticeTime, detail: notice })} />}
        {reminders.map((event, i) => <SourceLine key={i} kind="reminder" name={reminderLabel} date={event.time}
          onView={() => preview({ name: reminderLabel, date: event.time, detail: event.title || reminderLabel })} />)}
      </section>}
      {value.notificationId && <>
        {pending || failed || partial ? <div className="pm-fm-status" role="status">
          {pending ? t('正在查找历史材料和最新进展…', 'Finding past materials and updates…')
            : failed ? t('材料查找失败。', 'Source search failed.') : t('检索结果可能不完整。', 'Results may be incomplete.')}
          {!pending && onRetry && <button type="button" className="pm-link" disabled={locked} onClick={() => onRetry()}>{t('重试', 'Retry')}</button>}
        </div> : expanded && onRetry && <button type="button" className="pm-link" disabled={locked} onClick={() => onRetry()}>
          <Icon name="refresh" size={14} />{t('重新查找材料', 'Search for sources again')}</button>}
        {!pending && <>
          {group('history', t('历史材料', 'Past materials'), expanded)}
          {group('progress', t('最新进展', 'Latest updates'), expanded)}
          {count >= maxAuto && <small>{t('最多选 6 份自动匹配材料，可先排除再恢复。', 'Up to 6 matches. Exclude one before restoring another.')}</small>}
        </>}
      </>}
      {!asOf && <ProjectFiles {...props} />}
      <div className="pm-fm-note"><Mark kind="shield" /><span>{[returned && t('本人交稿不参与拟填。', 'Your submission is excluded from drafting.'),
        asOf ? t('仅采用截至当时有发送记录的钉钉材料。', 'Only dated DingTalk sources up to the cutoff qualify.')
          : t('仅使用本次选定的材料，原表只读。', 'Only selected sources are used. The original stays read-only.')].filter(Boolean).join(' ')}</span></div>
    </div>
  }
  return <>
    <style>{styles}</style>
    {compact ? <button type="button" className="pm-fm-compact pm-outline" onClick={() => showAll(true)}>
      <Icon name="folder" />{heading}<Icon name="right" size={14} /></button>
      : <aside className="pm-fm" aria-label={heading}>{panel(false)}</aside>}
    {editing ? <Modal title={cutoff} close={() => setEditing(false)} closeLabel={closeLabel}>
      <Cutoff {...{ t, noticeTime, locked, apply }} asOf={asOf || suggested || ''} />
    </Modal> : info ? <Modal title={info.name} close={() => preview(null)} closeLabel={closeLabel}>
      <p className="pm-muted">{[info.date, info.key && (status(info) || t('本次使用', 'Included'))].filter(Boolean).join(' · ')}</p>
      <p className="pm-fm-detail" dir="auto">{info.excluded ? t('晚于复盘时间，仅显示文件名。', 'After cutoff. Only the file name is shown.') : info.detail || info.name}</p>
      <div className="pm-fm-actions">
        <button type="button" className="pm-outline" onClick={() => { preview(null); showAll(true) }}>{t('全部依据', 'All sources')}</button>
        {info.key && action(info, true)}
        <button type="button" className="pm-primary" onClick={close}>{t('完成', 'Done')}</button>
      </div>
    </Modal> : all && <Modal title={heading} close={close} closeLabel={closeLabel}>
      {panel(true)}
      <div className="pm-fm-actions"><button type="button" className="pm-primary" onClick={close}>{t('返回表格', 'Back to table')}</button></div>
    </Modal>}
  </>
}
