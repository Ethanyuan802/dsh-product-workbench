/** Manual owner-only searches. No model tool, chat database or persistent cache. */
import childProcess from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { KnowledgeError } from './errors.ts'
import type { TaskKind } from './ding-intent.ts'

type Notice = { id: string, title: string, time: string, text: string, source: string }
type Results = { items: Notice[], partial: boolean }
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

async function trustedFile(file: string) {
  try {
    // Never follow a redirect from an install slot to a workspace or download.
    if (await fs.realpath(file) !== file) return false
    const info = await fs.stat(file)
    if (!info.isFile()) return false
    return process.platform === 'win32' || ((info.uid === process.getuid?.() || info.uid === 0)
      && !(info.mode & 0o022) && !!(info.mode & 0o111))
  } catch {
    return false
  }
}

export async function executable(): Promise<string> {
  const name = process.platform === 'win32' ? 'dws.exe' : 'dws'
  const local = join(homedir(), '.local', 'bin', name)
  if (await trustedFile(local)) return local
  // DSH dingtalk release.ts installs into the running profile or the shared cache.
  // Do not select a binary from an unrelated profile.
  const profile = relative(dshHomePath('profiles'), fileURLToPath(import.meta.url)).split(sep)[0]
  const base = dshHomePath('cache', 'dingtalk')
  const roots = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,80}$/.test(profile) ? [join(base, profile), base] : [base]
  for (const root of roots) {
    const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
    const versions = entries.filter(entry => entry.isDirectory()
      && /^dws-\d{1,4}\.\d{1,4}\.\d{1,4}-/.test(entry.name)
      && entry.name.split('-').slice(2).join('-') === `${process.platform}-${process.arch}`)
    versions.sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }))
    for (const version of versions.slice(0, 3)) {
      const candidate = join(root, version.name, name)
      if (await trustedFile(candidate)) return candidate
    }
  }
  throw new KnowledgeError('ding-unavailable', '未找到受信任的钉钉 DWS，请在本机安装并完成个人授权后重试。')
}

export function runSearch(file: string, query: string, start: number, end: number, files = false, signal?: AbortSignal, senders: string[] = []): Promise<unknown> {
  signal?.throwIfAborted()
  // Bound the entire operation as well as each HTTP request. DWS handles its
  // own opaque cursors. A page-limit response can contain useful partial data.
  if ((!query && !senders.length) || senders.length > 8 || senders.some(id => !/^[\w+/.-]{1,250}={0,2}$/u.test(id))) {
    throw new KnowledgeError('ding-query', '发送人未核实，请输入完整姓名或文件名。')
  }
  const args = ['chat', '+search-msg', ...(query ? ['--query=' + query] : []),
    ...(senders.length ? ['--senders=' + senders.join(',')] : []), '--no-enrich', ...(files ? ['--message-type=file'] : []), '--order', 'desc',
    '--start', new Date(start).toISOString(), '--end', new Date(end).toISOString(),
    '--limit', senders.length ? '50' : '20', '--page-all', '--page-limit', '3', '--timeout', '8', '-f', 'json']
  return new Promise((resolve, reject) => {
    const child = childProcess.execFile(file, args, {
      cwd: homedir(), shell: false, signal, windowsHide: true, encoding: 'utf8',
      timeout: 20_000, killSignal: 'SIGKILL', maxBuffer: 2 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (signal?.aborted) return reject(signal.reason)
      // Never pass the command, keyword, raw response or diagnostics to the RPC.
      if (error?.killed || /timed? ?out|deadline exceeded|超时/i.test(stderr)) {
        return reject(new KnowledgeError('ding-timeout', '钉钉搜索超时，请缩小时间范围后重试。'))
      }
      let result: unknown
      try { result = JSON.parse(stdout) } catch { /* map to a safe failure below */ }
      if (error || (record(result) && result.error)) {
        if (record(result) && result.complete === false && Array.isArray(result.messages) && result.messages.length) {
          return resolve(result)
        }
        if (/auth|login|log in|unauthorized|forbidden|401|403|授权|登录|权限/i.test(stderr + stdout)) {
          return reject(new KnowledgeError('ding-auth', '请在本机确认钉钉 DWS 已登录并授权读取聊天消息。'))
        }
        return reject(new KnowledgeError('ding-search', '钉钉搜索失败，请检查 DWS 版本、网络和授权后重试。'))
      }
      resolve(result)
    })
    child.stdin?.end()
  })
}

export function redact(raw: string): string {
  return raw.replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/<[^<>]{1,256}>/gu, ' ')
    .replace(/(?:[a-z][a-z0-9+.-]{1,24}:\/\/|www\.|mailto:|tel:)[^\s，。；）】]+/giu, '[链接已省略]')
    .replace(/[\w.+-]{1,64}@[\w.-]{1,255}\.[a-z]{2,}/giu, '[邮箱已省略]')
    .replace(/(?:[\w-]{1,63}\.){1,10}(?:com|cn|org|net|io|cc|co|gov|edu|app|dev|ai)\b[^\s，。；）】]*/giu, '[链接已省略]')
    .replace(/(?:\b(?:open)?(?:conversation|corp|dingTalk|user|sender|message|msg|media|file|union)?id|token|手机号|工号|钉钉号|密码|验证码)\s*[:：=]\s*[^\s，。；）】]+/giu, '[已省略]')
    .replace(/(?:@[\p{L}\d._-]+|(?:cid|msg)[\w+\/=.-]{8,}|[\w+\/=.-]{24,}|\d{7,}|(?:\d{1,3}\.){3}\d{1,3})/gu, '[已省略]')
    .replace(/\[已省略\][(（][^()（）]{1,40}[)）]/gu, '[已省略]')
    .replace(/\s+/gu, ' ').trim()
}

export function timestamp(value: unknown): number {
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value
  if (typeof value !== 'string') return NaN
  if (/^\d{10}(?:\d{3})?$/.test(value)) return timestamp(Number(value))
  return Date.parse(value.replace(/^(\d{4}-\d\d-\d\d) /, '$1T'))
}

export function localTime(ms: number): string {
  const date = new Date(ms)
  return new Date(ms - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', ' ')
}

export type TemplateRef = { messageId: string, resourceId: string, ms: number, name: string, senderId: string }
export type SubmittedRef = TemplateRef & { conversationId: string }
// Kept in the owner process only. Each source identifies the file message,
// not a nearby assignment, a forwarded title or a previous submission.
export type ReturnSource = {
  conversationId:string,messageId:string,ms:number,senderId:string,resourceId?:string,name?:string,link?:string
}
export function collectOrigins(sources:ReturnSource[]) {
  const byMessage=new Map<string,ReturnSource>()
  for(const s of sources)byMessage.set(JSON.stringify([s.conversationId,s.messageId]),s)
  return [...byMessage.values()].sort((a,b)=>b.ms-a.ms)
}
type NoticeAnchor = {
  orgDigest?:string,returnSources?:ReturnSource[],
  conversationId:string, messageId:string, ms:number, workspace:string, query:string, digest:string, expires:number,
  taskRefs?:TemplateRef[], taskText?:string, kind?: TaskKind, kinds?: TaskKind[], linkOnly?:boolean,
  splitLink?:boolean, docLink?:string, onlineDigest?:string, onlineRef?:{messageId:string,ms:number,senderId:string},
  templateRefs?: TemplateRef[], fileOnly?: boolean, senderId?: string, ownerDigest?: string, returned?: SubmittedRef,
}
const anchors = new Map<string,NoticeAnchor>()
export function resolveDingNotice(id:string) {
  const item=anchors.get(id)
  if (item && item.expires>Date.now()) return item
  anchors.delete(id)
}
export function noticeDigest(value:string) {
  return createHash('sha256').update(value.trim()).digest('hex')
}

export function rememberNotice(anchor: Omit<NoticeAnchor, 'expires'>): string {
  for (const key of anchors.keys()) resolveDingNotice(key)
  if (anchors.size>=240) anchors.delete(anchors.keys().next().value!)
  const id = randomUUID()
  anchors.set(id, { ...anchor, expires: Date.now()+1800000 })
  return id
}

export function noticeText(raw: string) {
  const safe = redact(raw)
  return safe.length > 800 ? safe.slice(0, 799).trimEnd() + '…' : safe
}

export function searchRange(input: { query: string, days: number }) {
  const query = typeof input?.query === 'string' ? input.query.trim() : ''
  if (!query || query.length > 80 || /[\p{Cc}\p{Cf}]/u.test(query) || !/[\p{L}\p{N}]/u.test(query)) {
    throw new KnowledgeError('ding-query', '请输入 1 至 80 字的通知关键词或附件名。')
  }
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > 180) {
    throw new KnowledgeError('ding-days', '请选择 1 至 180 天内的搜索范围。')
  }
  const end = Date.now()
  const start = end - input.days * 86_400_000
  return { query, start, end }
}

export async function searchDingNotices(input: { query: string, days: number }, workspace=''): Promise<Results> {
  const { query, start, end } = searchRange(input)
  const data = await runSearch(await executable(), query, start, end)
  if (!record(data) || !Array.isArray(data.messages)) {
    throw new KnowledgeError('ding-response', '无法识别钉钉返回的消息，请检查本机 DWS 版本。')
  }
  let partial = data.complete !== true || data.hasMore !== false || !!data.partial || !!data.truncated
    || !!data.failedCount || Array.isArray(data.failures) && data.failures.length > 0
    || !!data.nextCursor || data.paginationKnown === false
  const items: Notice[] = []
  const seen = new Set<string>()
  const terms = query.toLowerCase().split(/\s+/u)
  for (const message of data.messages) {
    if (!record(message) || typeof message.text !== 'string') { partial = true; continue }
    const ms = timestamp(message.createTime ?? message.time)
    const raw = message.text
    const normalized = raw.toLowerCase()
    if (!Number.isFinite(ms) || ms < start || ms >= end || !terms.every(term => normalized.includes(term))) {
      partial = true
      continue
    }
    const key = typeof message.messageId === 'string' && message.messageId || `${ms}:${raw}`
    if (seen.has(key)) continue
    seen.add(key)
    const text = noticeText(raw)
    if (!text) { partial = true; continue }
    if (items.length === 30) { partial = true; break }
    const title = text.length > 42 ? text.slice(0, 41).trimEnd() + '…' : text
    const id = typeof message.conversationId==='string' && typeof message.messageId==='string'
      ? rememberNotice({conversationId:message.conversationId,messageId:message.messageId,ms,workspace,
          query:redact(query),digest:noticeDigest(text)})
      : randomUUID()
    items.push({ id, title, time: localTime(ms), text, source: '钉钉' })
  }
  return { items, partial }
}
