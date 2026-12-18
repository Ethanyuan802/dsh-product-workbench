import * as React from 'react'
import { entries } from './locales.js'
import { containsLocation } from './workflows.js'

export const inject = ['slots']
const presets = new Set(entries.map(item => item.id))

// Match RC5 presentedForClosing: first path position, latest event coordinates.
// Number the entire group on a collision (including initially collapsed files).
export function fileLabel(presented, actionUrl, sessionId) {
  if (!Array.isArray(presented) || typeof actionUrl !== 'string' || !actionUrl.startsWith('api/present.open?')) return
  const args = new URLSearchParams(actionUrl.slice(actionUrl.indexOf('?') + 1))
  if (args.size !== 3 || args.get('sessionId') !== sessionId) return
  const files = new Map()
  for (const file of presented) {
    if (typeof file?.path !== 'string' || !Number.isSafeInteger(file.seq) || !Number.isSafeInteger(file.index) || file.seq < 0 || file.index < 0) return
    files.set(file.path, file)
  }
  let selected
  const names = new Set()
  let position = 0
  for (const { path, seq, index } of files.values()) {
    const name = path.split(/[\\/]/u).at(-1)
    if (!name) return
    names.add(name.normalize('NFC').toLowerCase())
    position++
    if (String(seq) === args.get('seq') && String(index) === args.get('index')) {
      if (selected) return
      selected = { path, name, position }
    }
  }
  if (!selected) return
  return { ...selected, display: files.size === names.size ? selected.name : selected.position + ' · ' + selected.name }
}

// Work from real glyph bounds: an ellipsized DOM text node still contains its
// invisible tail. Reserve a version and extension before filling the prefix.
export function fitCaption(display, width, ellipsis, measure) {
  const end = display.length
  if (width <= 0 || measure(0, end) <= width) return display
  const suffix = /(?:[_. -]?v\d+(?:\.\d+)*|[_. -]?第?\d+版)?\.[a-z\d]{1,12}$/iu.exec(display)
  const stemEnd = suffix?.index ?? end
  const tailWidth = measure(stemEnd, end)
  const limit = width - ellipsis
  const parts = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter().segment(display.slice(0, stemEnd)), part => part.index)
    : Array.from(display.slice(0, stemEnd).matchAll(/./gsu), part => part.index)
  parts.push(stemEnd)
  const last = parts.length - 1
  function maxFit(predicate) {
    let low = 0, high = last
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (predicate(middle)) low = middle
      else high = middle - 1
    }
    return low
  }
  if (tailWidth > limit) return display.slice(stemEnd) || display
  const tailLimit = suffix && !/^\.[a-z\d]+$/iu.test(suffix[0]) ? tailWidth : Math.max(tailWidth, limit / 3)
  const cut = parts[last - maxFit(n => measure(parts[last - n], end) <= tailLimit)]
  const remaining = limit - measure(cut, end)
  const head = parts[maxFit(n => measure(0, parts[n]) <= remaining)]
  return display.slice(0, head) + '…' + display.slice(cut)
}

function watchCaption(caption, text, display) {
  const view = caption.ownerDocument?.defaultView
  if (!view?.ResizeObserver) return
  let rendered = display
  const resize = () => {
    if (text.data !== rendered || text.parentNode !== caption) return
    const width = caption.getBoundingClientRect().width
    if (!width) return
    if (text.data !== display) text.data = display
    const range = caption.ownerDocument.createRange()
    const measure = (start, end) => {
      if (start === end) return 0
      range.setStart(text, start)
      range.setEnd(text, end)
      return range.getBoundingClientRect().width
    }
    const em = parseFloat(view.getComputedStyle(caption).fontSize)
    rendered = fitCaption(display, width, em + 1, measure)
    if (rendered !== display) text.data = rendered
  }
  const observer = new view.ResizeObserver(resize)
  observer.observe(caption)
  return () => {
    observer.disconnect()
    if (text.data === rendered) text.data = display
  }
}

// Measure the original line against the full caption width, before reserving
// space for the button. RC5 temporarily replaces this span with a hover hint.
export function watchSummary(info, onChange) {
  const view = info.ownerDocument?.defaultView
  if (!view?.ResizeObserver || !view.MutationObserver || !view.HTMLDialogElement?.prototype.showModal || !onChange) return
  const caption = info.previousElementSibling
  const key = 'data-pm-summary-source'
  const check = () => {
    const label = info.firstElementChild
    const value = label?.textContent?.trim()
    const width = caption.getBoundingClientRect().width
    let summary = ''
    if (width && value && !info.hasAttribute('role') && info.children.length === 2 &&
        label.matches('span') && label.nextElementSibling?.matches('span') &&
        !containsLocation(value.normalize('NFKC'))) {
      info.setAttribute(key, '')
      if (label.getBoundingClientRect().width > width) summary = value
    }
    if (!summary) info.removeAttribute(key)
    onChange(summary)
  }
  const resize = new view.ResizeObserver(check)
  const data = new view.MutationObserver(check)
  resize.observe(caption)
  data.observe(info, { characterData: true, childList: true, subtree: true, attributes: true, attributeFilter: ['role'] })
  check()
  return () => {
    data.disconnect()
    resize.disconnect()
    info.removeAttribute(key)
    onChange('')
  }
}

const summaryCss = `
[data-presented-file] [data-pm-summary-source] { margin-right: 52px; }
[data-presented-file] [data-pm-summary-source] > span:first-child { display: inline !important; }
[data-presented-file] [data-pm-summary-source] > span:last-child { display: none !important; }
[data-presented-file] div:has(> [data-pm-summary-source]) + div { position: relative; }
[data-pm-summary-trigger], [data-pm-summary] button {
  background: transparent; color: var(--dsw-alias-link); font: inherit;
  cursor: pointer; border: 0; border-radius: 5px; padding: 4px;
}
[data-pm-summary-trigger] {
  position: absolute; right: calc(100% + 8px); top: calc(50% - 1px);
  font-size: 11px; line-height: 16px; white-space: nowrap;
}
[data-pm-summary-trigger]:focus-visible, [data-pm-summary] button:focus-visible { outline: 2px solid currentColor; }
[data-pm-summary] {
  box-sizing: border-box; margin: auto; width: min(420px, 90vw); padding: 18px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font-size: 14px; pointer-events: auto; user-select: text;
}
[data-pm-summary]::backdrop { background: rgb(0 0 0 / 35%); }
[data-pm-summary] header { display: flex; align-items: center; justify-content: space-between; }
[data-pm-summary] p { margin: 12px 0 0; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 55vh; overflow: auto; }
`

function SummaryAction({ summary, display }) {
  const [open, setOpen] = React.useState(false)
  const dialog = React.useRef(null)
  React.useLayoutEffect(() => {
    if (open) dialog.current.showModal()
  }, [open])
  return <>
    <button data-pm-summary-trigger="" type="button" aria-haspopup="dialog" aria-label={'查看摘要 · ' + display}
      onClick={() => setOpen(true)}>查看摘要</button>
    {open && <dialog data-pm-summary="" ref={dialog} aria-label={'文件摘要 · ' + display} onClose={() => setOpen(false)}>
      <header><strong>文件摘要</strong><button type="button" onClick={() => dialog.current.close()}>关闭</button></header>
      <div style={{ overflowWrap: 'anywhere', fontSize: 12, marginTop: 8 }}>{display}</div>
      <p>{summary}</p>
    </dialog>}
  </>
}

// RC5 offers a per-card action slot, but no props for its native preview button.
// Leave unknown layouts alone. Keep the native i18n string, menu and callbacks.
export function labelCard(marker, { name, path, display }, t, onSummary) {
  const card = marker.closest('[data-presented-file]')
  if (!card?.parentElement?.matches('[data-presented-files-row]')) return
  const button = card.querySelector(':scope > button[type="button"]:first-child')
  const info = card.querySelector('[data-presented-description]')
  const caption = info?.previousElementSibling
  const text = caption?.firstChild
  if (!button || !caption?.matches('span') || caption.childNodes.length !== 1 ||
      text.nodeType !== 3 || text.data !== name || button.children.length !== 0) return
  let title = button.getAttribute('title')
  if (title?.split(/[\\/]/u).at(-1) !== name) return
  let before, after
  const refresh = () => {
    const label = button.getAttribute('aria-label')
    const expected = t('presented.previewCard', { name: path })
    if (!label || (label !== expected && label !== after) || !expected.includes(path)) return
    const currentTitle = button.getAttribute('title')
    if (currentTitle !== null) {
      if (currentTitle.split(/[\\/]/u).at(-1) !== name) return
      title = currentTitle
      button.removeAttribute('title')
    }
    before = expected
    after = t('presented.previewCard', { name: display })
    if (label !== after) button.setAttribute('aria-label', after)
    if (display !== name && text.data === name) text.data = display
  }
  refresh()
  if (!after) return
  const stopCaption = watchCaption(caption, text, display)
  const stopSummary = watchSummary(info, onSummary)
  const observer = new MutationObserver(refresh)
  observer.observe(button, { attributes: true, attributeFilter: ['aria-label', 'title'] })
  return () => {
    observer.disconnect()
    stopCaption?.()
    stopSummary?.()
    if (button.getAttribute('aria-label') === after) button.setAttribute('aria-label', before)
    if (!button.hasAttribute('title')) button.setAttribute('title', title)
    if (text.data === display && display !== name) text.data = name
  }
}

export function PresentedFileLabel({ actionUrl, sessionId, useProjection, useChat, t }) {
  const active = presets.has(useProjection('agentPreset'))
  const [summary, setSummary] = React.useState('')
  const [marker, setMarker] = React.useState(null)
  const turn = Number(marker?.closest('[data-turn-tail]')?.getAttribute('data-turn-tail'))
  const files = useChat(snapshot => active && turn > 0
    ? snapshot.timeline.turns.get(turn)?.data.get('deliverables')?.presented : undefined)
  const label = React.useMemo(() => fileLabel(files, actionUrl, sessionId), [files, actionUrl, sessionId])
  React.useLayoutEffect(() => {
    if (marker && label && active) return labelCard(marker, label, t, setSummary)
  }, [marker, label, active, t])
  return active ? <>
    <style ref={setMarker}>{summaryCss}</style>
    {label && summary && <SummaryAction key={JSON.stringify([sessionId, actionUrl, label.path, summary])}
      summary={summary} display={label.display} />}
  </> : null
}

export function apply(ctx) {
  const name = 'deliverables.file.actions'
  ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'product-pm-file-label', locale: 'deliverables' }, PresentedFileLabel))
}
