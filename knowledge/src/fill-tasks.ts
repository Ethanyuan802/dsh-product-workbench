/** Owner-initiated task search. Keep chat identities and attachment references on
 * the host. No workbook is downloaded. Return events carry no reply content. */
import { executable, localTime, noticeDigest, noticeText, redact, rememberNotice, resolveDingNotice, collectOrigins, type ReturnSource,
  runSearch, searchRange, timestamp, type SubmittedRef, type TemplateRef } from './ding-read.ts'
import { excludedTemplateName, isSubmittedName, fileMetadata, isIncomplete, readDingNeighbors, readDingSelf, validId } from './ding-context.ts'
import { classifyDingIntent, hasOnlineHost, messageOnlineUrls, type TaskIntent } from './ding-intent.ts'
import { searchLabel, senderLabel, sharedSubject, incompatibleEditions } from './ding-results.ts'
import type { DingQuery } from './ding-query.ts'
import { KnowledgeError } from './errors.ts'

type Event = { kind: 'notice' | 'template' | 'reminder' | 'return', time: string, title: string }
export type FillTask = TaskIntent & {
  id: string, title: string, time: string, text: string, source: string, taskTitle: string,
  attachmentNames:string[], linkOnly?:true, hasOnlineUrl?:true, onlineProvider?:'ding'|'tencent',
  events: Event[], templateName?: string, requirementMissing?: true, canCompare?: true,
}
export type FileSearch = DingQuery & { identity:string }
export type FileResult = FillTask & { sender:string, sourceCount?:number, draftKey?:string, candidate?:true, onlineType?:'adoc'|'axls'|'able', documentOnly?:true }
type Row = {
  sender?:string, chatName?:string, unsupported?:boolean,
  conversationId: string, messageId: string, senderId: string, ms: number, text: string,
  files: TemplateRef[], fileCard: boolean, links:string[], onlineHint:boolean, cardTitle:string, reply?: string, hit: boolean,
}
type Task = { row: Row, files: TemplateRef[], fileOnly?: boolean, follows: Event[], submission?: Row, linkOnly?:boolean, link?:Row, candidate?:boolean, splitLink?:boolean }
const MINUTE = 60_000
const NEAR = 10 * MINUTE
const FOLLOW_UP = 14 * 1440 * MINUTE
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')
const short = (s: string) => s.length > 42 ? s.slice(0, 41).trimEnd() + '…' : s
const stem = (s: string) => s.replace(/\.(?:xlsx|pptx|docx|pdf)$/iu, '').replace(/^附件\s*[一二三四五六七八九十\d]*[、：:._\s-]*/u, '')
const sent = /已(?:经)?(?:提交|回传|发送|上报|交稿|报送)/u
const completed = /已填|已报|已交|已完成版|回传|反馈版|终稿|填好|填写完|答卷|填报版|填报结果/u
const reminder = /催办|催报|提醒|抓紧|尽快补交|还没[有交填报]|尚未[交填报]|未[交填报]的|别忘|再催|记得.{0,10}(?:交|填|报|弄|处理|反馈)|抽空.{0,6}(?:填|处理|弄)/u
const output = /(?:word|pptx?|powerpoint|excel|docx?|xlsx?|胶片|汇报|报告|方案|简报|周报|月报|日报|年报|进展|材料|内容|说明|申请书|项目书|申报书|任务书|文档|表格|报表|表单|清单|台账|计划|纪要|发言稿|新闻稿|文字稿|文稿|总结|演示|演讲稿|答辩|附件|模板|在线|链接|提纲|[一二三四五六七八九十0-9]+页)/iu
const action = /(?:请|麻烦|需要|要求|务必|各位|大家|帮忙|记得|负责|辛苦|尽快|帮我|今天|明天|周[一二三四五六日]|[0-9]日|下班前|截止|[0-9]点前).{0,78}?(?:交付|协作|录入|给我|交一|交下|编制|补全|修改|撰写|起草|编写|准备|制作|输出|归纳|写|做|整理|汇总|汇报|提供|完善|编排|提交|报送|上报|补充|更新|完成|编辑|反馈|发我|发给|发下|发一下|登记|回填|补一下|补上|补到|报一下)/u
const direct = /(?:整理|撰写|编制|准备|写|做|补充|提交|更新|完善|编辑|改|核对|修改|汇总)(?:一下|下)(?:[哈啊吧啦！。]|$)|^(?:撰写|起草|编写|准备|制作|输出|整理|提交|汇总|补充|完善|写一|做一)|(?:[前内]|按时|统一)(?:发给|报送|提交|发我|上交|交付)|(?:征集|收集).{0,16}(?:汇报|材料|申报|进展|报表|计划|台账|文稿|稿件|信息)|(?:准备|做|写|出|整理|提供)(?:一份|一套|一个|几页|[0-9]+页)|(?:填|补|改|更新|做|整理|写|看)一下.{0,24}(?:文档|表格|在线|链接)/u
const request = /填报|填写|填表|填一下|填上|填好|填完|补填|补齐|补录|报送|收集表|征集表|按.{0,12}表.{0,8}(?:补充|提交|反馈)|请.{0,36}(?:反馈|提交|补充|更新|上报|回传|统计|完善|填)/iu
const attachmentNo = /附件\s*[一二三四五六七八九十\d]+/u
const batches = [/第[一二三四五六七八九十\d]+[批轮期]/gu, /\d{1,2}月(?!\d)/gu, /\d{4}年/gu, /[一二三四1234]季度/gu]
function conflicting(a: string, b: string) {
  return batches.some(batch => {
    const left = norm(a).match(batch), right = norm(b).match(batch)
    return left && right && !left.some(x => right.includes(x))
  })
}
function isNotice(row: Row) {
  const text=row.text
  const instruction = !row.fileCard || !/^\[文件\]/u.test(text) && /请|须|需要|要求|麻烦|辛苦/u.test(text)
  const actionable=request.test(text) || (output.test(text) || row.links.length>0) && (action.test(text) || direct.test(text))
  return instruction && !reminder.test(text) && actionable &&
    !/(?:已经|已)(?:填|提交|反馈|回传|报送|收到|发送|交稿|更新完)|(?:无需|不用|暂不|取消)(?:填|准备|报送|提交|制作|收集|申报)|怎么填|如何填|是否[需还]|[?？]$/u.test(text)
}

function submittedRef(task: Task, me: string, query: string): SubmittedRef | undefined {
  const reply = task.submission
  if (!reply || reply.senderId !== me || task.fileOnly || task.files.length !== 1 ||
      reply.files.length !== 1 || task.follows.filter(e => e.kind === 'return').length !== 1) return
  const [original] = task.files, [copy] = reply.files
  if (original.resourceId === copy.resourceId || copy.ms <= original.ms || !isSubmittedName(copy.name) ||
      incompatibleEditions(original.name,copy.name) || incompatibleEditions(task.row.text,copy.name) ||
      conflicting(original.name, copy.name) || conflicting(task.row.text, copy.name)) return
  const number = norm(original.name).match(attachmentNo)?.[0]
  const submittedNumber = norm(copy.name).match(attachmentNo)?.[0]
  if (number && submittedNumber && number !== submittedNumber) return
  const base = norm(stem(original.name))
  const exact = base.length >= 3 && norm(stem(copy.name)).includes(base)
  const topic = norm(query)
  if (!exact && !(number && number === submittedNumber && topic.length >= 3 &&
      norm(original.name).includes(topic) && norm(copy.name).includes(topic))) return
  return { ...copy, conversationId: reply.conversationId }
}

function taskItem(task: Task, workspace: string, query: string, me: string, single=false): FillTask {
  const { row, files, fileOnly, follows } = task
  const { conversationId, messageId, ms, senderId } = row
  const attachmentNames=files.map(f=>f.name)
  const text = fileOnly ? files[0].name : row.text || row.cardTitle || '在线文档'
  const title = short(text), time = localTime(ms)
  const forms=files.filter(f=>/\.xlsx$/iu.test(f.name))
  const returned = forms.length===1 ? submittedRef({...task,files:forms}, me, query):undefined
  const link=task.link
  const url=link?.links.length===1?link.links[0]:undefined
  const intent=classifyDingIntent((fileOnly||task.linkOnly?'':text)+(url?' '+url:''),attachmentNames,!fileOnly && row.onlineHint)
  if(single) {
    intent.kind=url?'online':/\.xlsx$/iu.test(files[0].name)?'excel':/\.pptx$/iu.test(files[0].name)?'ppt':'word'
    intent.kinds=[intent.kind]
  }
  if (task.linkOnly) {
    intent.kind='online'; intent.kinds=['online']; intent.confidence='low'
    intent.reason='只找到在线文档线索，请说明要处理的内容。'
  } else if (fileOnly) {
    intent.confidence='low'
    intent.reason='只找到原附件，请补充要完成的工作。'
  }
  const id = rememberNotice({ conversationId, messageId, ms, senderId, workspace, query: redact(query),
    digest: noticeDigest(text), templateRefs: forms, fileOnly, ownerDigest: noticeDigest(me), returned,
    taskText:text, taskRefs:files, ...(task.splitLink?{splitLink:true}:{}), kind:intent.kind, kinds:[...intent.kinds], linkOnly:task.linkOnly,
    ...(url&&link?{onlineDigest:noticeDigest(url),onlineRef:{messageId:link.messageId,ms:link.ms,senderId:link.senderId}}:{}) })
  const events: Event[] = fileOnly||task.linkOnly ? [] : [{ kind: 'notice', time, title }]
  for (const file of files) events.push({ kind: 'template', time: localTime(file.ms), title: file.name })
  events.push(...follows)
  events.sort((a, b) => a.time.localeCompare(b.time))
  const taskTitle = short((task.linkOnly && row.cardTitle) || (files.length === 1 && stem(files[0].name)) ||
    /《([^》]{2,60})》/u.exec(text)?.[1] || title)
  return { id, title, time, text, source: '钉钉', taskTitle, events, attachmentNames, ...intent,
    ...(url?{hasOnlineUrl:true as const,onlineProvider:new URL(url).hostname==='docs.qq.com'?'tencent' as const:'ding' as const}:{}),
    ...(task.linkOnly?{linkOnly:true as const}:{}),
    ...(returned ? { canCompare: true as const } : {}),
    ...(forms.length === 1 ? { templateName: forms[0].name } : {}),
    ...(fileOnly || task.linkOnly ? { requirementMissing: true as const } : {}) }
}

// An online link on a separate card belongs to a request only if both
// associations are unique. My own shares may be clues, never issuer requests.
function linkTasks(tasks:Task[], rows:Row[], me:string, matches:(s:string)=>boolean, single=false) {
  const leads:Task[]=[]
  const proposals=new Map<Task,Row[]>()
  for (const row of rows) {
    if (!row.links.length) continue
    const direct=tasks.find(t=>t.row===row)
    if (direct) {
      if(row.links.length===1) direct.link=row
      continue
    }
    if (row.links.length!==1 || reminder.test(row.text) || completed.test(row.text)||sent.test(row.text)) continue
    const options=tasks.filter(t=>!t.row.links.length&&row.senderId===t.row.senderId&&row.senderId!==me&&
      Math.abs(row.ms-t.row.ms)<=NEAR&&!conflicting(t.row.text,row.text)&&
      (row.reply===t.row.messageId || t.row.reply===row.messageId ||
        /(?:链接|在线|钉钉文档|腾讯文档|表单|共享表|文档里|文档中)/u.test(t.row.text) &&
         ((matches(row.text)||matches(row.cardTitle))&&matches(t.row.text)||!single&&Math.abs(row.ms-t.row.ms)<=MINUTE)))
    if(options.length===1) {
      const chosen=options[0]
      const candidates=proposals.get(chosen)??[]
      candidates.push(row)
      proposals.set(chosen,candidates)
    } else if(row.hit) leads.push({row,files:[],linkOnly:true,link:row,follows:[]})
  }
  for (const [task, links] of proposals) {
    if (links.length===1) task.link=links[0]
    else for(const row of links) if(row.hit) leads.push({row,files:[],linkOnly:true,link:row,follows:[]})
  }
  return leads
}

// Require independent topic/attachment evidence in addition to proximity. A tie
// stays unresolved, even if one candidate was a few seconds closer.
function relation(row: Row, file: TemplateRef, reply: string | undefined, sameTopic: (s: string) => boolean, single=false) {
  if (Math.abs(row.ms - file.ms) > NEAR) return 0
  if (single && (row.senderId !== file.senderId || incompatibleEditions(row.text,file.name))) return 0
  if (row.messageId === file.messageId || row.reply === file.messageId || reply === row.messageId) return 4
  if (row.senderId !== file.senderId || (!single&&conflicting(row.text, file.name))) return 0
  const number = norm(file.name).match(attachmentNo)?.[0]
  const mentioned = norm(row.text).match(attachmentNo)?.[0]
  if (number && mentioned && number !== mentioned) return 0
  const name = norm(stem(file.name))
  if (number && number === mentioned || name.length >= 3 && norm(row.text).includes(name)) return 3
  if (sameTopic(row.text) && sameTopic(file.name)) return 2
  if (single) return sharedSubject(file.name,row.text)?2:0
  if (Math.abs(row.ms - file.ms) <= MINUTE &&
      /(?:附件|下表|此表|这[个份张]表|上述表|如下表|随附|(?:参照|按照|按|如下|以下|此|这[份个]|下发|表格)模板)/u.test(row.text) &&
      /模板|空表|待填|附件|清单|填报表/u.test(file.name)) return 1
  return 0
}

function group(rows: Row[], me: string, matches: (s: string) => boolean, specific: boolean, single=false) {
  const sameTopic = (text: string) => specific && matches(text)
  const incoming = rows.filter(r => r.senderId !== me)
  const tasks: Task[] = incoming.filter(isNotice).map(row => ({ row, files: [], follows: [] }))
  const loose: Task[] = linkTasks(tasks,rows,me,single?sameTopic:matches,single)
  for (const row of incoming) {
    for (const file of row.files) {
      if (excludedTemplateName(file.name) || file.name.length >= 245) continue
      if(single&&!/\.(?:docx|pptx|xlsx)$/iu.test(file.name))continue
      const scores: number[] = tasks.map(t => relation(t.row, file, row.reply, sameTopic,single))
      const best = Math.max(0, ...scores)
      const tied=best>0&&scores.indexOf(best)!==scores.lastIndexOf(best)
      const shadow=single&&best>0&&best<4&&incoming.some(other=>other.senderId===file.senderId&&
        other.files.some(f=>f.resourceId!==file.resourceId&&norm(f.name)===norm(file.name)&&
          Math.abs(f.ms-tasks[scores.indexOf(best)].row.ms)<=NEAR))
      if (best && !tied && !shadow) {
        tasks[scores.indexOf(best)].files.push(file)
      } else if(single) {
        const ambiguous=(tied||shadow)&&(row.hit||tasks.some((t,i)=>t.row.hit&&scores[i]===best))
        if(ambiguous||row.hit&&matches(file.name))
          loose.push({row,files:[file],fileOnly:true,follows:[],candidate:ambiguous})
      } else if (row.hit && matches(file.name) && (/\.xlsx$/iu.test(file.name) || /(?:模板|范本|样式|待写|待完善).*\.(?:docx|pptx)$/iu.test(file.name))) {
        loose.push({ row, files: [file], fileOnly: true, follows: [] })
      }
    }
  }
  if(single)for(const row of rows) {
    if(!row.hit||row.links.length<2)continue
    for(const url of row.links)loose.push({row,files:[],linkOnly:true,link:{...row,links:[url]},follows:[],candidate:true,splitLink:true})
  }
  const selected = [...tasks.filter(t => t.row.hit || t.link?.hit || t.files.some(f => matches(f.name))), ...loose]
  for (const row of rows) {
    const mine = row.senderId === me
    const names = row.files.map(f => f.name)
    const content = [row.text, ...names].join(' ')
    if (mine) {
      const upload = names.length || row.fileCard && /\.xlsx/iu.test(row.text)
      if (!upload && (!sent.test(row.text) || /[?？]/u.test(row.text))) continue
    } else if (row.fileCard || !reminder.test(row.text)) continue
    // A reminder by the issuer or my submitted copy needs a unique matching
    // batch. A generic reply, a later similarly named batch or another chat
    // cannot be used as evidence that this task was returned.
    const related = selected.filter(t => {
      if (t.linkOnly || row.ms <= t.row.ms || row.ms - t.row.ms > FOLLOW_UP) return false
      if (row.reply) return t.row.messageId === row.reply || t.files.some(f => f.messageId === row.reply)
      if (!mine && row.senderId !== t.row.senderId) return false
      if (conflicting(t.row.text, content) || single&&incompatibleEditions(t.row.text,content)) return false
      const exact = t.files.some(f => norm(stem(f.name)).length >= 3 && norm(content).includes(norm(stem(f.name))))
      if (mine && !exact && !completed.test(content) && !sent.test(content)) return false
      return exact || (sameTopic(content) && (sameTopic(t.row.text) || t.files.some(f => sameTopic(f.name))))
    })
    if (related.length === 1) {
      if (mine) related[0].submission = row
      related[0].follows.push({ kind: mine ? 'return' : 'reminder',
        time: localTime(row.ms), title: mine ? '本人回传' : short(row.text) })
    }
  }
  return selected
}

// A cross-chat upload is never a drafting source. Its identity may be bound
// only to the separate post-generation comparison, without returning it to UI.
function addCrossChatEvents(tasks: Task[], chats: Map<string, Row[]>, me: string, matches: (s: string) => boolean) {
  if (tasks.length !== 1) return
  const [{ row, files, follows, fileOnly }] = tasks
  const forms=files.filter(f=>/\.xlsx$/iu.test(f.name))
  if (fileOnly || forms.length !== 1 || follows.length) return
  const [original] = forms
  if (original.senderId !== row.senderId || !matches(original.name)) return
  const marker = (name: string) => norm(name).match(attachmentNo)?.[0]
  const number = marker(original.name)
  if (number && marker(row.text) && number !== marker(row.text)) return
  const paired: [Row, Row][] = []
  const inWindow = (r: Row) => r.hit && r.ms > Math.max(row.ms, original.ms) && r.ms - row.ms <= FOLLOW_UP
  for (const [chat, rows] of chats) {
    if (chat === row.conversationId) continue
    const alerts = rows.filter(r => inWindow(r) && r.senderId === row.senderId && !r.fileCard &&
      reminder.test(r.text) && matches(r.text) && (!marker(r.text) || marker(r.text) === number))
    for (const reply of rows) {
      if (!inWindow(reply) || reply.senderId !== me || !reply.fileCard || reply.files.length > 1) continue
      const name = reply.files[0]?.name ?? /^\s*(?:\[文件\]\s*)?([^/\\]{1,245}\.xlsx)\b/iu.exec(reply.text)?.[1]
      if (!name || !/\.xlsx$/iu.test(name) || !matches(name) || !/(?:已填|填写完|填好|已提交|已报送|已完成|filled|completed)/iu.test(name)) continue
      if (number || marker(name)) {
        if (marker(name) !== number) continue
      } else {
        // An unnumbered attachment needs its full, distinctive source stem.
        const base = norm(stem(original.name))
        if (base.length < 6 || !norm(stem(name)).startsWith(base)) continue
      }
      for (const alert of alerts) {
        if (reply.ms <= alert.ms || reply.reply && reply.reply !== alert.messageId) continue
        const labels = [row.text, original.name, alert.text, name]
        if (labels.some((s, i) => labels.slice(i + 1).some(other => conflicting(s, other)||incompatibleEditions(s,other)))) continue
        paired.push([alert, reply])
        if (paired.length > 1) return
      }
    }
  }
  if (paired.length === 1) {
    const [[alert, reply]] = paired
    tasks[0].submission = reply
    follows.push({ kind: 'reminder', time: localTime(alert.ms), title: '发起人提醒' },
      { kind: 'return', time: localTime(reply.ms), title: '本人回传' })
  }
}

export async function searchFillTasks(input: { query: string, days: number }, workspace = '', signal?: AbortSignal, mode?:FileSearch):
  Promise<{ items: FillTask[], partial: boolean, hints?:string[] }> {
  signal?.throwIfAborted()
  const { query, start, end } = searchRange(input)
  const terms = query.split(/\s+/u).map(norm)
  const variants=mode?.terms.map(t=>t.split(/\s+/u).map(norm))
  const bySender=!!mode?.strictSender&&!variants?.length
  const ids=mode?.senders.map(s=>s.id)??[]
  if (mode?.strictSender&&!ids.length) return {items:[],partial:false,hints:mode.hints}
  const matches = (s: string) => {
    const value = norm(s)
    if(bySender)return true
    return variants?variants.some(set=>set.every(t=>value.includes(t))):terms.every(t => value.includes(t))
  }
  const topic = bySender?'':variants?.[0]?.join('')??terms.join('')
  const specific = topic.length >= 3 && !/^(?:填报表|统计表|登记表|汇总表|项目表|附件.|xlsx|excel)$/iu.test(topic)
  const file = await executable()
  async function search(files: boolean, term=query) {
    const read = () => runSearch(file, term, start, end, files, signal, ids)
    const page = await read()
    // Some DWS builds transiently return a complete empty page on a cold read.
    return record(page) && Array.isArray(page.messages) && !page.messages.length && !isIncomplete(page)
      ? read() : page
  }
  const requests=(mode?(bySender?['']:mode.terms):[query]).flatMap(term=>[search(false,term),search(true,term)])
  const [pages,me]=await Promise.all([Promise.allSettled(requests),mode?.identity??readDingSelf(file,signal)])
  signal?.throwIfAborted()
  if(!me) throw new KnowledgeError('ding-auth', '请确认钉钉个人账号及读取权限，未能核实本人身份。')
  if(!pages.length)return {items:[],partial:false}
  if(pages.every(p=>p.status==='rejected'))throw pages[0].reason
  let partial = false, usable = false
  const hints=new Set<string>()
  const rejected=new Set<string>()
  const rows = new Map<string, Row>()
  function collect(page: unknown, from: number, to: number, chat?: string) {
    if (!record(page) || !Array.isArray(page.messages)) { partial = true; return }
    usable = true
    partial ||= isIncomplete(page)
    const limit = chat ? 100 : ids.length ? 150 : 60
    if (page.messages.length > limit) partial = true
    for (const m of page.messages.slice(0, limit)) {
      if (!record(m) || !validId(m.conversationId) || !m.conversationId.startsWith('cid') ||
          !validId(m.messageId) || chat && m.conversationId !== chat) { partial = true; continue }
      const ms = timestamp(m.createTime ?? m.time)
      if (!Number.isFinite(ms) || ms < from || ms >= to) { partial = true; continue }
      const { conversationId, messageId } = m
      const senderId = validId(m.senderId) ? m.senderId : ''
      if (!chat && mode?.strictSender && !ids.includes(senderId)) {partial=true;continue}
      const text = typeof m.text === 'string' ? noticeText(m.text) : ''
      const refs = Array.isArray(m.resourceRefs) ? m.resourceRefs : []
      const links=messageOnlineUrls(m)
      const onlineHint=typeof m.text==='string' && hasOnlineHost(m.text)
      const cardTitle=links.length ? [m.title,m.linkTitle,m.cardTitle,...refs.slice(0,20).flatMap(r=>record(r)?[r.title,r.name]:[])]
        .filter((s):s is string=>typeof s==='string'&&!!s.trim()).map(noticeText)[0] || '' : ''
      const files: TemplateRef[] = []
      if (refs.length > 20) partial = true
      let fileHit = false
      for (const ref of refs.slice(0, 20)) {
        // A search card can omit its resource ID. Use its name to locate
        // the message, never as an attachment capability.
        if (record(ref) && typeof ref.name === 'string' && ref.name.length <= 255 &&
            /\.(?:xlsx|docx|pptx|pdf)$/iu.test(ref.name) && matches(redact(ref.name))) fileHit = true
        const meta = fileMetadata(ref)
        if (meta && !files.some(f => f.resourceId === meta.resourceId)) {
          files.push({ messageId, senderId, ms, name: meta.fileName, resourceId: meta.resourceId })
        }
      }
      const key = conversationId + ':' + messageId
      const previous = rows.get(key)
      const hit = (matches(text) || fileHit || !!cardTitle&&matches(cardTitle))&&
        (!mode?.strictSender||ids.includes(senderId))
      if (mode&&rejected.has(key))continue
      if (!chat && !hit) { partial = true; continue }
      if (previous && (previous.ms !== ms || previous.senderId && previous.senderId !== senderId)) {
        if(mode){rows.delete(key);rejected.add(key)}
        partial = true
        continue
      }
      if(mode&&previous){
        // Two channels may return different projections of a card. A resource
        // must not silently change name, nor a listed original change ID.
        if(previous.files.some(f=>files.some(x=>x.resourceId===f.resourceId&&x.name!==f.name))||
          chat&&previous.files.length&&files.length&&!previous.files.every(f=>files.some(x=>x.resourceId===f.resourceId))){
          partial=true;rows.delete(key);rejected.add(key);continue
        }
        if(!chat)for(const f of previous.files)if(!files.some(x=>x.resourceId===f.resourceId))files.push(f)
      }
      if (!mode && previous && !chat && previous.files.length >= files.length && previous.links.length>=links.length && previous.senderId) continue
      const reply = m.replyToMessageId ?? m.replyMessageId
      const fileCard = m.messageType === 'file' || /^\[文件\]/u.test(text) || !text && fileHit
      if (chat && fileHit && !files.length) partial = true
      const chatName=[m.conversationTitle,m.conversationName,m.groupName].find((v):v is string=>typeof v==='string'&&v.length<=80&&v!==conversationId)
      const unsupported=refs.some(r=>record(r)&&typeof r.name==='string'&&matches(r.name)&&
        /\.[a-z0-9]{2,8}$/iu.test(r.name)&&!(/\.(?:docx|pptx|xlsx)$/iu.test(r.name)&&fileMetadata(r)))
      rows.set(key, { sender:senderLabel(m,senderId)||previous?.sender,chatName:chatName?searchLabel(chatName):previous?.chatName,
        unsupported,conversationId, messageId, senderId, ms, text, files, fileCard, links, onlineHint, cardTitle,
        hit: hit && (!chat || !!previous?.hit), reply: validId(reply) ? reply : undefined })
    }
  }
  for (const search of pages) {
    if (search.status === 'fulfilled') collect(search.value, start, end)
    else {
      partial = true
      if(mode)hints.add(search.reason?.details?.reason==='ding-auth'?'部分会话无读取权限，请检查钉钉授权。':
        search.reason?.details?.reason==='ding-timeout'?'部分会话检索超时，请缩短时间范围重试。':'部分会话加载失败，请检查网络和钉钉授权。')
    }
  }
  if (!usable) throw new KnowledgeError('ding-response', '无法识别钉钉搜索结果，请检查本机 DWS 版本。')
  // DWS can mark a sparse page complete while returning only file cards or
  // casual mentions. Recheck just the primary short text query once, without
  // changing its scope. Never discard valid first-pass hits on a retry failure.
  const body=pages[0]
  const bounded=(parent?:AbortSignal)=>{
    const timeout=AbortSignal.timeout(2400)
    return parent?AbortSignal.any([parent,timeout]):timeout
  }
  if(mode&&!bySender&&topic.length>0&&topic.length<=8&&!/\.[a-z0-9]{2,5}$/iu.test(topic)&&
      body.status==='fulfilled'&&record(body.value)&&Array.isArray(body.value.messages)&&
      body.value.messages.length>0&&body.value.messages.length<=20&&
      ![...rows.values()].some(r=>r.senderId!==me&&isNotice(r)&&request.test(r.text))){
    try{
      const page=await runSearch(file,mode.terms[0],start,end,false,bounded(signal),ids)
      collect(page,start,end)
    }catch(error){
      signal?.throwIfAborted()
      partial=true
      hints.add(error instanceof KnowledgeError&&error.details.reason==='ding-auth'?
        '补查通知时无法读取会话，请核对钉钉授权。':'部分通知未能复核，可加项目词或缩短时间范围后重试。')
    }
  }
  // Re-read the hit's own chat only. A file hit can recover a surrounding
  // instruction even when its body never mentioned the query.
  const windows: Row[] = []
  const priority=(r:Row)=>bySender?Number(r.files.some(f=>/\.xlsx$/iu.test(f.name)&&!excludedTemplateName(f.name)))+
    Number(r.files.some(f=>/模板|待填|待改|空表/u.test(f.name))):Number(isNotice(r))
  const seeds = [...rows.values()].filter(r => r.links.length || r.senderId !== me &&
    (isNotice(r) || r.files.some(f => (!mode||/\.(?:xlsx|pptx|docx)$/iu.test(f.name))&&!excludedTemplateName(f.name)) || r.fileCard && (!r.text || /\.(?:xlsx|pptx|docx|pdf)/iu.test(r.text)) && !excludedTemplateName(r.text)))
    .sort((a, b) => priority(b)-priority(a) || b.ms - a.ms)
  for (const row of seeds) {
    if (windows.some(w => w.conversationId === row.conversationId && Math.abs(row.ms - w.ms) <= NEAR)) continue
    if (mode&&bySender&&!row.links.length&&!row.files.length&&!row.fileCard) continue
    if (windows.length >= 6) {
      partial=true
      if(mode)hints.add('相关消息较多，仅核对前 6 个时间段的上下文。可加项目词或缩短时间范围。')
      break
    }
    windows.push(row)
  }
  // Leave time in the RPC deadline to return useful partial results when
  // neighboring chat reads stall. Never turn user cancellation into success.
  const budget = AbortSignal.timeout(Math.max(1, Math.min(26_000, end + 65_000 - Date.now())))
  const neighbors = signal ? AbortSignal.any([signal, budget]) : budget
  // Limit extra conversation reads even when many notices have no attachment.
  const retryWindows=new Set(mode?windows.filter(r=>isNotice(r)&&!r.links.length&&
    (request.test(r.text)||/附件|模板|原件|下表|表格|文档|胶片|word|ppt|excel/iu.test(r.text))&&
    !r.fileCard&&r.senderId!==me&&validId(r.senderId)).slice(0,2):[])
  for (let n = 0; n < windows.length; n += 3) {
    await Promise.all(windows.slice(n, n + 3).map(async row => {
      const from = Math.max(start, row.ms - NEAR), to = Math.min(end, row.ms + NEAR + 1)
      try {
        const page = await readDingNeighbors(file, row.conversationId, from, to, neighbors)
        if (!Array.isArray(page.messages) || !page.messages.some(m => record(m) &&
            m.conversationId === row.conversationId && m.messageId === row.messageId)) partial = true
        collect(page, from, to, row.conversationId)
        if(retryWindows.has(row)&&Array.isArray(page.messages)&&page.messages.length&&
            ![...rows.values()].some(r=>r.conversationId===row.conversationId&&r.senderId===row.senderId&&
              r.ms>=from&&r.ms<to&&r.files.some(f=>/\.(?:xlsx|pptx|docx)$/iu.test(f.name)&&
                !excludedTemplateName(f.name)&&relation(row,f,r.reply,s=>specific&&matches(s),true)>0))){
          // The retry may supply a missing original, never a replacement
          // notice. Require the exact issuer, message, timestamp and text.
          const again=await readDingNeighbors(file,row.conversationId,from,to,bounded(neighbors))
          const found=Array.isArray(again.messages)?again.messages.filter(m=>record(m)&&
            m.messageId===row.messageId&&m.conversationId===row.conversationId):[]
          const [anchor]=found
          if(found.length===1&&record(anchor)&&anchor.senderId===row.senderId&&
              timestamp(anchor.createTime??anchor.time)===row.ms&&typeof anchor.text==='string'&&
              noticeText(anchor.text)===row.text)collect(again,from,to,row.conversationId)
          else partial=true
        }
      } catch(error) {
        signal?.throwIfAborted();partial=true
        if(mode)hints.add(error instanceof KnowledgeError&&error.details.reason==='ding-auth'
          ?'部分会话无读取权限，无法核实相邻附件，请检查钉钉授权。':'部分会话的关联消息读取失败，可改搜文件名。')
      }
    }))
  }
  signal?.throwIfAborted()
  const chats = new Map<string, Row[]>()
  for (const row of rows.values()) {
    if (!row.senderId) { partial = true; continue }
    const list = chats.get(row.conversationId) ?? []
    list.push(row)
    chats.set(row.conversationId, list)
  }
  const tasks = [...chats.values()].flatMap(rows => group(rows, me, matches, specific,!!mode))
  if(mode){
    if(specific)addCrossChatEvents(tasks.filter(t=>t.files.some(f=>/\.xlsx$/iu.test(f.name))),chats,me,matches)
    const {items,count}=projectFiles(tasks,rows,workspace,mode,me)
    const hits=[...rows.values()].filter(r=>r.hit)
    if(rejected.size)hints.add('同一条消息的原件信息不一致，已略过，请在钉钉核实后重新查找。')
    if(hits.some(r=>r.unsupported))hints.add('部分附件格式、大小或文件标识不符合要求，支持 DOCX、PPTX 和 XLSX。')
    if(hits.some(r=>r.senderId!==me&&r.fileCard&&!r.files.length&&!r.unsupported))hints.add('部分附件缺少可验证的原件标识，请在钉钉核对文件是否可用。')
    if(!items.length&&hits.length){
      if(hits.some(r=>r.senderId===me&&r.files.length||r.files.some(f=>excludedTemplateName(f.name))))hints.add('本人提交件、已填稿和受保护文件不作为待改原件。')
      if(hits.some(r=>!r.fileCard))hints.add('找到相关消息，但未核实对应原件。请改搜文件名或发送人。')
    }
    return {items,partial:partial||items.length<count,hints:[...hints]}
  }
  // No instructions survived. Return exact Office file leads as such rather
  // than implying that receipt of a report constitutes an assignment.
  if (!tasks.length) {
    for(const list of chats.values())for(const row of list){
      if (!row.hit || row.senderId===me || !row.fileCard || sent.test(row.text)) continue
      for(const file of row.files){
        if (!/\.(?:docx|pptx)$/iu.test(file.name) || excludedTemplateName(file.name) ||
          file.name.length>=245 || !matches(file.name)) continue
        tasks.push({row,files:[file],fileOnly:true,follows:[]})
      }
    }
  }
  tasks.sort((a,b)=>b.row.ms-a.row.ms)
  if (specific) addCrossChatEvents(tasks, chats, me, matches)
  const items = tasks.slice(0, 30).map(task => taskItem(task, workspace, query, me))
  return { items, partial: partial || tasks.length > items.length }
}

// Resolve one opaque host handle per original, including separate versions and
// every member of a multi-file message. No shared handle can open a sibling.
function projectFiles(tasks:Task[],rows:Map<string,Row>,workspace:string,mode:FileSearch,me:string) {
  const results=new Map<string,{make:()=>FileResult,score:number,ms:number}>()
  const origins=new Map<string,ReturnSource[]>()
  const approx=mode.senders.length>1||mode.senders.some(s=>s.name!==mode.senderText)
  function add(task:Task,row:Row,url?:string) {
    if(mode.strictSender&&!mode.senders.some(s=>s.id===row.senderId))return
    const file=task.files[0]
    if(!url&&(!file||file.senderId===me||file.senderId!==row.senderId||file.senderId!==task.row.senderId))return
    const title=file?.name||row.cardTitle||/《([^》]{2,120})》/u.exec(row.text)?.[1]||
      searchLabel(row.text).replace(/^【(?:钉钉文档|腾讯文档|链接)】/u,'').trim().slice(0,120)||
      (url?.startsWith('https://docs.qq.com/')?'腾讯文档':'钉钉文档')
    const label=searchLabel(title)||'在线文档'
    const best=mode.terms.find(t=>t.split(/\s+/u).every(s=>norm(label).includes(norm(s))))||
      mode.terms.find(t=>t.split(/\s+/u).every(s=>norm(task.row.text).includes(norm(s))))
    if(file&&task.fileOnly&&!best&&mode.terms.length&&!task.candidate)return
    const term=best||mode.terms[0]||stem(label).slice(0,70)
    const variant=!!best&&best!==mode.terms[0]
    const partialLink=task.linkOnly||task.fileOnly
    const candidate=task.candidate||variant||approx
    const score=(partialLink?0:20)+(task.candidate?-15:0)+(norm(term)===norm(label)?50:0)+
      (file&&/模板|待填|待改|空表/u.test(file.name)?2:0)
    const key=url?'url:'+noticeDigest(url):'file:'+file.resourceId
    // Collect all independently located sources before display deduplication.
    const sources=origins.get(key)??[]
    const {conversationId,messageId,ms,senderId}=row
    if(url)sources.push({conversationId,messageId,ms,senderId,link:url})
    else sources.push({conversationId,...file})
    origins.set(key,sources)
    const prior=results.get(key)
    if(prior&&(prior.score>score||prior.score===score&&prior.ms>=row.ms))return
    const make=():FileResult=>{
      const item=taskItem(task,workspace,term,me,true)
      const anchor=resolveDingNotice(item.id)
      if(anchor)anchor.returnSources=collectOrigins((origins.get(key)??[]).filter(s=>
        url?s.link===url:s.resourceId===file.resourceId&&s.name===file.name))
      const sender=row.sender||mode.senders.find(s=>s.id===row.senderId)?.name||''
      const source=row.chatName?'钉钉 · '+row.chatName:url?'钉钉会话链接':'钉钉会话附件'
      const reason=task.candidate?(url?'同一消息含多份文档，请核对链接。':'有多项可能的关联，请先核对原件。'):
        partialLink?(url?'按会话链接找到':'按'+(mode.terms.length?'文件名':'发送人')+'找到'):
          '同一发送人的通知 · '+localTime(task.row.ms)
      return {...item,sender,source,title:label,taskTitle:label,time:localTime(row.ms),
        reason:(variant?'补搜“'+searchLabel(term)+'” · ':'')+reason,...(candidate?{candidate:true}:{}),
        text:searchLabel(item.text)||label,events:item.events.map(e=>({...e,title:searchLabel(e.title)}))}
    }
    results.set(key,{make,score,ms:row.ms})
  }
  for(const task of tasks){
    for(const file of task.files) {
      const row=rows.get(task.row.conversationId+':'+file.messageId)
      if(!row||row.senderId!==task.row.senderId||!row.files.some(f=>f.resourceId===file.resourceId))continue
      if(!/\.(?:xlsx|docx|pptx)$/iu.test(file.name))continue
      const compare=/\.xlsx$/iu.test(file.name)&&task.files.filter(f=>/\.xlsx$/iu.test(f.name)).length===1
      add({...task,files:[file],link:undefined,submission:compare?task.submission:undefined,
        follows:compare?task.follows:task.follows.filter(e=>e.kind!=='return')},row)
    }
    const link=task.link
    if(link?.links.length===1)add({...task,files:[],submission:undefined,follows:[]},link,link.links[0])
  }
  return {count:results.size,items:[...results.values()].sort((a,b)=>b.score-a.score||b.ms-a.ms).slice(0,50).map(e=>e.make())}
}
