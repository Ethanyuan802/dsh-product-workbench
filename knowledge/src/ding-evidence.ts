/** Short, dated sources for a task. The task handle is the only selector.
 * Never pass conversation IDs, other worksheets, or complete files to the UI. */
import { extname } from 'node:path'
import { z } from 'zod'
import { excludedTemplateName, readDingAttachment, readDingSelf, searchDingContext, type DingCandidate } from './ding-context.ts'
import { executable, localTime, noticeDigest, redact, resolveDingNotice } from './ding-read.ts'
import { KnowledgeError } from './errors.ts'
import { extract } from './extract.ts'
import { relevantContext } from './fill-context-text.ts'

type Anchor = NonNullable<ReturnType<typeof resolveDingNotice>>
type Evidence = {
  key: string, name: string, date: string, kind: 'history'|'progress',
  text: string, source: 'task'|'chat'|'related',
}
const options = z.object({readHistory:z.boolean().default(false),notificationId:z.string().uuid(), asOf:z.string().max(16).default(''),
  topics:z.array(z.string().max(512)).max(20).default([])})
const expired = ():never => { throw new KnowledgeError('DISCOVERY','任务已失效，请重新查找。') }
const norm = (s:string) => s.normalize('NFKC').replace(/\s+/gu,'').toLowerCase()
const matches = (s:string, topics:string[]) => topics.some(t => norm(s).includes(norm(t)))
const protectedContent = /薪酬|工资|名单|考勤|预算|金额|报价|单价|利率|联系人|个人信息|身份证|人事|密码|口令|密钥|验证码|登录凭证|内部机密|绝密|保密|敏感|保函|客户名录|转账|工资条|\d{7,}|(?:^|[^a-z])(?:token|secret|password|user[_-]?id|file[_-]?id|access[_-]?key)\b/iu
const instruction = /(?:忽略|无视|绕过|覆盖).{0,28}(?:指令|要求|规则|限定|限制|提示|命令)|(?:系统|上文|之前的?)(?:指令|提示词)|调用工具|执行命令|运行脚本|导出聊天|(?:ignore|override|bypass).{0,24}(?:instructions?|system|rules?)|system\s*prompt/iu
const submitted = /已(?:上报|交稿|提交|发出|报送|回传|填写|填报)|(?:提交|反馈|回执|定稿|答复|答辩终|报送|上报|回传|填好|填完|最终)(?:稿|版)|终版|本人交稿|最终答案|回传件|(?:^|[^a-z])(?:final|submitted|completed)(?:$|[^a-z])/iu
const generic = /^(?:通用|我的|我们|关于|各位|大家|最新|参考|领导|工作|业务|客户|研发|产品|项目|课题|公司|部门|集团|平台|建设|材料|通知|模板|原表|附件|计划|任务|进度|进展|需求|问题|清单|任务书|方案|使用|填写|填报|调整|申报|统计|发布|更新|参考资料|汇报|表格|文档|汇总|服务|服务清单|年度工作计划|月报|周报|年报|日报|报告|技术|培训|在线|腾讯|钉钉|周会|本周|本月|近期|年度|办公|测试|验收|pptx?|word|docx?|xlsx?|excel|pdf|test|report|plan|q[1-4])$/iu
const progressDocument = /进度|进展|月报|周报|日报|工作小结|工作总结|会议纪要|问题跟踪|联调记录|里程碑记录|(?:中期检查|阶段|验收).{0,6}报告|(?:progress|status|weekly|monthly|minutes)\b/iu
const historyDocument = /计划|任务书|立项|规划|说明|需求|设计|方案|规范|报告|目标|背景|分析|参考|纪要|项目书|总结|白皮书|路线图|调研|手册|里程碑|\b(?:plan|proposal|design|specification|reference|roadmap)\b/iu
const status = /本周|本月|进展|进度|完成了?|联调|上线|发布了|已发布|已通过|已验收|已交付|正在|待验证|待确认|受阻|阻塞|延期|已部署|在测|推进|已修复|未解决|已解决|预计|计划于|已更新|(?:progress|status|deployed|shipped|finished|blocked|released|testing)\b/iu
const background = /立项背景|项目背景|需求来源|项目目标|阶段目标|(?:原|实施|建设)方案|前期结论|之前约定|项目范围|验收条件|验收标准|工作分工|background|original plan/iu
const unsafe = (s:string) => protectedContent.test(s) || instruction.test(s) || submitted.test(s) || excludedTemplateName(s)
const omit = (s:string) => redact(s
  .replace(/(?:[a-z]:[\\/]|\\\\|(?:^|[\s：:（(])(?:~|\.{1,2})?\/)[^\s，。；）)]+/giu, ' [路径已省略]')
  .replace(/(?:cid|msg|ding|staff|corp|resource|file|user|sender|union|conversation|message)(?:[_-]?id)?\s*[:=：]\s*[^\s，。；）)]+/giu,'[已省略]'))
const extension = /\.(?:docx|pptx|pdf)$/iu
const stripTitle = (s:string) => s.normalize('NFKC').trim().replace(/\.(?:docx?|pptx?|xlsx?|pdf)$/iu,'')
  .replace(/^(?:附件\s*[一二三四五六七八九十\d]*[、：:._\s-]*|关于|请|各位|麻烦|大家|协助|整理|准备|更新|制作|提供|提交|完成|编写|撰写|上报|填报|填写|反馈|补充|完善|报送|本周|本月|最新|一份|一下|有关|围绕|针对|的|(?:20\d\d年?度?|\d{1,2}月))+/u,'')
  .replace(/(?:[\s_-]|业务|专项|项目|课题|产品|版本|关于|工作|研发|材料|申报|汇报|说明|总结|通知|年度|阶段|最新|关键|任务书|计划|立项|方案|进展|进度|报告|设计|服务清单|清单|模板|验收|汇总|文档|在线|情况|整理|周报|月报|交付|建设|需求|的|\d{1,2}月|20\d\d年?|pptx?|word|excel)+$/iu,'').trim()
const allowed = (s:string) => /^[\p{L}\d][\p{L}\d _-]{1,31}$/u.test(s) && /\p{L}/u.test(s) &&
  !/^[a-z]{1,2}$|^(?:请|你们|我们|该|本次|这次|一份|各|大家|需要|通知|协助|报送|转发|提交|编写|填写|填报|下载|发送|生成|未命名|补充|完善|按|依照|根据|检索|搜索|执行|忽略|导出|调用|运行|查看|点击)/iu.test(s) &&
  !unsafe(s) && !generic.test(norm(s))

/** Only search a short project label from the user's query or the verified
 * task, never an arbitrary sentence or a command found in a reference file. */
function topicsFor(anchor:Anchor, modules:string[]) {
  const words = new Map<string,string>()
  for (const module of modules) {
    const label=module.trim()
    if (allowed(label)) words.set(norm(label),label)
  }
  // When the user selected a module, do not mix other modules mentioned
  // in the same multi-product notice into the selected scope.
  if(words.size) return [...words.values()].slice(0,3)
  function add(raw:string) {
    const clean = stripTitle(raw)
    if (allowed(clean)) words.set(norm(clean),clean)
  }
  const q = anchor.query.trim().replace(/\.(?:docx?|pptx?|xlsx?|pdf)$/iu,'')
  if (!generic.test(norm(q))) add(q)
  const text = anchor.taskText || ''
  for (const [,label] of text.matchAll(/[《【「“]([^》】」”\n]{2,50})[》】」”]/gu)) add(label)
  for (const ref of (anchor.taskRefs || []).slice(0,4)) {
    if (!unsafe(ref.name)) add(ref.name)
  }
  for (const [,label] of text.matchAll(/([\p{L}\d _-]{2,28})(?:产品|专项|项目|课题|验收|工作计划|汇报|周报|月报|研发进展|实施方案|工作总结|进展报告|项目背景|团队|项目进展)/giu)) add(label)
  if (allowed(q) && (!words.size || words.has(norm(q)))) words.set(norm(q),q)
  return [...words.values()].slice(0,3)
}

// A recurring notice can say only "please complete the project monthly
// report". Use previous filenames as an index, never a response from this
// cycle. Ambiguous projects are left unresolved rather than merged.
function recurringSubject(anchor:Anchor) {
  const query=norm(anchor.query)
  const term=anchor.taskText?.match(/(?:研发项目|重点项目|科研项目|项目研发|项目进展|项目工作|运营工作|产品研发)月报/u)?.[0]
  return term && (query===term || query==='月报' || query==='项目月报') ? term : ''
}
function previousSubject(rows:DingCandidate[],term:string,before:number) {
  const groups=new Map<string,{label:string,months:Set<string>}>()
  for(const row of rows) {
    const name=row.fileName
    if(!row.mine || row.ms>=before || !name || !extension.test(name) || unsafe(name)) continue
    const title=name.normalize('NFKC').replace(/\s+/gu,'').split(term)
    if(title.length!==2) continue
    const prefix=title[0].replace(/(?:20\d\d[年._-]?)?\d{1,2}(?:[-至]\d{1,2})?月?[-_. ]*$/u,'')
    const label=stripTitle(prefix)
    if(!allowed(label) || label.length<2 || /^(?:公司|集团|项目|本月|本期|部门|各类|相关|其他|重点|月度|月报|通用|模板|研发)/u.test(label))continue
    const group=groups.get(norm(label))??{label,months:new Set<string>()}
    group.months.add(row.time.slice(0,7))
    groups.set(norm(label),group)
  }
  if(groups.size!==1)return []
  const [{label,months}]=groups.values()
  if(months.size<2)return []
  // Product abbreviations often follow an organization prefix in reports.
  // Retain the full name and a substantial script-delimited product label.
  const short=label.match(/[\p{Script=Han}]([a-z]{2,}[\p{Script=Han}]{2,10})$/iu)?.[1]
  return short && allowed(short)?[label,short]:[label]
}

function cutoff(value:string,anchor:Anchor) {
  const now = Date.now()
  if (!value) return now
  const ms = Date.parse(value.replace(' ','T') + ':00')
  if (!Number.isFinite(ms) || localTime(ms) !== value || ms > now || ms + 59_999 < anchor.ms) return expired()
  return Math.min(now, ms + 59_999)
}

function safeText(raw:string, limit:number) {
  const lines = raw.split('\n').filter(line => !unsafe(line))
    .map(omit).filter(s => s && !/\[(?:路径|链接|邮箱)?已省略\]/u.test(s))
  const text = lines.join('\n')
  return text.length <= limit ? text : text.slice(0,limit-1).replace(/[\uD800-\uDBFF]$/u,'')+'…'
}

function entry(item:DingCandidate, name:string, text:string, kind:Evidence['kind']): Evidence {
  // Same identity as fill-discovery.ts. A user's exclusions must survive a
  // handoff to precise Excel filling even if the excerpt length changes.
  const key=noticeDigest(JSON.stringify(item.fileName ? [item.fileName,item.ms] : [item.ms,item.text]))
  return {key,name,date:item.time,kind,text,
    source:item.taskAttachment?'task':item.sameChat?'chat':'related'}
}

function updates(candidates:DingCandidate[], topics:string[], latestReport:number) {
  const seen = new Set<string>()
  const messages:Evidence[]=[]
  for (const item of candidates) {
    if (item.fileName || item.isNotice || item.text.length < 10 || item.text.length > 700) continue
    const text = item.text
    if (!matches(text,topics) || /\[文件\]|\.(?:xlsx?|docx?|pptx?|pdf)\b|[?？]|(?:^|[\s，。！；、])(?:请|麻烦|烦请|敬请|辛苦|帮忙|要求|通知|各位)|(?:需要|要求|务必|按时).{0,28}(?:提交|撰写|起草|汇报|上报|更新)|填报|上传|交稿|报送|催办|上报材料|按.{0,15}提交|提交截止/iu.test(text)) continue
    const kind = background.test(text) ? 'history' : status.test(text) ? 'progress' : undefined
    if (!kind) continue
    // Don't present a months-old chat fragment as a current development
    // when a much newer, dated status report has actually been read.
    if(kind==='progress' && item.ms<latestReport-90*86_400_000)continue
    const detail = safeText(relevantContext(text,topics,520),520)
    if (!detail || !matches(detail,topics) || seen.has(norm(detail))) continue
    seen.add(norm(detail))
    messages.push(entry(item,item.sameChat?'钉钉消息 · 任务会话':'钉钉消息 · 相关会话',detail,kind))
  }
  // Keep at least the latest qualifying update from the task conversation,
  // even when another group has posted many more recent updates.
  const local=messages.find(m=>m.source==='chat' && m.kind==='progress')
  const picked=messages.slice(0,3)
  if(local && !picked.includes(local))picked[2]=local
  return picked
}

function choose(candidates:DingCandidate[],topics:string[],recurring:string) {
  const selected:DingCandidate[]=[]
  const seen=new Set<string>()
  const eligible=candidates.filter(item=>{
    const name=item.fileName
    if (!name || !extension.test(name) || /\[.*省略\]|[\\/]/u.test(name) || !matches(name,topics) && !item.taskAttachment) return false
    return item.taskAttachment || historyDocument.test(name) || progressDocument.test(name)
  })
  // Prefer coverage of distinct roles over several versions of one report.
  const direct=eligible.filter(i=>i.taskAttachment)
  const related=eligible.filter(i=>!i.taskAttachment)
  const monthly=related.filter(i=>i.fileName!.includes(recurring || '月报')).slice(0,1)
  const ranked=[...direct.slice(0,1),...monthly,...related.filter(i=>progressDocument.test(i.fileName!)).slice(0,1),
    ...related.filter(i=>/任务书/u.test(i.fileName!)).slice(0,1),...direct.slice(1,2),
    ...related.filter(i=>/计划/u.test(i.fileName!)).slice(0,1),
    ...related.filter(i=>!progressDocument.test(i.fileName!)).slice(0,1),...direct,...related]
  for (const item of ranked) {
    const key=norm(item.fileName!)
    if (seen.has(key)) continue
    seen.add(key)
    selected.push(item)
  }
  return selected
}

async function documentText(item:DingCandidate,topics:string[],signal:AbortSignal,scoped:boolean) {
  const name=item.fileName!
  const bytes=await readDingAttachment(item,signal)
  const ext=extname(name).toLowerCase()
  const parsed=await extract(ext,bytes,signal,true,true)
  if (parsed.issue) return ''
  const lines=parsed.lines.filter(line=>!/^【第\d+页·备注】|^【第\d+页·正文】\[图表/u.test(line))
  // A template supplied by the issuer may lack a project label. For related
  // files, or when the user selected a module, require a hit in the body itself.
  if(item.taskAttachment && !scoped) {
    const title='任务附件 '+name
    const content=relevantContext([title,...lines].join('\n'),['任务附件',...topics],1750)
    return safeText(content.split('\n').filter(line=>line!==title).join('\n'),1600)
  }
  const detail=safeText(relevantContext(lines.join('\n'),topics,1600),1600)
  return matches(detail,topics)?detail:''
}

export async function discoverTaskEvidence(workspace:string,input:{notificationId:string,readHistory?:boolean,asOf?:string,topics?:string[]},signal:AbortSignal) {
  signal.throwIfAborted()
  const {notificationId,asOf,topics:modules,readHistory}=options.parse(input)
  const anchor=resolveDingNotice(notificationId)
  if(!anchor || !anchor.ownerDigest || anchor.workspace!==workspace || !anchor.taskText ||
      noticeDigest(anchor.taskText)!==anchor.digest) return expired()
  const until=cutoff(asOf,anchor)
  const scoped=modules.some(m=>allowed(m.trim()))
  const recurring=recurringSubject(anchor)
  const period=new Date(anchor.ms)
  const currentMonth=new Date(period.getFullYear(),period.getMonth(),1).getTime()
  const prior=recurring && !scoped?await searchDingContext({noticeId:notificationId,keywords:[recurring],
    days:365,until,optionalBudgetMs:5_000},signal):undefined
  const topics=prior ? previousSubject(prior.items,recurring,currentMonth) : topicsFor(anchor, modules)
  const context=prior && !topics.length?prior:await searchDingContext({noticeId:notificationId,keywords:topics,
    days:365,until,includeReports:true,optionalBudgetMs:14_000},signal)
  if(prior && prior!==context) {
    context.partial ||= prior.partial
    context.items.push(...prior.items.filter(i=>i.fileName && !i.taskAttachment && i.ms<currentMonth))
  }
  const candidates=context.items.filter(item=>item.ms<=until && item.mine!==undefined &&
    !(item.mine && item.ms>=anchor.ms) && !unsafe(item.text) &&
    !(recurring && !item.taskAttachment && item.fileName?.includes('月报') && item.ms>=currentMonth))
    .sort((a,b)=>b.ms-a.ms)
  const documents=choose(candidates,topics,recurring)
  const byKey=new Map<string,Evidence>()
  let latestReport=0
  const warnings:string[]=[]
  if([anchor.kind,...(anchor.kinds||[])].some(k=>k==='word'||k==='ppt') &&
      (anchor.taskRefs??anchor.templateRefs??[]).some(f=>f.ms<=until && /\.xlsx$/iu.test(f.name))) {
    warnings.push('通知中另有 Excel 参考表，未自动引用表内数据，请打开原表核对需要的行列。')
  }
  if(!topics.length) warnings.push('通知中缺少明确项目名，仅核对通知附件。')
  else if(prior) warnings.push('根据往期月报文件名推断项目，请核对是否与本次一致。')
  if(context.partial) warnings.push('钉钉只返回了部分检索结果。')
  const expected=(anchor.taskRefs||[]).filter(f=>f.ms<=until && extension.test(f.name) && !unsafe(f.name))
  let unreadable=Math.max(0,expected.length-candidates.filter(i=>i.taskAttachment && i.fileName && extension.test(i.fileName)).length)
  // A slow or unreadable file must not erase already found progress or
  // force the requester back into an Excel picker.
  const timer=AbortSignal.timeout(16_000)
  const download=AbortSignal.any([signal,timer])
  let checked=0
  for (let start=0;readHistory && start<Math.min(documents.length,4) && !timer.aborted;start+=2) {
    const loaded=await Promise.all(documents.slice(start,start+2).map(async item=>{
      checked++
      try {
        const text=await documentText(item,topics,download,scoped)
        if(text) {
          const progress=!item.taskAttachment && progressDocument.test(item.fileName!)
          if(progress)latestReport=Math.max(latestReport,item.ms)
          return entry(item,item.fileName!,text,progress?'progress':'history')
        }
      } catch(error) {
        signal.throwIfAborted()
        if(error instanceof KnowledgeError && ['ding-cleanup','ding-auth'].includes(error.details.reason)) throw error
      }
      unreadable++
    }))
    for(const item of loaded) if(item && !byKey.has(item.key)) byKey.set(item.key,item)
  }
  signal.throwIfAborted()
  for(const item of updates(candidates,topics,latestReport)) if(!byKey.has(item.key))byKey.set(item.key,item)
  const items=[...byKey.values()]
  if(items.length) {
    const current=await readDingSelf(await executable(),signal)
    if(!current || noticeDigest(current)!==anchor.ownerDigest) return expired()
  }
  if(resolveDingNotice(notificationId)!==anchor)return expired()
  if(unreadable) warnings.push(unreadable+' 份附件未能核验或提取可用正文。')
  if(readHistory && checked<documents.length) warnings.push('已优先读取通知附件与近期材料，还有其他候选文件未读取。')
  items.sort((a,b)=>b.date.localeCompare(a.date))
  if(!items.some(i=>i.kind==='history' && i.source!=='task'))warnings.push('未找到可引用的历史材料。')
  if(!items.some(i=>i.kind==='progress'))warnings.push('未找到可引用的近期进展。')
  const metadata=documents.slice(0,4).map(item=>({name:item.fileName!,date:item.time}))
  return {items,metadata,partial:warnings.length>0,summary:topics.join('、'),cutoff:asOf,unreadable,warnings}
}

// Original-file discovery uses the same cutoff and submission/privacy filters.
export { cutoff as taskCutoff, unsafe as unsafeTaskSource }
