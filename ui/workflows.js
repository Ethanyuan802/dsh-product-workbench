import { entries } from './locales.js'

// The home should not disclose account names or absolute paths in a screenshot.
export function shortLocation(path) {
  const parts = path.split(/[\\/]/u).filter(Boolean)
  const leaf = parts.at(-1) || path
  const parent = parts.at(-2)
  const privateParent = /^(?:Users|home)$/iu.test(parts.at(-3)) || /^[a-z]:$/iu.test(parent)
  return { leaf, parent: !privateParent && parent ? parent : '' }
}

export function projectName(workspace) {
  return workspace.title?.trim() || workspace.path.split(/[\\/]/).filter(Boolean).at(-1) || workspace.path
}

export function projectSession(workspace, sessions, archived) {
  const hidden = new Set(archived)
  let latest
  for (const id of workspace.sessionIds) {
    const row = sessions.byId[id]
    if (!row || row.blank || hidden.has(id) || row.cwd !== workspace.path) continue
    if (!latest || row.updatedAt > latest.updatedAt) latest = row
  }
  return latest
}

export function chooseWorkspace(items, sessions, archived, remembered) {
  const selected = items.find(item => item.workspaceId === remembered)
  if (selected) return selected
  let recent, max = -Infinity
  for (const workspace of items) {
    const when = projectSession(workspace, sessions, archived)?.updatedAt ?? (Date.parse(workspace.createdAt) || 0)
    if (when > max) { recent = workspace; max = when }
  }
  return recent
}

// Some host methods do not take a signal, or only observe it after opening.
// Detach the caller on cancellation. Always observe a late rejection.
export function waitFor(signal, promise) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    const done = handler => value => {
      signal.removeEventListener('abort', abort)
      handler(value)
    }
    Promise.resolve(promise).then(done(resolve), done(reject))
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}

// RC5's WorkspaceController has no refresh command. Read a one-shot, access-
// filtered baseline. Never mutate its store or leave another subscription open.
export async function readBaseline(remote, signal) {
  const stop = new AbortController()
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(8000)])
  const lifetime = AbortSignal.any([deadline, stop.signal])
  const read = async () => {
    lifetime.throwIfAborted()
    for await (const frame of remote.workspace.follow(lifetime)) {
      lifetime.throwIfAborted()
      if (frame.type !== 'baseline' || !Array.isArray(frame.value?.items)) break
      stop.abort()
      return { ...frame.value, phase: 'ready', state: 'idle', recovered: true }
    }
    throw new Error('READ_FAILED')
  }
  try { return await waitFor(deadline, read()) } finally { stop.abort() }
}

export function validRelativePath(path) {
  return typeof path === 'string' && !!path && !/^(?:[a-z]:|[\\/])|[\u0000-\u001f\u007f]/i.test(path)
    && !path.split(/[\\/]/).some(part => !part || part === '..' || part === '.')
}

export function preparePrompt(t, { scope, files = [], draft = '', review = false }) {
  if (!['input', 'files', 'project'].includes(scope)) throw new Error('INVALID_FILE')
  if (scope === 'files' && (!Array.isArray(files) || !files.length || files.some(f => !validRelativePath(f?.path)))) throw new Error('INVALID_FILE')
  if (review && (scope !== 'files' || files.length < 2)) throw new Error('INVALID_FILE')
  const scopeText = t('scope.' + scope + 'Text')
  if (scope !== 'files') return [draft.trim(), scopeText].filter(Boolean).join('\n\n')
  const selection = files.map(({ path, version, archived }) => ({
    path, ...(version ? { version } : {}), ...(archived === true ? { archived: true } : {}),
  }))
  if (new Set(selection.map(file => file.path.replaceAll('\\', '/'))).size !== files.length ||
      new Set(files.map(file => JSON.stringify([file.workspaceId, file.workspacePath]))).size > 1) throw new Error('INVALID_FILE')
  if (!review) return [draft.trim(), scopeText, t('versionPlan'), JSON.stringify(selection)].filter(Boolean).join('\n\n')
  if (selection.some(({ path }) => path.length > 2048 || !/\.(?:docx|xlsx|pptx|pdf)$/iu.test(path))) throw new Error('INVALID_FILE')
  if (selection.some(({ version }) => typeof version !== 'string' || !version.trim() || version.length > 1024)) throw new Error('VERSION_UNKNOWN')
  const decision = draft.trim()
  if (Array.from(decision).length > 800) throw new Error('REVIEW_TOO_LONG')
  const batches = []
  // Keep the user's base first in every call, even across the 12-file boundary.
  for (let i = 1; i < selection.length; i += 11) {
    const group = [selection[0], ...selection.slice(i, i + 11)]
    const type = group[0].path.split('.').at(-1).toLowerCase()
    const compare = group.length === 2 && type !== 'pdf' && group[1].path.toLowerCase().endsWith('.' + type)
    batches.push({ files: group, ...(decision ? { decision } : {}), ...(compare ? { compare: true } : {}) })
  }
  return [t('compareText'), scopeText, t('comparePlan'), t('versionPlan'), decision && t('reviewDecision'),
    JSON.stringify(batches)].filter(Boolean).join('\n\n')
}

// A preset supplies the default boundary. Keep the user's own chat input intact.
// Explicit workspace and file authorizations stay visible in the draft.
export function prepareTaskPrompt(t, options) {
  if (options.scope === 'input' && !options.review) return options.draft ?? ''
  return preparePrompt(t, options)
}

export function initialize(ctx, id, prompt) {
  const binding = ctx.sessions.binding(id)
  if (!binding) throw new Error('NO_SESSION')
  const result = ctx.conversation.input.requestDraftInitialization(binding, { prompt, whenDraftExists: 'keep' })
  if (result !== 'applied') throw new Error('DRAFT_EXISTS')
}

// This RPC carries only the session preference. Never read or rewrite the draft.
export async function guidance(ctx, id, preset, enabled, base, signal = AbortSignal.timeout(8000)) {
  if (!entries.some(entry => entry.id === preset)) throw new Error('GUIDE_FAILED')
  const invoke = async () => {
    signal.throwIfAborted()
    const cwd = ctx.sessions.list.getSnapshot().byId[id]?.cwd
    if (cwd && base && base !== cwd) throw new Error('WORKSPACE_CHANGED')
    if (!(base || cwd)) throw new Error('GUIDE_FAILED')
    const result = await waitFor(signal, ctx.remote.productPmKnowledge.deliveryAction(id,
      JSON.stringify({ base: base || cwd, action: 'guidance', preset, enabled })))
    signal.throwIfAborted()
    const value = result?.ok && JSON.parse(result.value)
    if (typeof value?.enabled !== 'boolean' || (enabled !== undefined && value.enabled !== enabled))
      throw new Error('GUIDE_FAILED')
    return value.enabled
  }
  try {
    return await waitFor(signal, ctx.sessions.using ? ctx.sessions.using(id, { source: 'controllerOperation', signal }, invoke) : invoke())
  } catch (error) {
    signal.throwIfAborted()
    throw new Error('GUIDE_FAILED', { cause: error })
  }
}

// DSH registers browser Files before the public input API can accept their IDs.
// Keep this adapter isolated. Never substitute filenames or broaden project access.
function attachToDraft(ctx, id, binding, files) {
  const controller = ctx.conversation
  const input = controller.input.for(binding.ctx)
  if (!controller.createDrafts || !controller.releaseDraftAttachment || !input.addAttachments ||
      !input.removeAttachment || binding.session.getSnapshot().subagent !== null) throw new Error('ATTACH_FAILED')
  let allowed = false
  const off = ctx.uiSession.whenAccess(id, 'fileUploads/upload', () => {
    allowed = true
    return () => { allowed = false }
  })
  const drafts = []
  let added = false
  const rollback = () => {
    for (const draft of drafts) {
      if (!added || input.removeAttachment(draft.id)) controller.releaseDraftAttachment(draft.id)
    }
  }
  try {
    if (!allowed) throw new Error('ATTACH_FAILED')
    for (const file of files) drafts.push(...controller.createDrafts(id, [file], true))
    if (drafts.length !== files.length || !input.addAttachments(drafts.map(draft => draft.id))) throw new Error('ATTACH_FAILED')
    added = true
    return rollback
  } catch (error) {
    rollback()
    throw error
  } finally { off() }
}

// RC5 exposes the host-wide image policy on retained session projections.
// Do not open any previous chats to obtain it. Check again on the actual target.
const knownLimits = new WeakMap()
const retries = new WeakMap()
function checkImages(files, limits) {
  if (!limits) return
  const images = files.filter(file => /^image\//i.test(file.type))
  if (images.length && (images.length > limits.maxImagesPerMessage ||
        images.some(file => !limits.mediaTypes.includes(file.type) || file.size > limits.maxImageBytes) ||
        images.reduce((total, file) => total + file.size, 0) > limits.maxMessageImageBytes)) throw new Error('IMAGE_LIMIT')
}

function preflight(ctx, workspace, files) {
  if (!files.some(file => /^image\//i.test(file.type))) return
  for (const id of workspace.sessionIds ?? []) {
    const limits = ctx.sessions.binding(id)?.session?.projections?.faceOf('imageLimits').getSnapshot()
    if (limits) { knownLimits.set(ctx, limits); break }
  }
  checkImages(files, knownLimits.get(ctx))
}

// Only ask the Host to reuse the blank created by our own failed attempt.
// Its create(sessionId) rechecks membership, preset, archive and blank status.
// Text and file contents are never retained by this retry cache.
export async function launch(ctx, workspace, agentPreset, prompt, signal, guided = false, attachments = [], beforeOpen) {
  if (!entries.some(entry => entry.id === agentPreset) && agentPreset !== 'standard') throw new Error('UNAVAILABLE')
  const navigation = AbortSignal.any([signal, ctx.layout.beginNavigation()])
  const key = JSON.stringify([workspace.workspaceId, workspace.path, agentPreset, guided])
  let reference, rollback, id, initialized
  try {
    navigation.throwIfAborted()
    preflight(ctx, workspace, attachments)
    const options = { workspaceId: workspace.workspaceId, agentPreset }
    const retry = retries.get(ctx)
    if (retry?.key === key) {
      const candidate = ctx.sessions.list.getSnapshot().byId[retry.id]
      if (candidate?.blank && candidate.cwd === workspace.path) options.sessionId = retry.id
      retries.delete(ctx)
    }
    id = await waitFor(navigation, ctx.sessions.create(options))
    navigation.throwIfAborted()
    reference = ctx.sessions.retain(id, { source: 'workspaceOperation', signal: navigation })
    const binding = attachments.length ? await waitFor(navigation, reference.ready) : null
    navigation.throwIfAborted()
    const checkTarget = () => {
      const row = ctx.sessions.list.getSnapshot().byId[id]
      if ((attachments.length && (!binding || binding !== ctx.sessions.binding(id) || row?.cwd !== workspace.path)) ||
          (row?.cwd && row.cwd !== workspace.path)) throw new Error('WORKSPACE_CHANGED')
    }
    checkTarget()
    if (attachments.some(file => /^image\//i.test(file.type))) {
      const limits = binding.session.projections.faceOf('imageLimits').getSnapshot()
      if (limits) knownLimits.set(ctx, limits)
      checkImages(attachments, limits)
    }
    if (guided) await guidance(ctx, id, agentPreset, true, workspace.path, navigation)
    navigation.throwIfAborted()
    if (beforeOpen) await waitFor(navigation, beforeOpen())
    navigation.throwIfAborted()
    checkTarget()
    initialize(ctx, id, prompt)
    initialized = true
    navigation.throwIfAborted()
    if (attachments.length) {
      try { rollback = attachToDraft(ctx, id, binding, attachments) }
      catch (error) { throw new Error('ATTACH_FAILED', { cause: error }) }
      navigation.throwIfAborted()
    }
    ctx.uiWorkspace.openSession(id)
  } catch (error) {
    rollback?.()
    if (id && error?.message !== 'DRAFT_EXISTS' && error?.message !== 'WORKSPACE_CHANGED') {
      // No await between initializing the draft and a failed attachment handoff.
      // Undo only the exact plain text just inserted and never clear user edits.
      if (initialized) {
        const binding = ctx.sessions.binding(id)
        const input = binding && ctx.conversation.input.for?.(binding.ctx)
        const state = input?.state?.getSnapshot()
        if (state?.phase === 'plain' && state.draft === prompt && !state.attachmentIds.length && !state.occurrences?.length)
          input.setDraft('')
      }
      retries.set(ctx, { key, id })
    }
    if (error?.name === 'TimeoutError' || navigation.reason?.name === 'TimeoutError')
      throw new Error('TIMEOUT', { cause: error })
    throw error
  } finally { reference?.release() }
}

// Draft text only lives while the workbench is mounted. A recycled project id
// or a moved directory must not make an earlier project's text available.
export function draftStore() {
  const projects = new Map()
  const key = project => JSON.stringify([project.workspaceId, project.path])
  return {
    forProject(project) {
      const id = key(project)
      return {
        get: task => projects.get(id)?.get(task),
        set(task, text) {
          if (!projects.has(id)) projects.set(id, new Map())
          projects.get(id).set(task, text)
        },
        delete(task) {
          const items = projects.get(id)
          items?.delete(task)
          if (!items?.size) projects.delete(id)
        },
      }
    },
    retain(items) {
      const keep = new Set(items.map(key))
      for (const id of projects.keys()) if (!keep.has(id)) projects.delete(id)
    },
  }
}

// Odd entries are web URLs. A closing Markdown delimiter ends the URL,
// but parentheses inside a web filename may be balanced (even nested).
export function webParts(line) {
  const parts = []
  const pattern = /https?:\/\/[^\s<>\x60，。；！？、【】“”‘’：（）\]\[|｜"',;]+/giu
  let start = 0
  for (let match; (match = pattern.exec(line)); ) {
    // Pasted prose can run directly into a URL. Only split at a prose
    // cue followed by a local root, not at /home or /Users in a URL.
    const adjacent = /(?:请参考|请查看|参见|详见|另见|本地(?:文件|路径)?|附件(?:位于)?|文件位于|保存在|保存至|另存为|见下文)(?=(?:(?:\/|%(?:25)*2f)(?:Users|home|root|private|tmp|Volumes|mnt|var|opt|data|srv)(?:\/|%(?:25)*2f)|file:|[a-z](?::|%(?:25)*3a)(?:[\\/]|%(?:25)*(?:2f|5c))|\\\\|[~～][\\/]))/iu.exec(match[0])
    if (adjacent) pattern.lastIndex = match.index + adjacent.index + adjacent[0].length
    let depth = 0
    for (let i = match.index; i < pattern.lastIndex; i++) {
      // A path in parentheses after a bare URL is separate from that URL.
      if (line[i] === '(' && /^(?:\/|\\|%(?:25)*(?:2f|5c)|file:|[a-z]:)/iu.test(line.slice(i + 1))) {
        pattern.lastIndex = i
        break
      }
      if (line[i] === '(') depth++
      if (line[i] === ')' && depth-- === 0) {
        pattern.lastIndex = i
        break
      }
    }
    parts.push(line.slice(start, match.index), line.slice(match.index, pattern.lastIndex))
    start = pattern.lastIndex
  }
  parts.push(line.slice(start))
  return parts
}

// Recognize local references even when a paste has URL-encoded the path.
// Never use this decoded value to open a file.
export function containsLocation(text) {
  for (let pass = 0; pass < 3; pass++) {
    if (/(?:file:\/\/|\b[a-z]:[\\/]|\\\\|\/(?:Users|home|root|private|tmp|Volumes|mnt|var|opt|data|srv)\/|[~～][\\/])/iu.test(text)) return true
    // Unknown mount names are also private. Require a path boundary so
    // that 3/4, 12/01–12/07 and 2026/12/01 remain ordinary report text.
    if (/(?:^|[\s=:：,，;；(（【["'“<\x60])\/(?![\/\s])[^/\s]+(?:\/|\.[a-z0-9]{1,10}\b)/iu.test(text)) return true
    const decoded = text.replace(/%(?:25|2f|5c|3a|7e)/giu, code => decodeURIComponent(code))
    if (decoded === text) return false
    text = decoded
  }
  return /%(?:25)*(?:2f|5c)/iu.test(text)
}

// Reject invalid dates before recognizing the range. A missing year allows
// February 29, and only December to January implies a new calendar year.
function calendarIssue(start, end) {
  const rollover = start.month === 12 && end?.month === 1 ? 1 : 0
  const firstYear = start.year ?? (end?.year == null ? 2000 : end.year - rollover)
  const lastYear = end?.year ?? firstYear + rollover
  const valid = (year, { month, day }) => {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    return year > 0 && day >= 1 && day <= days[month - 1]
  }
  if (!valid(firstYear, start) || (end && !valid(lastYear, end))) return 'WEEKLY_DATE_INVALID'
  const key = (year, date) => year * 10000 + date.month * 100 + date.day
  return end && key(firstYear, start) > key(lastYear, end) ? 'WEEKLY_DATE_ORDER' : ''
}

function weeklyPeriod(body) {
  const date = String.raw`(?:(?:\d{4}[./-])?\d{1,2}[./-]\d{1,2}|(?:\d{4}年)?\d{1,2}月\d{1,2}日?)`
  const sep = String.raw`[ \t]*(?:至|到|[-~～–—])[ \t]*`
  const range = new RegExp(String.raw`(?:^|[^a-z0-9.])(${date})${sep}(${date}|\d{1,2}日)(?![\d.])`, 'iu')
  const labelled = new RegExp(String.raw`(?:报告周期|统计周期|汇报周期|周报|截止日期|截至|week of|weekly report)[ \t:：|｜·（(]*(${date})[）)]?[ \t]*$`, 'imu')
  const heading = new RegExp(String.raw`^[ \t]*((?:\d{4}年)?\d{1,2}月\d{1,2}日?|\d{4}[./-]\d{1,2}[./-]\d{1,2})[ \t]*(?:工作周报|周报)?[ \t]*$`, 'imu')
  const parse = (text, first) => {
    const parts = text.match(/\d+/gu).map(Number)
    return { year: parts.length === 3 ? parts[0] : undefined, month: parts.at(-2) ?? first.month, day: parts.at(-1) }
  }
  const match = range.exec(body) ?? labelled.exec(body) ?? heading.exec(body)
  if (match) {
    const first = parse(match[1])
    return calendarIssue(first, match[2] && parse(match[2], first))
  }
  const english = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z.]*[ \t]+(\d{1,2})(?:[ \t]*[-~–—][ \t]*(?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z.]*[ \t]+)?(\d{1,2})\b|[ \t]*$)/imu.exec(body)
  if (english) {
    const month = value => 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(value.toLowerCase()) / 3 + 1
    return calendarIssue({ month: month(english[1]), day: +english[2] },
      english[4] && { month: month(english[3] || english[1]), day: +english[4] })
  }
  const week = /(?:第\s*(\d+)\s*周|\bweek\s+(?:of\s+)?(\d+)\b)/iu.exec(body)
  if (week) {
    const number = Number(week[1] ?? week[2])
    return number >= 1 && number <= 53 ? '' : 'WEEKLY_DATE_INVALID'
  }
  return /(?:本|上|这)周[一二三四五六日天](?:至|到|[-~～–—])(?:(?:本|上|这)?周)?[一二三四五六日天]/u.test(body) ? '' : undefined
}

// Only a uniquely delimited, complete weekly body can be copied. Never fall
// back to copying the full reply (which may include delivery and QA notes).
function weeklyReport(snapshot, turn, seq) {
  for (const key of snapshot.locations.getTurn(turn)) {
    const node = snapshot.nodes.get(key)
    if (node?.kind !== 'turn-tail') continue
    const closing = node.data.closing
    if (!closing?.finalNode?.messageId || closing.finalNode.seq !== seq) continue
    const message = closing.blocks.filter(block => block.kind === 'text').map(block => block.text).join('')
    const blocks = [...message.matchAll(/^```(?:text|plaintext)?[ \t]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/gmi)]
    if (blocks.length !== 1) return
    const body = blocks[0][1].trim()
    return checkedWeeklyText(body)
  }
}

export function weeklyBody(snapshot, turn, seq) {
  return weeklyReport(snapshot, turn, seq)?.body ?? ''
}

export function weeklyIssue(snapshot, turn, seq) {
  return weeklyReport(snapshot, turn, seq)?.issue ?? ''
}

// This path copies only the validated body of the file being read. Never
// reconstruct a weekly report from a summary, another session or a partial read.
function checkedWeeklyText(body) {
    if (!/\n\s*\S/u.test(body)
      || webParts(body).some((part, index) => containsLocation(index % 2 ? part.split(/[?#]/u).slice(1).join('?') : part))
      || /(?:字体检查|交付说明|附件路径|font check|attachment path|\S\.(?:docx?|xlsx?|pptx?|pdf)\b|\]\(https?:\/\/)/iu.test(body)) return
    const issue = weeklyPeriod(body)
    if (issue !== undefined) return { body: issue ? '' : body, issue }
}

export function weeklyDocumentText({lines,wordBodyOnly,truncated}={}) {
  if(wordBodyOnly!==true||truncated!==false||!Array.isArray(lines)||!lines.length||!/周报/u.test(lines[0]))return ''
  const body=lines.join('\n').trim()
  if(!/(?:本周|本期|上周|工作进展|工作情况|工作完成|主要工作)/u.test(body))return ''
  return checkedWeeklyText(body)?.body??''
}
