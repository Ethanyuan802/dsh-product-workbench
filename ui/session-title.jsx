import * as React from 'react'
import { entries } from './locales.js'

export const inject = ['slots', 'sessions']
const presets = new Set(entries.map(task => task.id))

// RC.5 already shows a hover card for pointer users. Mount a zero-width
// keyboard equivalent in the row's official action slot, outside tab order.
export function KeyboardTitle({ sessionId, displayTitle, useSessionAccess, useSessions }) {
  const allowed = useSessionAccess(sessionId, 'session/follow')
  const preset = useSessions(state => state.projectionsBySession?.[sessionId]?.values.agentPreset
    ?? state.byId[sessionId]?.projectionValues?.agentPreset)
  if (!allowed || !presets.has(preset) || !displayTitle?.trim()) return null
  return <TitlePreview sessionId={sessionId} title={displayTitle} />
}

function TitlePreview({ sessionId, title }) {
  const ref = React.useRef(null)
  React.useLayoutEffect(() => {
    const tip = ref.current
    const row = tip.closest('[role="treeitem"]')
    if (!row || row.dataset.rowKey !== 'session:' + sessionId || typeof tip.showPopover !== 'function' || typeof tip.hidePopover !== 'function') return
    tip.hidden = false
    const view = row.ownerDocument.defaultView
    let observer
    function position() {
      const rect = row.getBoundingClientRect()
      if (rect.bottom <= 0 || rect.top >= view.innerHeight) { close(); return }
      const w = tip.offsetWidth, h = tip.offsetHeight
      const room = view.innerWidth - w - 8
      const x = Math.min(rect.right + 8, room)
      const y = x >= rect.right ? rect.top : rect.bottom + h + 12 < view.innerHeight ? rect.bottom + 4 : rect.top - h - 4
      tip.style.left = Math.max(8, x) + 'px'
      tip.style.top = Math.max(8, Math.min(y, view.innerHeight - h - 8)) + 'px'
    }
    function close() {
      observer?.disconnect()
      observer = undefined
      if (tip.matches(':popover-open')) tip.hidePopover()
      view.removeEventListener('resize', position)
      view.removeEventListener('scroll', position, true)
    }
    function show() {
      const active = row.ownerDocument.activeElement
      if (!row.contains(active) || !active.matches(':focus-visible') || row.matches(':hover')) return
      if (!tip.matches(':popover-open')) tip.showPopover()
      if (!observer && view.IntersectionObserver) {
        observer = new view.IntersectionObserver(([change]) => { if (!change.isIntersecting) close() })
        observer.observe(row)
      }
      view.addEventListener('resize', position)
      view.addEventListener('scroll', position, true)
      position()
    }
    function blur(event) { if (!row.contains(event.relatedTarget)) close() }
    function key(event) { if (event.key === 'Escape') close() }
    const handlers = { focusin: show, focusout: blur, keydown: key, pointerenter: close, pointerdown: close }
    for (const [name, fn] of Object.entries(handlers)) row.addEventListener(name, fn)
    show()
    return () => {
      close()
      tip.hidden = true
      for (const [name, fn] of Object.entries(handlers)) row.removeEventListener(name, fn)
    }
  }, [sessionId, title])
  return <span ref={ref} hidden popover="manual" aria-hidden="true" data-pm-title-preview=""
    style={{
      position: 'fixed', inset: 'auto', margin: 0, padding: '12px 16px', border: 0,
      width: 'min(244px, 100vw - 16px)', maxHeight: 'calc(100vh - 16px)', boxSizing: 'border-box',
      overflowWrap: 'anywhere', whiteSpace: 'normal', lineHeight: '20px', fontSize: 14,
      pointerEvents: 'none', color: 'var(--dsw-alias-hovercard-label-primary)',
      background: 'var(--dsw-alias-hovercard-bg)', borderRadius: 'var(--dsw-radius-lg)',
      boxShadow: 'var(--dsw-shadow-lv3)',
    }}>{title}</span>
}

export function apply(ctx) {
  const name = 'sidebar.workspaces.session.row.action'
  ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'product-pm-keyboard-title', order: 900 }, KeyboardTitle))
}
