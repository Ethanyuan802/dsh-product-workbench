import * as React from 'react'
import { Icon, Modal } from './common.jsx'
import styles from './fill-grid.css'

const fields = ['module', 'group', 'title', 'body']
const canFill = state => state === 'blank' || state === 'placeholder'
const plural = (n, label) => n + ' ' + label + (n === 1 ? '' : 's')

const reasons = {
  '无法确定唯一的分组、名称和描述列，请选择其他工作表或核对表头':'Could not identify a unique group, name and description. Check the headers or choose another sheet.',
  '超出通知指定的填报范围':'Outside the range specified in the notice.',
  '通知指定的列与表头不一致，请核对原表':'The requested columns do not match the headers. Check the worksheet.',
  '通知列范围不明确，请核对原表':'The requested columns are ambiguous. Check the worksheet.',
  '工作表受保护':'This worksheet is protected.',
  '示例或汇总行':'Sample or summary row.',
  '包含公式':'Contains a formula.',
  '包含锁定或合并单元格':'Contains locked or merged cells.',
  '缺少明确的模块或分组':'The module or group is unclear.',
  '名称和描述已有内容':'Name and description already have values.',
  '表头下没有可填的数据行':'No fillable rows below the headers.',
}
export const fillGridReason = (reason, english) => english && reason
  ? reasons[reason] || 'Check the original worksheet and the requested range.' : reason

// Use the inspected boundaries. Equal names in different parts of the sheet
// do not imply the same selection, and gaps must never create additional rows.
function sections(data) {
  const modules = [], groups = []
  let block, group, previous
  return {
    modules, groups,
    entries: data.map((row,index) => {
      const moduleId = row.moduleId ?? row.module
      const groupId = row.groupId ?? row.group
      if (!block || previous + 1 !== row.id || moduleId !== block.key) {
        modules.push(block = { key:moduleId, name:row.module, start:row.id, ids:[] })
        group = null
      }
      if (!group || groupId !== group.key) {
        groups.push(group = { key:groupId, name:row.group, start:row.id, ids:[] })
      }
      previous = block.end = group.end = row.id
      if (row.reason !== '示例或汇总行') block.primary = group.primary = true
      if (row.selectable) {
        block.ids.push(row.id)
        group.ids.push(row.id)
      }
      return { row, block, group, index }
    }),
  }
}

function Mark({ lock }) {
  return <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
    {lock ? <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></>
      : <path d="M3 21l4.5-1L21 6.5 17.5 3 4 16.5 3 21zm12-15 3 3M13 21h8"/>}
  </svg>
}

export function FillGrid({ grid, rows = [], onRows, disabled, english, formName, sheet, sheets = [], onSheet, onRefresh }) {
  const t = (zh, en) => english ? en : zh
  const [original, setOriginal] = React.useState(false)
  const [pending, setPending] = React.useState(null)
  const scroller = React.useRef(null)
  const preview = !onRows
  const data = grid?.rows || []
  const hasGroups = !!grid?.columns?.module && data.some(row => row.reason !== '示例或汇总行')
  const raw = original || !hasGroups
  const { modules, groups, entries } = React.useMemo(() => sections(
    raw ? data : data.filter(row => row.reason !== '示例或汇总行')
  ), [raw, grid?.rows])
  const selected = new Set(rows)
  const current = entries.find(({ row }) => selected.has(row.id))?.block
  const columns = grid?.columns || {}
  const shared = columns.module === columns.group
  const grouped = fields.filter(field => columns[field] && !(shared && field === 'group')).map(field => ({ key:columns[field], label:grid.headers?.[field], field }))
  const visible = raw && grid?.allColumns?.length
    ? grid.allColumns.map(col => ({ ...col, field:fields.find(k => columns[k] === col.key) })) : grouped
  const range = (start, end) => start === end ? t(`第 ${start} 行`, `Row ${start}`) : t(`第 ${start}–${end} 行`, `Rows ${start}–${end}`)
  const count = n => t(`${n} 行`, plural(n, 'row'))
  const readOnly = t('只读', 'Read-only')
  const stateLabel = {
    blank:t('空白', 'Blank'), placeholder:t('原表占位符', 'Placeholder'),
    existing:t('已有内容', 'Existing value'), formula:t('公式', 'Formula'), locked:t('已锁定', 'Locked'),
  }

  React.useEffect(() => { setPending(null) }, [sheet, formName, grid])
  React.useLayoutEffect(() => {
    const area = scroller.current
    if (!area) return
    area.scrollLeft = area.scrollTop = 0
  }, [raw, formName, sheet])
  React.useLayoutEffect(() => {
    const area = scroller.current
    const first = area?.querySelector('tr[data-selected=true]')
    if (!first) return
    const height = area.querySelector('thead').offsetHeight
    const top = first.offsetTop - height
    const last = area.querySelector('tr[data-selected=true]:has(+tr[data-selected=false]), tr[data-selected=true]:last-child') || first
    if (top < area.scrollTop || last.offsetTop + last.offsetHeight > area.scrollTop + area.clientHeight) {
      area.scrollTop = top
    }
  }, [raw, formName, sheet, current?.start])

  function choose(block, ids) {
    if (disabled || !onRows) return
    if (current && current !== block && ids.length) setPending({ block, ids })
    else onRows(ids)
  }
  function toggle(block, id) {
    const next = current === block ? rows : []
    choose(block, selected.has(id) ? next.filter(n => n !== id) : [...next,id].sort((a,b) => a-b))
  }
  function switchSheet(name) {
    if (disabled || name === sheet || !onSheet) return
    if (rows.length) setPending({ sheet:name })
    else onSheet(name)
  }
  function confirm() {
    if (disabled || !pending) return
    setPending(null)
    if (pending.sheet) onSheet(pending.sheet)
    else onRows(pending.ids)
  }
  function labelCell({ row, block, group }, field) {
    const isModule = field === 'module'
    const section = isModule ? block : group
    if (!raw && row.id !== section.start) return null
    if (raw && row.reason === '示例或汇总行') return <td key={field} className="pm-fg-extra">{isModule ? row.rawModule : row.rawGroup}</td>
    const text = raw ? isModule ? row.rawModule : row.rawGroup : section.name
    const { start, end, ids } = section
    const full = ids.length > 0 && ids.every(id => selected.has(id))
    const active = current === block
    const action = !ids.length ? readOnly : full ? t('✓ 已选 ' + count(ids.length), '✓ ' + count(ids.length) + ' selected')
      : active ? t('补齐 ' + count(ids.length), 'Select all ' + ids.length) : t('＋ 选此模块', '＋ Select module')
    const label = isModule ? t(`选择${text}模块`, `Select module ${text}`) : t(`选择${range(start,end)}，${text}`, `Select ${range(start,end)}, ${text}`)
    return <td key={field} rowSpan={raw ? 1 : end-start+1} className={'pm-fg-' + field} data-active={isModule && active} data-long={!raw && end-start >= 12}>
      {text && (preview ? <span className="pm-fg-static">{text}</span> : <button type="button" aria-label={label} title={range(start,end)} aria-pressed={full}
        disabled={disabled || !ids.length}
        data-fill-module={isModule ? text : undefined} data-fill-group={!isModule ? start : undefined}
        onClick={() => choose(block, isModule && full ? [] : ids)}>
        <span>{text}</span>
        {isModule && !raw && <><small>{range(start,end)}</small><b>{action}</b></>}
      </button>)}
    </td>
  }
  function cell(entry, { key, field }) {
    if (field === 'module' || field === 'group') return labelCell(entry, field)
    const { row, block } = entry
    if (!field) return <td key={key} className="pm-fg-extra">{row.extra?.[key]}</td>
    const state = row[field+'State']
    const stateText = stateLabel[state] || readOnly
    const hint = key + row.id + ' · ' + (fillGridReason(row.reason, english) || stateText)
    if (!row.selectable || !canFill(state)) {
      return <td key={key} className="pm-fg-fixed" title={hint}>
        <span><Mark lock/>{row[field] || (state !== 'blank' && stateText)}</span>
      </td>
    }
    if (preview) return <td key={key} className="pm-fg-target" title={hint}><span className="pm-fg-static">{row[field]}</span></td>
    const adjacent = offset => selected.has(row.id+offset) && canFill(entries[entry.index+offset]?.row[field+'State'])
    return <td key={key} className="pm-fg-target" data-field={field} data-state={state}
      data-start={selected.has(row.id) && !adjacent(-1)} data-end={selected.has(row.id) && !adjacent(1)}>
      <button type="button" title={hint} aria-label={hint + t(`，选择第${row.id}行`, `, select row ${row.id}`)}
        aria-pressed={selected.has(row.id)} disabled={disabled}
        onClick={() => toggle(block, row.id)}>{row[field]}</button>
    </td>
  }
  const file = formName?.split(/[\\/]/).at(-1)
  const hasRows = entries.length > 0 && visible.length > 0
  const extraDigits = Math.max(0, String(data.at(-1)?.id || 0).length - 2)
  const masked = raw && data.some(row => Object.values(row.extra || {}).includes('—'))
  const placeholder = data.find(row => row.titleState === 'placeholder' || row.bodyState === 'placeholder')
  const example = placeholder?.titleState === 'placeholder' ? placeholder.title : placeholder?.body
  const moduleCount = modules.filter(m => m.name && m.primary).length
  const groupCount = shared ? 0 : groups.filter(g => g.name && g.primary).length
  return <section className="pm-fg" aria-label={t('原表预览', 'Worksheet preview')}>
    <style>{styles}</style>
    <div className="pm-fg-head">
      <span className="pm-symbol pm-xlsx"><Icon name="sheet" size={21}/></span>
      <div className="pm-fg-info">
        <strong title={formName}>{file}</strong>
        <div>
          {sheets.length > 1 ? <select aria-label={t('工作表', 'Worksheet')} value={sheet} disabled={disabled || !onSheet} onChange={e => switchSheet(e.target.value)}>
            {sheets.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
          </select> : <span title={sheet}>{sheet}</span>}
          {moduleCount > 0 && <span>·　{t(`${moduleCount} 个模块`, plural(moduleCount,'module'))}</span>}
          {groupCount > 0 && <span>·　{t(`${groupCount} 项${grid.headers?.group || '分组'}`, plural(groupCount,'group'))}</span>}
        </div>
      </div>
      {onRefresh && <button type="button" className="pm-icon" disabled={disabled} onClick={() => onRefresh()}
        aria-label={t('刷新原表','Refresh worksheet')} title={t('刷新原表','Refresh worksheet')}><Icon name="refresh"/></button>}
      {hasRows && hasGroups && <div className="pm-fg-views" role="group" aria-label={t('表格视图','Worksheet view')}>
        <button type="button" aria-pressed={!raw} onClick={() => setOriginal(false)}>{t('按模块看','By module')}</button>
        <button type="button" aria-pressed={raw} onClick={() => setOriginal(true)}>{t('看原表','Original')}</button>
      </div>}
    </div>
    {hasRows && <div ref={scroller} className="pm-fg-scroll" tabIndex={0} role="region" aria-label={t('表格内容', 'Worksheet contents')}>
      <table className="pm-fg-table" data-original={raw} aria-label={sheet || file} style={{
        '--fg-number-pad':extraDigits*8+'px', minWidth:raw ? 60+extraDigits*8+visible.length*106 : undefined,
      }}>
        <colgroup><col className="pm-fg-index"/>{visible.map(col => <col key={col.key} data-col={col.field}/>)}</colgroup>
        <thead><tr><th scope="col">{t('行号','Row')}</th>
          {visible.map(({ key, label, field }) => {
            const target = field === 'title' || field === 'body'
            return <th key={key} scope="col" data-target={target}><small>{key}</small>{label}{target && !raw && <Mark/>}</th>
          })}
        </tr></thead>
        <tbody>
          {raw && grid.headerRow > 0 && <tr className="pm-fg-header-row"><th scope="row">{grid.headerRow}</th>{visible.map(col => <td key={col.key}>{col.label}</td>)}</tr>}
          {entries.map(entry => {
            const { row, block } = entry
            const id = row.id
            const checked = selected.has(id)
            return <tr key={id} data-row={id} data-selected={checked} data-block={block.start === id}>
              <th scope="row" title={fillGridReason(row.reason, english) || undefined}>
                {row.selectable && !preview ? <label><input type="checkbox" checked={checked} disabled={disabled}
                  aria-label={t(`第${id}行`, `Row ${id}`)} onChange={() => toggle(block,id)}/>{id}</label> : id}
              </th>
              {visible.map(col => cell(entry, col))}
            </tr>
          })}
        </tbody>
      </table>
    </div>}
    {(!hasRows || grid?.reason || grid?.truncated) && <div className="pm-fg-note" role="status">
      {fillGridReason(grid?.reason, english) || (!hasRows && t('未识别到可预览的表格，请切换工作表或刷新原表。','No preview is available. Switch sheets or refresh.'))}
      {grid?.truncated && t(' 仅显示部分原表内容。',' Only part of this sheet is shown.')}
    </div>}
    {hasRows && <div className="pm-fg-foot">
      <span>{preview ? t('只读预览，确认使用这份表后即可选择范围。','Read-only preview. Confirm this workbook to select rows.') : t(raw || shared ? '点模块名或行号选范围' : '点模块或分组选择，点行号微调', shared ? 'Select a module or row number.' : 'Select a module or group, then adjust rows by number.')}
        {!preview && !raw && example && example.length <= 12 && <small>· {t(example + ' 为原表占位符', example + ' is a placeholder.')}</small>}
      </span>
      <span><Mark lock/>{masked ? t('— 表示已隐藏的内容','— indicates hidden values') : t('原表只读','Read-only original')}</span>
    </div>}
    {pending && current && <Modal title={t('换到' + (pending.sheet || pending.block.name) + '？', 'Switch to ' + (pending.sheet || pending.block.name) + '?')}
      close={() => setPending(null)} closeLabel={t('关闭','Close')}>
      <p>{pending.sheet
        ? t(`切换工作表会取消当前选中的 ${count(rows.length)}，请在新表中重新选择范围。`, `This clears the current ${count(rows.length)}. Select a new range in the other sheet.`)
        : t(`一次只能选一个模块。将取消${current.name}的 ${count(rows.length)}，改选${pending.block.name}的 ${count(pending.ids.length)}，并重新匹配材料。`,
          `Select one module at a time. Replace ${count(rows.length)} in ${current.name} with ${count(pending.ids.length)} in ${pending.block.name} and match references again?`)}</p>
      <div className="pm-row pm-fg-actions">
        <button type="button" className="pm-outline" onClick={() => setPending(null)}>{t('保留当前选区','Keep selection')}</button>
        <button type="button" className="pm-primary" disabled={disabled} onClick={confirm}>{t('确认改选','Switch')}</button>
      </div>
    </Modal>}
  </section>
}
