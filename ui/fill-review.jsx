import * as React from 'react'
import { isFillPlaceholder } from '../knowledge/src/fill-placeholders.ts'
import styles from './fill-review.css'

const icons = {
  back: 'M19 12H5m7 7-7-7 7-7',
  check: 'm5 12 4 4L19 6',
  next: 'm9 6 6 6-6 6',
  close: 'M6 6l12 12M6 18 18 6',
  notice: 'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7l-5 4V6a2 2 0 0 1 2-2ZM6 8h12M6 12h8',
  book: 'M2 4a10 10 0 0 1 10 1 10 10 0 0 1 10-1v15a10 10 0 0 0-10 1 10 10 0 0 0-10-1ZM12 5v15',
  table: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 9h18M9 3v18',
  download: 'M12 3v12m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  idea: 'M9 15c0-3-3-3-3-7a6 6 0 0 1 12 0c0 4-3 4-3 7M9 18h6m-5 4h4',
  shield: 'M12 2 4 5v7q0 7 8 10 8-3 8-10V5ZM9 12l2 2 4-4',
}

function Mark({ name, size = 16 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={icons[name]} />
  </svg>
}

const changed = row => row.title !== row.originalTitle || row.body !== row.originalBody
const offerTitle = row => !row.titleEdited && row.suggestionTitle?.trim() && row.title !== row.suggestionTitle
const offerBody = row => !row.bodyEdited && row.suggestionBody?.trim() && row.body !== row.suggestionBody
const suggested = row => !!(offerTitle(row) || offerBody(row))
const prefilled = row => ((!row.originalTitle.trim() || row.placeholderTitle) && row.title === row.suggestionTitle && row.title) ||
  ((!row.originalBody.trim() || row.placeholderBody) && row.body === row.suggestionBody && row.body)
const needsReview = row => !row.done
const incomplete = row => !row.title.trim() || !row.body.trim() || isFillPlaceholder(row.title) || isFillPlaceholder(row.body)
const cleared = row => (!row.title.trim() && !row.placeholderTitle && row.originalTitle.trim()) || (!row.body.trim() && !row.placeholderBody && row.originalBody.trim())
const tooLong = row => row.title.length > 32767 || row.body.length > 32767
const proposed = row => ({
  title: offerTitle(row) ? row.suggestionTitle : row.title,
  body: offerBody(row) ? row.suggestionBody : row.body,
})

function ReviewDialog({ title, wide, close, busy, children, footer, label }) {
  const dialog = React.useRef(null)
  const id = React.useId()
  React.useLayoutEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={dialog} className="pfr-dialog" data-wide={wide} aria-labelledby={id} aria-busy={busy}
    onCancel={event => { event.preventDefault(); if (!busy) close() }}
    onClick={event => {
      if (busy || event.target !== dialog.current) return
      const rect = dialog.current.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) close()
    }}>
    <div className="pfr-spread pfr-dialog-head">
      <h2 id={id}>{title}</h2>
      <button type="button" className="pfr-plain pfr-close" disabled={busy}
        aria-label={label('关闭', 'Close')} onClick={close}><Mark name="close" size={19} /></button>
    </div>
    <div className="pfr-dialog-body">{children}</div>
    <div className="pfr-line pfr-dialog-foot">{footer}</div>
  </dialog>
}

function ReviewRows({ rows, only, setOnly, pending, current, select, label }) {
  const active = React.useRef(null)
  React.useLayoutEffect(() => {
    const node = active.current
    if (!node) return
    // Scroll just the row picker, never the outer workbench or the active editor.
    const strip = node.parentElement
    const box = strip.getBoundingClientRect()
    const item = node.getBoundingClientRect()
    if (item.left < box.left) strip.scrollLeft += item.left - box.left
    else if (item.right > box.right) strip.scrollLeft += item.right - box.right
    if (item.top < box.top) strip.scrollTop += item.top - box.top
    else if (item.bottom > box.bottom) strip.scrollTop += item.bottom - box.bottom
  }, [current, only])
  const list = only ? pending : rows
  return <section className="pfr-panel pfr-picker" aria-label={label('核对行', 'Rows to review')}>
    <div className="pfr-filter">
      <button type="button" aria-pressed={only} onClick={() => setOnly(true)}>
        {label('待核对', 'Pending')} {pending.length}</button>
      <button type="button" aria-pressed={!only} onClick={() => setOnly(false)}>
        {label('全部', 'All')} {rows.length}</button>
    </div>
    <div className="pfr-strip">
      {list.map((item, index) => <React.Fragment key={item.id}>
        {item.group && item.group !== list[index - 1]?.group && <div className="pfr-group">{item.group}</div>}
        <button type="button" className="pfr-item" aria-pressed={current === item.id}
          ref={current === item.id ? active : null} title={item.title} onClick={() => select(item.id)}>
          <span className="pfr-number">{item.id}</span>
          <span className="pfr-clip">{item.title || label('未填写', 'Untitled')}</span>
          {item.done ? <Mark name="check" size={15} /> : <span className="pfr-dot" />}
          <span className="pm-sr">{item.done ? label('已核对', 'Reviewed') : label('待核对', 'Pending')}</span>
        </button>
      </React.Fragment>)}
      {!list.length && <p className="pfr-muted">{label('没有待核对的行', 'No pending rows')}</p>}
    </div>
  </section>
}

function ReviewPreview({ rows, pending, headers, label, jump, busy }) {
  return <>
    {pending.length ? <p className="pfr-hint">
      {label('还有 ' + pending.length + ' 行待核对。草稿按当前输入导出，含空白格的拟稿。未采用的替换建议不写入。',
        pending.length + ' pending. The draft includes prefilled blank cells and edits. Unapplied replacements are excluded.')}
    </p> : <div className="pfr-line pfr-done"><Mark name="check" />{label('所有行均已核对', 'All rows reviewed')}</div>}
    <table className="pfr-table">
      <thead><tr><th>{label('行', 'Row')}</th><th>{headers.title}</th><th>{headers.body}</th>
        <th>{label('核对', 'Review')}</th></tr></thead>
      <tbody>{rows.map(item => <tr key={item.id} data-pending={!item.done}>
        <td><span className="pfr-small">{label('行 ', 'Row ')}</span>{item.id}</td>
        <td><strong>{item.title}</strong>{item.group && <div className="pfr-muted">{item.group}</div>}</td>
        <td>{item.body}</td>
        <td><button type="button" className="pfr-link" disabled={busy} onClick={() => jump(item.id)}>
          {!item.done ? label('待核对', 'Pending') : changed(item) ? label('已修改', 'Edited') : label('查看', 'View')}
        </button></td>
      </tr>)}</tbody>
    </table>
  </>
}

export function FillReview({ onCompare, review, onChange, onHome, onBack, onNotice, onSave, t, english }) {
  const en = english ?? /^back\b/i.test(t?.('back') || '')
  const label = (zh, englishText) => en ? englishText : zh
  const { rows, name, sheet, sources = [], notice, columns = {}, source } = review
  const requirement = source?.requirement?.trim()
  const hasNotice = !!notice?.trim()
  const context = [source?.noticeSource, source?.noticeTime].filter(Boolean).join(' · ')
  const details = hasNotice ? label('通知摘要', 'Notice details') : label('填报要求', 'Instructions')
  const headers = {
    title: review.headers?.title || label('名称', 'Name'),
    body: review.headers?.body || label('描述', 'Description'),
  }
  const pending = rows.filter(needsReview)
  // Untouched blanks in the source may be exported as-is in a draft.
  const invalid = rows.find(item => cleared(item) || tooLong(item))
  const [only, setOnly] = React.useState(() => pending.length > 0)
  const [current, select] = React.useState(() => (pending[0] || rows[0])?.id)
  const [modal, show] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const saving = React.useRef(false)
  const editor = React.useRef(null)
  const list = only ? pending : rows
  const row = list.find(item => item.id === current) || list[0]
  const [comparison,setComparison]=React.useState(null)
  const compareOp=React.useRef(null)
  React.useEffect(()=>()=>compareOp.current?.abort(),[review.comparison])
  async function compare() {
    if(!onCompare||!review.comparison||compareOp.current)return
    const op=compareOp.current=new AbortController()
    setComparison({loading:true})
    try {
      const data=await onCompare(review.comparison,op.signal)
      if(!op.signal.aborted)setComparison({rows:data.rows,open:true})
    } catch {
      if(!op.signal.aborted)setComparison({failed:true})
    } finally {compareOp.current=null}
  }
  const returned=comparison?.rows?.find(item=>item.id===row?.id)
  const proposal = row && proposed(row)
  const next = row && list[list.indexOf(row) + 1]
  const rowName = row && label('第 ' + row.id + ' 行', 'Row ' + row.id)
  const issueText = { limit: '复核输出达到长度上限', empty: '模型返回空白复核结果', model: '模型未完整返回复核结果', size: '复核材料过长', format: '复核格式不完整', range: '复核行列或分组不符', evidence: '复核依据或必填项不完整' }[review.verificationIssue]
  const title = name?.split(/[\\/]/).pop().replace(/\.xlsx$/i, '') || sheet || label('核对填表', 'Review entries')
  const scope = label('仅导出本次核对的 ' + rows.length + ' 行，不含原表其他内容。',
    'Only these ' + rows.length + ' ' + (rows.length === 1 ? 'row' : 'rows') + ' will be exported. The source file stays unchanged.')
  const preview = modal === 'preview' || modal === 'save'
  const close = () => show('')
  const goTo = id => {
    close()
    setOnly(false)
    select(id)
    window.requestAnimationFrame(() => editor.current?.focus())
  }
  function update(patch) {
    onChange({ ...review, rows: rows.map(item => item === row ? { ...row, ...patch } : item) })
  }
  function confirm(adopt) {
    const choice = adopt ? proposal : row
    if (incomplete(choice) || tooLong(choice)) return
    update({ title: choice.title, body: choice.body, done: true })
    // Work in sheet order. Filtered source rows need not be consecutive.
    const index = rows.indexOf(row)
    const target = rows.slice(index + 1).find(needsReview) || pending.find(item => item !== row)
    if (target) select(target.id)
    else setOnly(true)
  }
  async function save() {
    if (saving.current || !rows.length || invalid) return
    saving.current = true
    setBusy(true)
    try {
      await onSave(review)
    } catch {
      // The parent owns the host's error message. Dismiss the dialog so it is visible.
    } finally {
      saving.current = false
      setBusy(false)
      close()
    }
  }
  const controls = <div className="pfr-line pfr-export">
    <button type="button" className="pfr-btn" disabled={!rows.length} onClick={() => show('preview')}>
      <Mark name="table" size={17} />{label('预览结果', 'Preview')}</button>
    <button type="button" className="pfr-btn pfr-primary" disabled={!rows.length} onClick={() => show('save')}>
      <Mark name="download" size={17} />{label('导出核对表', 'Export Excel')}</button>
  </div>
  return <section className="pm-fill-review" lang={en ? 'en' : 'zh-CN'} aria-label={label('核对填表', 'Review entries')}
    onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        if (!modal && rows.length) show('save')
      }
    }}>
    <style>{styles}</style>
    <div className="pfr-top">
      <button type="button" className="pfr-plain" onClick={onHome}><Mark name="back" />{label('项目首页', 'Project home')}</button>
      <nav className="pfr-steps" aria-label={label('填表步骤', 'Workflow')}>
        <button type="button" onClick={onNotice || onBack}><span aria-hidden="true">{hasNotice ? <Mark name="check" size={14} /> : 1}</span>{label('查找任务', 'Find task')}</button>
        <i /><button type="button" onClick={onBack}><span><Mark name="check" size={14} /></span>{label('看表选范围', 'Select rows')}</button>
        <i /><span aria-current="step"><span>3</span>{label('核对填表', 'Review')}</span>
      </nav>
      {(hasNotice || requirement) && <button type="button" className="pfr-plain" onClick={() => show('notice')}>
        <Mark name="notice" size={15} />{details}</button>}
    </div>
    <div className="pfr-spread pfr-head">
      <div><h1>{title}</h1><p className="pfr-muted">{scope}</p>
         {review.receipt && <p className="pfr-muted" data-fill-receipt="true">
          {[review.receipt.model, review.receipt.range, review.receipt.asOf,
            label('自动依据 '+review.receipt.autoCount+' 份','Matched sources '+review.receipt.autoCount),
            label('手选 '+review.receipt.localCount+' 份','Added '+review.receipt.localCount)].filter(Boolean).join(' · ')}
        </p>}
        {review.verification==='second-read' && <p className="pfr-muted">{label('模型已对照原始依据复核，仍需逐行确认。','The model reread the sources. Review each row before use.')}</p>}
        {review.verification==='first-only' && <p className="pfr-muted">{label('自动复核未通过，当前保留初稿。'+(issueText||'')+(review.verificationRow?'（第 '+review.verificationRow+' 行）':''),'Second check unavailable. Showing the first draft.')}</p>}</div>
      {controls}
    </div>
    <div className="pfr-grid">
      <ReviewRows rows={rows} only={only} setOnly={setOnly} pending={pending}
        current={row?.id} select={select} label={label} />
      {row ? <section className="pfr-panel pfr-editor">
        <div className="pfr-spread">
          <div className="pfr-line" aria-live="polite">
            {row.group && <strong>{row.group}</strong>}<span className="pfr-tag" title={sheet}>{rowName}</span>
          </div>
          <button type="button" className="pfr-link" onClick={() => show('basis')}>
            <Mark name="book" size={15} />{label('查看依据', 'View sources')}</button>
        </div>
        <label className="pfr-field">{headers.title}{columns.title && <span> · {columns.title}{row.id}</span>}
          <input type="text" ref={editor} value={row.title} onChange={event => update({ title: event.target.value, titleEdited:true, done: false })} />
        </label>
        <label className="pfr-field">{headers.body}{columns.body && <span> · {columns.body}{row.id}</span>}
          <textarea rows={2} value={row.body} onChange={event => update({ body: event.target.value, bodyEdited:true, done: false })} />
        </label>
        {onCompare && review.comparison && <section className="pfr-compare">
          <button className="pfr-link" type="button" disabled={comparison?.loading} onClick={()=>{
            if(comparison?.rows)setComparison({...comparison,open:!comparison.open})
            else void compare()
          }}>{comparison?.loading?label('正在核对回传件…','Checking the submitted copy…'):comparison?.open?label('收起本人交稿','Hide submission'):label('对照本人交稿','Compare with my submission')}</button>
          {comparison?.failed&&<p role="alert">{label('无法核实本人回传文件或表格结构不一致，可重试。','Could not verify a matching submission. Try again.')}</p>}
          {comparison?.open&&returned&&<div><b>{returned.title||label('原格为空','Blank')}</b>
            <p>{returned.body||label('原格为空','Blank')}</p>
            <small>{label('仅供对照，未参与拟填。','Review only. Not used in drafting.')}</small></div>}
        </section>}
        {(tooLong(row) || incomplete(row)) && <p className="pfr-error" role="alert">
          {tooLong(row) ? label('单元格内容过长，请缩短后再导出。', 'A cell exceeds the Excel limit. Shorten it before exporting.')
            : cleared(row) ? label('请补全已清空的内容，或还原本行。', 'Fill in the cleared fields or reset the row.')
              : label('空白或占位内容可先导出草稿，确认前请补全。', 'You can export a draft with blank source cells. Fill them before confirming.')}
        </p>}
        {row.done ? <div className="pfr-spread pfr-done">
          <span className="pfr-line"><Mark name="check" />{label('已核对', 'Reviewed')}</span>
          <button type="button" className="pfr-link" onClick={() => update({ done: false })}>{label('重新核对', 'Review again')}</button>
        </div> : <div className="pfr-hint">
          <div className="pfr-spread">
            <strong className="pfr-line"><Mark name="idea" size={17} />
              {suggested(row) ? label('修改建议', 'Suggested changes') : prefilled(row) ? label('已拟填，请核对', 'Check prefilled cells') : label('请核对本行', 'Check this row')}</strong>
            {row.ref && <button type="button" className="pfr-link" onClick={() => show('basis')}>
              {label('材料摘要', 'Source details')}<Mark name="next" size={14} /></button>}
          </div>
          {row.reason && <p className="pfr-muted">{row.reason}</p>}
          {suggested(row) && <div className="pfr-proposed">
            {offerTitle(row) && <strong>{row.suggestionTitle}</strong>}
            {offerBody(row) && <p>{row.suggestionBody}</p>}
          </div>}
        </div>}
        <div className="pfr-line pfr-actions">
          <button type="button" className="pfr-plain" disabled={!changed(row) && !row.titleEdited && !row.bodyEdited}
            onClick={() => update({ title: row.originalTitle, body: row.originalBody, titleEdited:false, bodyEdited:false, done:false })}>
            {label('还原本行', 'Reset row')}</button>
          {!row.done ? <>
            <button type="button" className={'pfr-btn' + (suggested(row) ? '' : ' pfr-primary')}
              disabled={incomplete(row) || tooLong(row)} onClick={() => confirm(false)}>
              {prefilled(row) ? label('确认本行', 'Confirm row') : changed(row) ? label('确认修改', 'Confirm edits') : label('保留原文', 'Keep original')}</button>
            {suggested(row) && <button type="button" className="pfr-btn pfr-primary"
              disabled={incomplete(proposal) || tooLong(proposal)} onClick={() => confirm(true)}>
              <Mark name="check" />{label('采用建议', 'Apply suggestion')}</button>}
          </> : <button type="button" className="pfr-btn pfr-primary" onClick={() => next ? select(next.id) : show('preview')}>
            {next ? label('下一行', 'Next row') : label('预览结果', 'Preview')}<Mark name="next" size={14} /></button>}
        </div>
      </section> : <section className="pfr-panel pfr-complete" role="status">
        {rows.length > 0 && <span><Mark name="check" size={26} /></span>}
        <h2>{rows.length ? label('所有行均已核对', 'All rows reviewed') : label('没有可核对的行', 'No rows to review')}</h2>
        <div className="pfr-line">
          {rows.length ? <>
            <button type="button" className="pfr-btn" onClick={() => setOnly(false)}>{label('查看全部', 'View all')}</button>
            <button type="button" className="pfr-btn pfr-primary" onClick={() => show('save')}>{label('预览并导出', 'Preview and export')}</button>
          </> : <button type="button" className="pfr-btn" onClick={onBack}>{label('核对材料与范围', 'Check sources and scope')}</button>}
        </div>
      </section>}
    </div>
    <div className="pfr-spread pfr-foot">
      <span className="pfr-line pfr-muted"><Mark name="shield" size={15} />
        {label('修改暂存在本页，导出后可保留。', 'Export a copy to keep your edits.')}</span>
      {controls}
      <button type="button" className="pfr-plain" onClick={onBack}>{label('核对材料与范围', 'Check sources and scope')}<Mark name="next" size={14} /></button>
    </div>
    {modal && <ReviewDialog title={modal === 'save' ? label('确认导出', 'Confirm export')
      : preview ? label('核对表预览', 'Review preview')
        : modal === 'notice' ? details : label(rowName + '的填写依据', 'Sources for ' + rowName)}
      wide={preview} close={close} busy={busy} label={label} footer={<>
        {preview && <span className="pfr-muted">{label('单独生成 Excel 文件，不改原表。', 'The original workbook stays unchanged.')}</span>}
        <button type="button" className="pfr-btn" disabled={busy} onClick={close}>{label('返回核对', 'Back to review')}</button>
        {preview && <button type="button" className="pfr-btn pfr-primary" disabled={busy || !!invalid} onClick={save}>
          <Mark name="download" size={17} />
          {busy ? label('正在导出…', 'Exporting…') : pending.length ? label('导出草稿', 'Export draft') : label('导出 Excel 副本', 'Export Excel copy')}
        </button>}
      </>}>
      {preview ? <>
        <div className="pfr-line"><Mark name="table" size={20} /><strong>{title}</strong>{sheet && sheet !== title && <span className="pfr-muted">{sheet}</span>}</div>
        <p className="pfr-muted">{scope}</p>
        {invalid && <div role="alert" className="pfr-error">
          {label('导出前请检查第 ' + invalid.id + ' 行的空白或超长内容。', 'Check blank or oversized cells in row ' + invalid.id + ' before exporting.')}
          <button type="button" className="pfr-link" onClick={() => goTo(invalid.id)}>{label('前往修改', 'Edit row')}</button>
        </div>}
        <ReviewPreview rows={rows} pending={pending} headers={headers} label={label} jump={goTo} busy={busy} />
      </> : <>
        {modal === 'basis' && row && <>
          <div className="pfr-excerpt">
            <div className="pfr-muted">{[sheet, row.group, rowName].filter(Boolean).join(' · ')}</div>
            <strong>{row.originalTitle}</strong><p>{row.originalBody}</p>
          </div>
          {row.ref && <><h3>{label('本行依据', 'Row reference')}</h3><p>{row.ref}</p></>}
          {row.reason && <><h3>{label('核对原因', 'Reason for review')}</h3><p>{row.reason}</p></>}
        </>}
        {hasNotice && <>
          {modal === 'basis' && <h3>{label('通知摘要', 'Notice details')}</h3>}
          {context && <div className="pfr-muted">{context}</div>}
          <p>{notice}</p>
        </>}
        {requirement && requirement !== notice?.trim() && <>
          {(modal === 'basis' || hasNotice) && <h3>{label('填报要求', 'Instructions')}</h3>}
          <p>{requirement}</p>
        </>}
        {modal === 'basis' && sources.length > 0 && <>
          <h3>{label('参考材料', 'Source materials')}</h3>
          <ul>{sources.map((source, index) => <li key={index}>{source}</li>)}</ul>
        </>}
      </>}
    </ReviewDialog>}
  </section>
}
