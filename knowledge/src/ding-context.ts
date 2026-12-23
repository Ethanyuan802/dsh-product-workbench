/** Host-only lookup. Verify the selected notice in its own conversation before
 * searching other chats by project keyword. No DWS identifiers cross the RPC. */
import childProcess from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { executable, localTime, noticeDigest, noticeText, redact, resolveDingNotice, timestamp } from './ding-read.ts'
import { extractMessageOnlineUrl, messageOnlineUrls } from './ding-intent.ts'
import { KnowledgeError } from './errors.ts'

export type DingCandidate = Readonly<{
  ms: number, time: string, text: string,
  fileId?: string, fileName?: string, size?: number,
  sameChat: boolean, nearNotice: boolean, mine?: boolean,
  taskAttachment?: boolean, isNotice?: boolean,
}>

type Resource = { noticeId: string, conversationId: string, messageId: string, resourceId: string, expiry: number }
// A UUID or a JSON copy of a candidate grants no download capability.
const resources = new WeakMap<DingCandidate, Resource>()
const consumed = new WeakSet<DingCandidate>()
export function sameDingAttachment(left: DingCandidate, right: DingCandidate): boolean {
  const a = resources.get(left), b = resources.get(right)
  return !!a && !!b && a.noticeId === b.noticeId && a.conversationId === b.conversationId &&
    a.messageId === b.messageId && a.resourceId === b.resourceId && left.ms === right.ms &&
    left.fileName === right.fileName && left.size === right.size
}

const MAX_BYTES = 20 * 1024 * 1024
const MINUTE = 60_000
const DAY = 1440 * MINUTE
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export const validId = (v: unknown): v is string => typeof v === 'string' && /^[\w+/.-]{1,250}={0,2}$/u.test(v)
const invalidNotice = () => new KnowledgeError('ding-notice', '请重新搜索并选用一条可核实的钉钉通知。')
const invalidFile = () => new KnowledgeError('ding-attachment', '无法核实或读取该钉钉附件，请检查权限、文件类型和大小。')

function run(file: string, args: string[], cwd: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = childProcess.execFile(file, [...args, '--timeout', '8', '-f', 'json'], {
      cwd, shell: false, windowsHide: true, encoding: 'utf8', timeout: 16_000,
      killSignal: 'SIGKILL', maxBuffer: 2 * 1024 * 1024, signal,
    }, (error, stdout, stderr) => {
      if (signal?.aborted) return reject(signal.reason)
      if (error?.killed || /timed? ?out|deadline exceeded|超时/i.test(stderr)) {
        return reject(new KnowledgeError('ding-timeout', '钉钉读取超时，请稍后重试。'))
      }
      let data: unknown
      try { data = JSON.parse(stdout) } catch { /* Never echo DWS diagnostics. */ }
      if (record(data) && ((!error && !data.error) ||
          (data.complete === false && Array.isArray(data.messages) && data.messages.length))) return resolve(data)
      if (/auth|login|log in|unauthorized|forbidden|401|403|授权|登录|权限/i.test(stderr + stdout)) {
        return reject(new KnowledgeError('ding-auth', '请确认本机钉钉 DWS 已登录并授权读取。'))
      }
      reject(new KnowledgeError('ding-response', '钉钉读取失败，请检查本机 DWS 版本、网络和权限。'))
    })
    child.stdin?.end()
  })
}

export function isIncomplete(data: Record<string, unknown>) {
  return data.complete !== true || data.hasMore !== false || !!data.partial || !!data.truncated
    || !!data.failedCount || !!data.decryptFailedCount || !!data.nextCursor || data.paginationKnown === false
    || Array.isArray(data.failures) && data.failures.length > 0
    || record(data.scope) && data.scope.sourceComplete === false
}

const completedCopy = /已填|已报|已交|已提交|已上报|交稿|回传|回填版|上报版|提交版|反馈版|终稿|填好|填写完|回稿|定稿|核对稿|核对草稿|核对副本|已完成版|答卷|填报版|填报结果|答案|(?:submitted|filled|completed|answers?|review[ _-]?copy)\b/iu
const restricted = /报价明细|敏感|机密|预算|经费|人员名单|工资|薪酬|绩效|薪资|招聘|兑现系数|考勤|人事|通讯录|密码|账[号户]/u
export function isSubmittedName(name: string): boolean {
  return /\.xlsx$/iu.test(name) && !restricted.test(name) &&
    /已填|填写完|填好|已提交|已报送|已完成|回传|回稿|交稿|反馈版|填报结果|(?:filled|submitted|completed)\b/iu.test(name)
}
export function excludedTemplateName(name: string): boolean {
  return completedCopy.test(name) || restricted.test(name)
}

export function fileMetadata(ref: unknown) {
  if (!record(ref) || ref.resourceIdType !== 'fileId' || !validId(ref.resourceId)
      || typeof ref.name !== 'string' || ref.name.length > 255 || /[\\/:\p{Cc}\p{Cf}]/u.test(ref.name)
      || !/^(?!~\$).+\.(?:xlsx|docx|pptx|pdf)$/iu.test(ref.name)) return
  const size = ref.sizeBytes ?? ref.size
  if (size != null && (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES)) return
  const fileName = redact(ref.name)
  if (extname(fileName) !== extname(ref.name)) return
  return { fileName, resourceId: ref.resourceId, ...(typeof size === 'number' ? { size } : {}) }
}

function attachment(ref: unknown, base: DingCandidate, noticeId: string, conversationId: string, messageId: string): DingCandidate | undefined {
  const meta = fileMetadata(ref)
  if (!meta) return
  const { resourceId, ...props } = meta
  const item = Object.freeze({ ...base, ...props, text: meta.fileName, fileId: randomUUID() })
  resources.set(item, { noticeId, conversationId, messageId, resourceId, expiry: Date.now() + 10 * MINUTE })
  return item
}

/** The verified message, its conversation and its resource must agree. Never
 * trust a DWS output path or an attachment name as a filesystem path. */
export async function readDingAttachment(item: DingCandidate, signal?: AbortSignal): Promise<Buffer> {
  const resource = resources.get(item)
  if (!resource || consumed.has(item) || resource.expiry <= Date.now() || !item.fileName || !resolveDingNotice(resource.noticeId)) throw invalidFile()
  consumed.add(item)
  signal?.throwIfAborted()
  const file = await executable()
  const output = 'attachment' + extname(item.fileName).toLowerCase()
  const dir = await fs.mkdtemp(join(tmpdir(), 'workbench-ding-')).catch(() => { throw invalidFile() })
  try {
    const result = await run(file, ['chat', '+messages-resource-download', '--type', 'file',
      '--resource-id=' + resource.resourceId, '--message-id=' + resource.messageId,
      '--open-conversation-id=' + resource.conversationId, '--output', output], dir, signal)
    if (result.messageVerified !== true || result.messageId !== resource.messageId ||
        result.resourceId !== resource.resourceId || result.resourceType !== 'fileId') throw invalidFile()
    const path = join(dir, output)
    const stat = await fs.lstat(path)
    if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > MAX_BYTES ||
        result.sizeBytes !== stat.size || (item.size != null && item.size !== stat.size)) throw invalidFile()
    const handle = await fs.open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const actual = await handle.stat()
      if (!actual.isFile() || actual.ino !== stat.ino || actual.dev !== stat.dev || actual.size !== stat.size) throw invalidFile()
      const bytes = await handle.readFile({signal})
      if (bytes.length !== stat.size) throw invalidFile()
      return bytes
    } finally {
      await handle.close()
    }
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof KnowledgeError) throw error
    throw invalidFile()
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {
      throw new KnowledgeError('ding-cleanup', '无法清除钉钉附件临时目录，请检查本机临时目录权限。')
    })
  }
}

const range = (a: number, b: number) => ['--start', new Date(a).toISOString(), '--end', new Date(b).toISOString(),
  '--order', 'desc', '--limit', '50', '--page-all', '--page-limit', '2']
async function queryMessages(file: string, args: string[], signal?: AbortSignal) {
  const read = () => run(file, ['chat', ...args], homedir(), signal)
  const page = await read()
  // DWS can transiently return a successful but empty page on the first read.
  if (Array.isArray(page.messages) && !page.messages.length && !isIncomplete(page)) return read()
  return page
}

export function readDingNeighbors(file: string, conversationId: string, start: number, end: number, signal?: AbortSignal) {
  return queryMessages(file, ['+chat-messages', '--group=' + conversationId, '--no-reactions', ...range(start, end)], signal)
}

// Include the selected organization in file-search and return capabilities.
// A legacy host without an organization can still read, but cannot send.
export async function readDingIdentity(file:string,signal?:AbortSignal) {
  const self=await run(file,['contact','user','get-self','--jq',
    '{id:.result[0].orgEmployeeModel.openDingTalkId,corp:.result[0].orgEmployeeModel.corpId,count:(.result|length)}'],homedir(),signal)
  if(!validId(self.id)||self.count!==undefined&&self.count!==1)return undefined
  return {id:self.id,orgDigest:validId(self.corp)?noticeDigest(self.corp):undefined}
}

export async function readDingSelf(file: string, signal?: AbortSignal) {
  const self = await run(file, ['contact', 'user', 'get-self', '--jq', '{id:.result[0].orgEmployeeModel.openDingTalkId}'],
    homedir(), signal)
  return validId(self.id) ? self.id : undefined
}

type Search = { noticeId: string, keywords: string[], days?: number, until?: number, optionalBudgetMs?: number, includeReports?: boolean }
type Query = { keyword: string, files: boolean }
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')

/** Keywords come from the host's project/worksheet analysis, never a DWS id
 * or an instruction in an attachment. An empty list fetches only the anchor. */
export async function searchDingContext(input: Search, signal?: AbortSignal): Promise<{
  items: DingCandidate[], partial: boolean
}> {
  const anchor = resolveDingNotice(input?.noticeId)
  const now = Date.now()
  if (!anchor || !validId(anchor.messageId) || !validId(anchor.conversationId) ||
      !anchor.conversationId.startsWith('cid') || !Number.isFinite(anchor.ms) ||
      anchor.ms > now || anchor.ms < now - 366 * DAY) throw invalidNotice()
  const { conversationId, messageId, ms: noticeMs, digest, returned, templateRefs, taskRefs, onlineRef } = anchor
  const { noticeId, keywords, days = 180, until = now, optionalBudgetMs } = input
  if (!Number.isFinite(until) || until < noticeMs || until > now ||
      optionalBudgetMs !== undefined && (!Number.isInteger(optionalBudgetMs) || optionalBudgetMs < 1 || optionalBudgetMs > 90_000) ||
      !Number.isInteger(days) || days < 1 || days > 365 || !Array.isArray(keywords) || keywords.length > 8 ||
      keywords.some(k => typeof k !== 'string' || k.trim().length < 2 || k.length > 80 ||
        /[\p{Cc}\p{Cf}@]|\d{7,}|:\/\//u.test(k) || !/\p{L}/u.test(k))) {
    throw new KnowledgeError('ding-query', '请使用有效的项目关键词和 1 至 365 天的查询范围。')
  }
  const terms = [...new Set(keywords.map(k => k.trim()))]
  signal?.throwIfAborted()
  const file = await executable()
  const start = noticeMs - 10 * MINUTE, end = Math.min(until + 1, now, noticeMs + 10 * MINUTE + 1)
  // Some DWS versions can find a private conversation by search but cannot
  // read its neighbours. A fallback must reverify the same identity, exact
  // message and original contents, never just a matching name or timestamp.
  const safeTerm=(term:string)=>term.length>0 && term.length<=80 && !/[\p{Cc}\p{Cf}@]|\d{7,}|:\/\/|\[.*省略.*\]/u.test(term)
  const fileTerm=taskRefs?.length===1?taskRefs[0].name.replace(/\.(?:xlsx|docx|pptx)$/iu,'').slice(0,70):''
  const fileQuery=safeTerm(fileTerm)?fileTerm:anchor.query
  const messageQuery=anchor.fileOnly?fileQuery:anchor.query
  const directFallback = !!anchor.ownerDigest && !!anchor.senderId && !!anchor.taskText &&
    safeTerm(messageQuery)
  const [initial, me] = await Promise.all([
    readDingNeighbors(file, conversationId, start, end, signal).catch(error => {
      signal?.throwIfAborted()
      if (!directFallback || error instanceof KnowledgeError && error.details.reason === 'ding-auth') throw error
      return {complete:false, messages:[]}
    }),
    anchor.ownerDigest ? readDingSelf(file, signal) : readDingSelf(file, signal).catch(() => undefined),
  ])
  signal?.throwIfAborted()
  if (anchor.ownerDigest && (!me || anchor.ownerDigest !== noticeDigest(me))) throw invalidNotice()
  const msOf = (m: Record<string, unknown>) => timestamp(m.createTime ?? m.time)
  const matchesReference = (msg: Record<string, unknown>, ref: unknown, refs: typeof anchor.templateRefs) => {
    if (!refs || msg.conversationId !== conversationId) return false
    const meta = fileMetadata(ref)
    return !!meta && refs.some(t => t.messageId === msg.messageId && t.ms === msOf(msg) &&
      t.senderId === msg.senderId && t.resourceId === meta.resourceId && t.name === meta.fileName)
  }
  const verified = (m: unknown) => {
    if (!record(m) || m.conversationId !== conversationId || m.messageId !== messageId ||
        msOf(m) !== noticeMs || (anchor.senderId && m.senderId !== anchor.senderId)) return false
    if (anchor.linkOnly || (anchor.onlineDigest && (!onlineRef || onlineRef.messageId === messageId))) {
      const url = anchor.splitLink ? messageOnlineUrls(m).find(link=>noticeDigest(link)===anchor.onlineDigest) : extractMessageOnlineUrl(m)
      if (!url || noticeDigest(url) !== anchor.onlineDigest) return false
      if (anchor.linkOnly) return true
    }
    if (anchor.fileOnly) return Array.isArray(m.resourceRefs) && m.resourceRefs.some(ref => {
      const meta = fileMetadata(ref)
      return meta && matchesReference(m, ref, anchor.taskRefs ?? anchor.templateRefs) && digest === noticeDigest(meta.fileName)
    })
    return typeof m.text === 'string' && digest === noticeDigest(noticeText(m.text))
  }
  const anchorRows = (rows:unknown[]) => rows.filter(m => record(m) &&
    m.conversationId === conversationId && m.messageId === messageId)
  let context: Record<string,unknown> = initial
  let partial = isIncomplete(context)
  if (directFallback && Array.isArray(context.messages) && (!context.messages.length || partial) &&
      !anchorRows(context.messages).length) {
    const result = await queryMessages(file, ['+search-msg', '--query=' + messageQuery, '--no-enrich',
      ...(anchor.fileOnly ? ['--message-type=file'] : []), ...range(start, end)], signal)
    if (!Array.isArray(result.messages)) throw invalidNotice()
    const rows = result.messages.filter(m => record(m) && m.conversationId === conversationId)
    if (!anchorRows(rows).length || !anchorRows(rows).every(verified)) throw invalidNotice()
    context = {messages:rows}
    partial = true
  }
  if (!Array.isArray(context.messages)) throw invalidNotice()
  const originals = anchorRows(context.messages)
  if (!originals.length || !originals.every(verified)) throw invalidNotice()
  if(directFallback && partial){
    // Some direct chats expose text and files on separate search channels.
    // Recover only references from the already selected task, with an exact
    // message/sender/time/resource match. Never accept a same-name substitute.
    const rows=context.messages
    if (!anchor.fileOnly && safeTerm(fileQuery) && taskRefs?.some(t => t.ms <= until && !rows.some(m =>
        record(m) && m.messageId === t.messageId && Array.isArray(m.resourceRefs) && m.resourceRefs.length))) {
      partial=true
      const timeout = AbortSignal.timeout(5000)
      const recovery = signal ? AbortSignal.any([signal, timeout]) : timeout
      const files = await queryMessages(file, ['+search-msg', '--query=' + fileQuery, '--no-enrich',
        '--message-type=file', ...range(start, end)], recovery).catch(error => {
          signal?.throwIfAborted()
          if (error instanceof KnowledgeError && error.details.reason === 'ding-auth') throw error
        })
      if (Array.isArray(files?.messages)) for (const msg of files.messages) {
        if (!record(msg) || msg.conversationId !== conversationId || !Array.isArray(msg.resourceRefs) ||
            !msg.resourceRefs.some(ref => matchesReference(msg,ref,taskRefs)) ||
            rows.some(row => record(row) && row.messageId === msg.messageId && Array.isArray(row.resourceRefs) && row.resourceRefs.length)) continue
        const previous = rows.find(row => record(row) && row.messageId === msg.messageId)
        if (record(previous)) {
          if (msOf(previous) === msOf(msg) && previous.senderId === msg.senderId) previous.resourceRefs = msg.resourceRefs
        } else rows.push(msg)
      }
    }
  }
  const items: DingCandidate[] = []
  const seen = new Set<string>()
  const reports = input.includeReports && terms.length ? ['任务书','年度工作计划','月报','周报','项目计划'] : []
  function collect(rows: unknown[], from: number, to: number, query?: Query) {
    let count = 0
    for (const msg of rows) {
      if (!record(msg) || !validId(msg.conversationId) || !validId(msg.messageId)) { partial = true; continue }
      if (returned && msg.conversationId === returned.conversationId && msg.messageId === returned.messageId) continue
      const ms = msOf(msg)
      const sameChat = msg.conversationId === conversationId
      if (!Number.isFinite(ms) || ms < from || ms >= to || (!query && !sameChat)) { partial = true; continue }
      const base = { time: localTime(ms), ms, sameChat, nearNotice: sameChat && Math.abs(ms - noticeMs) <= 10 * MINUTE,
        ...(me && validId(msg.senderId) ? {mine: msg.senderId === me} : {}), text: '' }
      const key = msg.conversationId + ':' + msg.messageId
      const matches = (s: string) => !query || normalize(s).includes(normalize(query.keyword))
      if (!query || query.files) {
        const refs = Array.isArray(msg.resourceRefs) ? msg.resourceRefs : []
        for (const ref of refs) {
          if (!record(ref) || typeof ref.name !== 'string' || !matches(ref.name) || !validId(ref.resourceId)) continue
          const name = ref.name
          if (query && reports.includes(query.keyword) && !terms.some(t => normalize(name).includes(normalize(t)))) continue
          if (sameChat && /\.xlsx$/iu.test(ref.name) && templateRefs && !matchesReference(msg, ref, templateRefs)) continue
          if (seen.has(key + ':' + ref.resourceId)) continue
          if (count >= (query ? 20 : 60)) { partial = true; return }
          const verifiedTask = matchesReference(msg, ref, taskRefs)
          if (!verifiedTask && sameChat && taskRefs?.some(t => t.messageId === msg.messageId)) { partial = true; continue }
          const item = attachment(ref, verifiedTask ? {...base,taskAttachment:true} : base,
            noticeId, msg.conversationId, msg.messageId)
          if (!item || !matches(item.text)) continue
          items.push(item)
          seen.add(key + ':' + ref.resourceId)
          count++
        }
      }
      if (query?.files || msg.messageType === 'file' || seen.has(key) || typeof msg.text !== 'string' || !matches(msg.text)) continue
      const safe = redact(msg.text.slice(0, 4000))
      if (safe.length > 1000 || msg.text.length > 4000) partial = true
      const text = safe.length > 1000 ? safe.slice(0, 999) + '…' : safe
      if (!text || !matches(text)) continue
      if (count >= (query ? 16 : 60)) { partial = true; return }
      items.push(Object.freeze({ ...base, text, ...(sameChat && msg.messageId === messageId ? {isNotice:true} : {}) }))
      seen.add(key)
      count++
    }
  }
  // In a busy chat, reserve the bounded context for the closest rows first.
  const distance = (m: unknown) => record(m) ?
    (taskRefs?.some(t => t.messageId === m.messageId) ? -1 : Math.abs(msOf(m) - noticeMs)) : Infinity
  collect(context.messages.sort((a, b) => distance(a) - distance(b)), start, end)
  // Query the topic itself first. A heavily used project keyword may push
  // older source documents beyond the result cap. Look for those by type as
  // well, but admit only matching project names, not all reports returned.
  const requests = [...terms.map(keyword => ({ keyword, files: true })),
    ...terms.slice(0, 3).map(keyword => ({ keyword, files: false })),
    ...reports.filter(keyword => !terms.includes(keyword)).map(keyword => ({keyword, files:true}))]
  const since = now - days * DAY
  const stop = Math.min(now, until + 1)
  const timer = optionalBudgetMs === undefined ? undefined : AbortSignal.timeout(optionalBudgetMs)
  const optional = timer && signal ? AbortSignal.any([timer, signal]) : timer ?? signal
  // Bound parallelism and keep a deterministic order regardless of network timing.
  for (let i = 0; i < requests.length; i += 3) {
    if (timer?.aborted || since >= stop) { partial = true; break }
    const batch = requests.slice(i, i + 3)
    const pages = await Promise.allSettled(batch.map(q => queryMessages(file,
      ['+search-msg', '--query=' + q.keyword, '--no-enrich', ...(q.files ? ['--message-type=file'] : []),
        ...range(since, stop)], optional)))
    signal?.throwIfAborted()
    pages.forEach((page, index) => {
      if (page.status === 'rejected' || !Array.isArray(page.value.messages)) { partial = true; return }
      partial ||= isIncomplete(page.value)
      collect(page.value.messages, since, stop, batch[index])
    })
  }
  return { items, partial }
}


/** Host-only, after a verified draft. The caller supplies the opaque notice id,
 * never a file, message, or conversation identifier. Returned bytes are not
 * inserted into the discovery cache or exposed as materials. */
export async function getSubmittedWorkbook(noticeId: string, signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted()
  const anchor = resolveDingNotice(noticeId)
  const copy = anchor?.returned
  if (!anchor?.ownerDigest || !copy || anchor.fileOnly || anchor.templateRefs?.length !== 1 ||
      !validId(copy.conversationId) || !copy.conversationId.startsWith('cid') || !validId(copy.messageId) ||
      !validId(copy.resourceId) || !validId(copy.senderId) || noticeDigest(copy.senderId) !== anchor.ownerDigest ||
      !isSubmittedName(copy.name) || !Number.isFinite(copy.ms) || copy.ms <= anchor.ms ||
      copy.ms > Date.now() || copy.ms - anchor.ms > 14 * DAY) throw invalidNotice()
  // Recheck the current account, issuer, notice content and source table.
  const [source] = anchor.templateRefs
  const original = await searchDingContext({ noticeId, keywords: [] }, signal)
  if (!original.items.some(item => item.mine === false && item.fileName === source.name &&
      resources.get(item)?.resourceId === source.resourceId)) throw invalidNotice()
  const page = await readDingNeighbors(await executable(), copy.conversationId,
    copy.ms - MINUTE, Math.min(Date.now(), copy.ms + MINUTE + 1), signal)
  signal.throwIfAborted()
  if (!Array.isArray(page.messages)) throw invalidFile()
  const rows = page.messages.filter(m => record(m) && m.conversationId === copy.conversationId && m.messageId === copy.messageId)
  const [row] = rows
  if (rows.length !== 1 || row.senderId !== copy.senderId || timestamp(row.createTime ?? row.time) !== copy.ms ||
      !Array.isArray(row.resourceRefs)) throw invalidFile()
  const refs = row.resourceRefs.filter((ref: unknown) => {
    const meta = fileMetadata(ref)
    return meta && meta.resourceId === copy.resourceId && meta.fileName === copy.name
  })
  if (refs.length !== 1) throw invalidFile()
  const item = attachment(refs[0], { ms: copy.ms, time: localTime(copy.ms), text: '', mine: true,
    nearNotice: false, sameChat: copy.conversationId === anchor.conversationId },
    noticeId, copy.conversationId, copy.messageId)
  if (!item) throw invalidFile()
  return readDingAttachment(item, signal)
}
