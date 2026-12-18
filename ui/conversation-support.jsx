import * as React from 'react'
import { entries } from './locales.js'
import { validRelativePath, containsLocation, webParts } from './workflows.js'
import styles from './conversation-support.css'

export const inject = ['slots', 'locale', 'sessions', 'uiWorkspace']
const locale = 'productPmConversation'
const presets = new Set(entries.map(row => row.id))
const labels = {
  'workspace-write': ['工作区可修改', 'Workspace writable'],
  'read-only': ['只读', 'Read only'],
  'danger-full-access': ['完全访问', 'Full access'],
  auto: ['自动审批 · 可修改', 'Auto review · writable'],
  unknown: ['权限待核对', 'Check permissions'],
  blocked: ['不可发送', 'Sending unavailable'],
  tips: ['/ 调用指令　@ 引用文件或对话', '/ Commands　@ Files or chats'],
  title: ['复制会话名', 'Copy session title'],
  copy: ['复制回复（隐藏本机路径）', 'Copy reply without local paths'],
  copied: ['已复制', 'Copied'],
  copyFailed: ['复制失败，请检查剪贴板权限后重试', 'Check clipboard access and try again'],
  preview: ['预览', 'Preview'],
  branch: ['分支对话', 'Branch chat'],
  branching: ['正在创建分支…', 'Creating branch…'],
  branchHint: ['从这条回复继续新对话，保留原会话。', 'Start a new chat from this reply and keep the original.'],
  branchFailed: ['未能打开分支，请检查会话列表和权限。', 'Could not open branch. Check the session list and permissions.'],
}
const dictionary = index => Object.fromEntries(Object.entries(labels).map(([key, pair]) => [key, pair[index]]))

// RC.5 projects the selected preset ID, not effective filesystem grants.
// Do not infer a write mode from a missing or deployment-specific selection.
export function permissionLabel(value, canPrompt) {
  if (!canPrompt) return 'blocked'
  return ['workspace-write', 'read-only', 'danger-full-access', 'auto'].includes(value) ? value : 'unknown'
}

export function ComposerStatus({ input, t, useAccess, useProjection }) {
  const preset = useProjection('agentPreset')
  const permission = useProjection('permissions')
  const allowed = useAccess('session/prompt')
  if (!presets.has(preset)) return null
  const mode = permissionLabel(permission?.currentValue, allowed)
  return <div className="pm-conversation pm-composer-status">
    <style>{styles}</style>
    <span className="pm-permission" data-mode={mode} role="status">{t(mode)}</span>
    {allowed && input.phase === 'plain' && !input.draft && !input.attachmentIds.length &&
      <span className="pm-input-tips">{t('tips')}</span>}
  </div>
}

// The host already shows a hover card. Add a keyboard-reachable full title
// before Archive in the More menu without consuming another pixel in the row.
export function SessionTitle({ t, displayTitle, sessionId, useSessionAccess, useSessions, useMenuOpenState }) {
  const allowed = useSessionAccess(sessionId, 'session/follow')
  const preset = useSessions(state => state.projectionsBySession?.[sessionId]?.values.agentPreset
    ?? state.byId[sessionId]?.projectionValues?.agentPreset)
  const [, setOpen] = useMenuOpenState()
  const [failed, setFailed] = React.useState(false)
  if (!allowed || !presets.has(preset) || !displayTitle?.trim()) return null
  return <button type="button" role="menuitem" className="pm-conversation pm-session-title"
    onClick={async () => {
      try { await navigator.clipboard.writeText(displayTitle); setOpen(false) }
      catch { setFailed(true) }
    }}>
    <style>{styles}</style>
    <span>{t('title')}</span>
    <bdi>{displayTitle}</bdi>
    {failed && <span role="alert">{t('copyFailed')}</span>}
  </button>
}

const documentName = /\.(?:docx|xlsx|pptx|pdf)$/iu
function decoded(text) {
  try { return decodeURIComponent(text) } catch { return text }
}

// Only expose an open action for a literal file under the current workspace.
// The owner-provided openFile callback retains RC.5's permission and preview flow.
export function shareReply(text, cwd) {
  const files = new Map()
  const root = cwd?.replaceAll('\\', '/').replace(/\/+$/, '')
  function file(path) {
    const normalized = path.replace(/^file:\/\/(?:localhost)?(?=\/)/iu, '').replace(/^\/(?=[a-z]:[\\/])/iu, '').replaceAll('\\', '/')
    const name = normalized.split('/').at(-1)
    if (!name || !documentName.test(name)) return ''
    if (root && normalized.startsWith(root + '/')) {
      const relative = normalized.slice(root.length + 1)
      if (!/[:%?#\u202a-\u202e\u2066-\u2069]/u.test(relative) && validRelativePath(relative)) {
        files.set(normalized, { name, path: normalized })
      }
    }
    return name
  }
  function cleanLocal(line) {
    const links = line.replace(/\[([^\]\n]*)\]\((<[^<>\n]*>|(?:[^()<>\n]|\([^()\n]*\))*)\)/gu, (all, label, target) => {
      const path = decoded(target.replace(/^<|>$/gu, ''))
      if (!containsLocation(path) && !path.startsWith('/')) return all
      return file(path) || (containsLocation(decoded(label)) ? '' : label)
    })
    if (!containsLocation(decoded(links)) && !(root && links.includes(root + '/'))) return links
    const result = links.replace(/(?:file:\/\/[^/\s]*\/|\b[a-z]:[\\/]|\\\\|\/(?:Users|home|root|private|tmp|Volumes|mnt|var|opt|data|srv)\/|~[\\/])[^\r\n`<>]*?\.(?:docx|xlsx|pptx|pdf)(?![\w.\\/])/giu, path => file(path))
    // An ambiguous location (including a URL-encoded home) is safer to omit
    // than to copy a partial username or silently turn it into an open action.
    if (containsLocation(decoded(result)) || (root && result.includes(root + '/'))) {
      // Keep any closing delimiter of the preceding public link.
      return result.match(/^[\s\])），。；！？、】”’,;|｜]*/u)[0] + '…'
    }
    return result
  }
  // A web path such as example.org/home/... is not a local folder. Keep
  // ordinary HTTP links intact but still scrub local paths in query strings.
  const clean = text.split(/\r?\n/u).map(line => webParts(line)
    .map((part,index) => {
      if (index % 2 === 0) return cleanLocal(part)
      const location = decoded(part)
      if (/(?:file:\/\/|\\\\|\b[a-z]:[\\/])/iu.test(location.slice(location.indexOf('://')+3))
        || (root && location.includes(root + '/')) || containsLocation(location.split(/[?#]/u).slice(1).join('?'))) return '…'
      return part
    }).join('')).join('\n')
  return { clean, files: [...files.values()] }
}

// A tail's owner seq identifies the final assistant message. Forking instead
// requires turn/end.seq. Apply the same later-node guard as RC.5 TurnTailNodeView.
export function completedReply(snapshot, turn, seq) {
  if (turn?.status !== 'closed') return null
  let later = false
  let data
  for (const key of snapshot.locations.getTurn(turn.turn)) {
    const node = snapshot.nodes.get(key)
    if (!node) continue
    if (node.kind === 'turn-tail') data = node.data
    else if (!['turn-process', 'turn-max-tokens'].includes(node.kind) && node.anchorSeq > seq) later = true
  }
  if (!data?.closing?.finalNode.messageId || data.closing.finalNode.seq !== seq || data.turn !== turn.turn) return null
  if (data.seq !== turn.end?.seq || !Number.isSafeInteger(data.seq) || data.seq <= seq) return null
  return { data, canBranch: !later && data.branchUnavailable === false }
}

export function ReplyActions({ t, turn, seq, sessionId, useProjection, useSessions, useAccess, useChat, openFile, fork, open }) {
  const preset = useProjection('agentPreset')
  const allowed = useAccess('session/fork')
  const cwd = useSessions(state => state.byId[sessionId]?.cwd)
  const enabled = presets.has(preset)
  const tail = useChat(snapshot => enabled ? completedReply(snapshot, turn, seq)?.data : null)
  const canBranch = useChat(snapshot => enabled && allowed && completedReply(snapshot, turn, seq)?.canBranch)
  const [busy, setBusy] = React.useState(false)
  const [result, setResult] = React.useState('')
  const hint = React.useId()
  const running = React.useRef(false)
  const alive = React.useRef(true)
  React.useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  const share = React.useMemo(() => {
    if (!tail || preset === 'task-weekly') return null
    const text = tail.closing.blocks.filter(block => block.kind === 'text').map(block => block.text).join('')
    const output = shareReply(text, cwd)
    const names = new Set(output.files.map(file => file.name.normalize('NFC').toLowerCase()))
    if (names.size !== output.files.length) {
      output.files = output.files.map((file, i) => ({ ...file, name: (i + 1) + ' · ' + file.name }))
    }
    return text !== output.clean && output.clean.replace(/[\s…]/gu, '') ? output : null
  }, [tail, cwd, preset])
  if (!tail || (!canBranch && !share)) return null
  async function branch() {
    if (!canBranch || running.current) return
    running.current = true
    setBusy(true)
    setResult('')
    try {
      const child = await fork(tail.seq)
      if (alive.current) open(child)
    } catch { setResult('branchFailed') }
    finally { running.current = false; setBusy(false) }
  }
  return <div className="pm-conversation pm-reply-actions">
    {share?.files.map(({ name, path }) => <button type="button" key={path} onClick={() => openFile(path)}>
      {t('preview')} <bdi>{name}</bdi>
    </button>)}
    {share && <button type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(share.clean); setResult('copied') }
      catch { setResult('copyFailed') }
    }}>{t('copy')}</button>}
    {canBranch && <span className="pm-fork-action">
      <button type="button" disabled={busy} aria-describedby={hint} onClick={branch}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 14V2M1.5 4.5 4 2l2.5 2.5M4 11c0-5 8-1 8-7V2m-2.5 2.5L12 2l2.5 2.5" />
        </svg>
        {t(busy ? 'branching' : 'branch')}
      </button>
      <span id={hint} className="pm-fork-hint">{t('branchHint')}</span>
    </span>}
    {result && <span role="status">{t(result)}</span>}
  </div>
}

export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(locale, { zh: dictionary(0), en: dictionary(1) }))
  function register(name, id, component, options = {}) {
    ctx.slots.inject(name, () => ctx.slots.register({ name, id, locale, ...options }, component))
  }
  register('conversation.input.dock', 'product-pm-permission', ComposerStatus, { order: 800 })
  register('sidebar.workspaces.session.menu.item', 'product-pm-full-title', SessionTitle)
  register('conversation.chat.turnTail', 'product-pm-reply-actions', ReplyActions, {
    inject: sessionId => ({
      fork: atSeq => ctx.sessions.fork({ sessionId, atSeq, increaseTitle: true }),
      open: id => ctx.uiWorkspace.openSession(id),
    }),
  })
}
