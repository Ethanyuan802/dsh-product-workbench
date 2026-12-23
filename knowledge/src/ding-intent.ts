/** Deterministic routing only. No model, filesystem or link resolution. */
export type TaskKind = 'word' | 'ppt' | 'excel' | 'online' | 'unknown'
export type TaskIntent = {
  kind: TaskKind, kinds: TaskKind[], confidence: 'high' | 'medium' | 'low', reason: string
}
type Known = Exclude<TaskKind,'unknown'>
const names: Record<Known,string> = { word:'Word', ppt:'PPT', excel:'Excel', online:'在线文档' }
const kinds: Known[] = ['word','ppt','excel','online']
const explicit: Record<Known, RegExp> = {
  word: /(?<![a-z])(?:word|docx?)(?![a-z])|文字稿|书面稿|文档版/iu,
  ppt: /(?<![a-z])(?:pptx?|powerpoint|slides?)(?![a-z])|胶片|幻灯片|演示文稿|演示稿|汇报片|汇报页/iu,
  excel: /(?<![a-z])(?:excel|xlsx?|spreadsheet)(?![a-z])|电子表格|工作簿|工作表/iu,
  online: /(?:钉钉|腾讯|在线|共享|协作|飞书|金山|石墨)(?:AI|智能|电子)?(?:文档|表格?|多维表格|收集表|表单)|(?:在线|链接[里中内]|在链接)(?:填|编辑|补充|更新|协作)|宜搭表单/iu,
}
const implicit: Record<Known,RegExp> = {
  word: /书面(?:材料|报告|说明)|(?:周报|月报|日报|季报|年报|简报|纪要)(?!表格?|统计|模板表)|总结报告|调研报告|分析报告|专项报告|会议纪要|发言稿|讲话稿|新闻稿|宣传稿|正文|说明书|白皮书|立项书|申报书|情况说明|(?:起草|撰写|写一份|写个|编写|写成).{0,24}(?:报告|方案|文稿|周报|月报|总结|材料|文档|简报|通知)/u,
  ppt: /路演(?:材料|答辩|稿)|答辩材料|(?:汇报|演示|路演).{0,8}[一二三四五六七八九十\d]+页|[一二三四五六七八九十\d]+页.{0,12}(?:汇报|演示|路演)/u,
  excel: /填表|(?:填报|填(?:写|一下)?|回填|补填|填好).{0,14}(?:表格?|附件|清单|台账)|(?:附件|清单|报表|模板).{0,12}(?:填写|填报|回填|补齐)|登记表|统计表|收集表|征集表|明细表|汇总表|报价表|填报表|[A-Z]{1,3}\d{1,7}\s*[:至~-]\s*[A-Z]{1,3}\d{1,7}|[A-Z]{1,3}\s*(?:[、，,至和-]\s*[A-Z]{1,3})?\s*(?:两|2)?列/iu,
  online: /在线.{0,6}(?:补录|填报|登记|收集)|链接.{0,12}(?:填写|填报|回填)|点开链接/u,
}
const urlPattern = /https?:\/\/[^\s<>"'，。；、！【】《》（）\[\]()]+/giu
const dingHosts = new Set(['alidocs.dingtalk.com','docs.dingtalk.com'])
const id = '[A-Za-z0-9_-]{2,180}'
const dingPath = new RegExp('^/(?:i/)?(?:(?:spaces|folders)/'+id+'/)?(?:nodes|docs?|sheets?|pages?|workbooks?|forms?|wiki|table|notable|slides?)/'+id+'/?$','i')
const tencentPath = new RegExp('^/(?:doc|sheet|slide|form(?:/page)?|smartsheet|mind|pdf|desktop/doc)/'+id+'/?$','i')

// Older DWS rich-text snippets use parameterized legacy routes. Their host
// is useful for routing only, never sufficient to store or resolve a URL.
export function hasOnlineHost(raw:string) {
  return [...raw.slice(0,32000).matchAll(urlPattern)].some(([value])=>
    /^https:\/\/(?:alidocs\.dingtalk\.com|docs\.dingtalk\.com|docs\.qq\.com)\//iu.test(value))
}

function links(raw: string) {
  const matches: string[] = []
  if (raw.length>32000) return matches
  for (const [v] of raw.matchAll(urlPattern)) {
    const value = v.replace(/[.,;!?：:]+$/u,'')
    if (!/^https:\/\/(?:alidocs\.dingtalk\.com|docs\.dingtalk\.com|docs\.qq\.com)\//iu.test(value)) continue
    const path = value.split(/[?#]/u,1)[0]
    if (/[\\%]/u.test(path) || /\/\.{1,2}(?:\/|$)/u.test(path)) continue
    try {
      const u = new URL(path)
      if (dingHosts.has(u.hostname) ? dingPath.test(u.pathname) : u.hostname==='docs.qq.com' && tencentPath.test(u.pathname))
        matches.push(u.origin + u.pathname)
    } catch { /* Ignore malformed URLs. */ }
  }
  return matches
}

export function extractOnlineUrl(raw:string):string|undefined {
  const urls = new Set(links(raw))
  return urls.size === 1 ? [...urls][0] : undefined
}

/** Search hits and the owner's subsequent read use exactly the same canonical
 * location. Never forward a query string, fragment or untrusted redirect. */
export function messageOnlineUrls(m: Record<string,unknown>) {
  const urls = new Set<string>()
  const record = (s:unknown): s is Record<string,unknown> => !!s && typeof s==='object' && !Array.isArray(s)
  function visit(obj: Record<string,unknown>) {
    for (const key of ['text','url','link','linkUrl','docUrl','contentUrl','href','targetUrl']) {
      const field = obj[key]
      if (typeof field==='string') for (const url of links(field)) urls.add(url)
    }
  }
  visit(m)
  for (const key of ['link','card','content','resourceRefs','links']) {
    const item=m[key]
    if (record(item)) visit(item)
    if (Array.isArray(item)) for(const child of item.slice(0,20)) if(record(child)) visit(child)
  }
  return [...urls]
}
export function extractMessageOnlineUrl(m:Record<string,unknown>):string|undefined {
  const urls=messageOnlineUrls(m)
  return urls.length===1?urls[0]:undefined
}

const targetVerb = /(?:改|转|整理|编|制|写|做|输出|汇总|生成|制作|导出|提炼|合并|汇报|形成)(?:为|成)|(?:输出|交付|生成|提交|编写|制作|撰写|整理|起草|(?<!填)写个?|做一份|做个?)(?:一份|一套)?/gu
const source = /参考|根据|结合|参照|基于|借鉴|利用|对照|依照|按照|从|提取自|依据|沿用|详见|阅读|参见|把|将|使用|用上|用这|^用/u
const prose = /(?:起草|撰写|编写|(?<!填)写(?:成|一份|个)?|拟写|草拟|整理)[^，。；\s]{0,24}(?:周报|月报|日报|季报|年报|简报|报告|情况说明|书面说明|纪要|发言稿|讲话稿|新闻稿|宣传稿|文稿)(?!表|统计)/u
const negative = /(?:无需|不必|不用|不需要|不要|(?<!分)别(?:交|写|做|用|填)|不再|不交|不做|不写|不提供|取消|暂缓|除外|免交)/u
function targets(text:string):string {
  // A source such as “参考上周的 PPT 写成 Word” is not a second deliverable.
  return text.split(/[。；;，,\n]/u).map(clause=>{
    const actions=[...clause.matchAll(targetVerb)]
    const last=actions.at(-1)
    const before=last?clause.slice(0,last.index):clause
    if (negative.test(before) || /(?:仅供参考|仅作参考|供参考|无需提交|不用提交|无需制作|不用做|不需要)$/u.test(clause)) return ''
    if (last && ((source.test(before) && !/(?:并|分别|同时|另|以及|和|及|与)$/u.test(before))||/[成为]$/u.test(last[0])) &&
        (kinds.some(k=>explicit[k].test(clause.slice(last.index!+last[0].length))) || prose.test(clause.slice(last.index))))
      return clause.slice(last.index)
    const subject=clause.replace(/^(?:(?:请|麻烦|辛苦)(?:大家|各位|您|你)?|帮我|帮忙)+/u,'')
    if (!last && /^(?:参考|根据|结合|参照|基于|借鉴|利用|对照|依照|按照|从|提取自|依据|沿用|详见|阅读|参见)/u.test(subject) && !/请|须|需要|要求|填[报写]|回填|更新|完善|修改|补充|编辑|准备|完成|提供|上报|报送|整理/u.test(subject)) return ''
    return clause.replace(/(?:不要|不需要|不必|无需|不用|取消|免交|不做).*/u,'')
  }).join(' ')
}
export function classifyDingIntent(text:string,attachmentNames:string[]=[],onlineHint=false):TaskIntent {
  const raw=text.slice(0,8000)
  const hasLink=links(raw).length>0
  const value=targets(raw.replace(urlPattern,' ').normalize('NFKC').replace(/[ \t]/gu,''))
  const requested=kinds.filter(k=>explicit[k].test(value))
  const implied=kinds.filter(k=>implicit[k].test(value))
  const online=requested.includes('online') || implied.includes('online')
  const files=attachmentNames.slice(0,40).map(n=>/\.xlsx$/iu.test(n)?'excel':/\.docx$/iu.test(n)?'word':/\.pptx$/iu.test(n)?'ppt':null)
  const typed=kinds.filter(k=>files.some(f=>f===k))
  // Specific output instructions outrank attachment formats and unsupported links.
  let results: Known[]=[...requested]
  let basis='通知明确提到了'
  let confidence:TaskIntent['confidence']='high'
  if (online && !results.includes('online')) results.push('online')
  // If explicit and inferred types occur on different deliverable clauses,
  // keep both. A single object e.g. “研发月报PPT” still has only one target.
  if (requested.length) {
    for (const clause of value.split(/并(?:且|另)?|和|及|与|、|另(?:外)?|同时|分别|\s+/u)) {
      if (kinds.some(k=>explicit[k].test(clause))) continue
      for (const [kind,pattern] of [
        ['word',/书面(?:报告|材料|说明)|发言稿|讲话稿|会议纪要|调研报告|分析报告/u],
        ['excel',/统计表|汇总表|报价表|登记表|明细表|填表|填报.{0,15}清单/u],
        ['ppt',/路演稿|答辩材料|(?:汇报|演示).{0,6}\d+页/u],
      ] as const) if ((pattern.test(clause) || kind==='word' && prose.test(clause)) && !results.includes(kind)) results.push(kind)
    }
  }
  if (!results.length && (hasLink || onlineHint || hasOnlineHost(raw)) && (!implied.length || /填[写报]|在线|编辑|更新|回填|补充|链接|[A-Z]列/iu.test(value))) {
    results=['online']
    basis=hasLink?'通知包含可核验的':'通知含文档平台链接，推测为'
    if (!hasLink) confidence='medium'
  }
  if (!results.length && prose.test(value) && !implied.includes('excel')) {
    results=['word']
    basis='根据撰写要求推测为'
    confidence='medium'
  }
  if (!results.length && typed.length && !/(?:仅供参考|参考材料|供参考|参考附件|作为参考)/u.test(raw)) {
    const compatible=typed.filter(k=>implied.includes(k))
    results=compatible.length?compatible:typed
    basis='关联附件的格式为'
    confidence='medium'
  }
  if (!results.length && implied.length) {
    results=implied
    basis='根据交付要求推测为'
    confidence='medium'
  }
  if (!results.length) return {kind:'unknown',kinds:['unknown'],confidence:'low',reason:'没有明确的交付格式，请用一句话说明或选择类型。'}
  if (results.length>1) {
    const pos=(k:Known)=>value.search(requested.includes(k)?explicit[k]:implicit[k])
    results.sort((a,b)=>(pos(a)<0?Infinity:pos(a))-(pos(b)<0?Infinity:pos(b)))
    confidence='medium'
  }
  return {kind:results[0],kinds:results,confidence,reason:basis+results.map(k=>names[k]).join('、')+'。'}
}

/** Pull an optional topic out of an instruction. Ordinary keywords and exact
 * file names stay intact. The caller keeps the user's original instruction. */
export function taskSearchTerm(text:string):string {
  const raw=text.trim().slice(0,4000)
  const quoted=/《([^》]{2,80})》|“([^”]{2,80})”|"([^"]{2,80})"/u.exec(raw)
  if (quoted) return quoted[1]||quoted[2]||quoted[3]
  if (/^[^，。！？\n]{1,80}\.(?:pptx?|xlsx?|docx?)$/iu.test(raw) && !/^(?:请|帮|查找|搜索|把|将)/u.test(raw)) return raw
  if(raw.length<=80&&!/[，,。；;！!？?\n]|^(?:请|帮我|我要|给我|查找|搜索|搜|找|制作|生成|起草|撰写|麻烦|根据|填报|填写|写一|做一|把|将|整理)|(?:做|写|改|转|汇总|整理|输出|导出|制作)(?:成|为)|(?:帮我|只写|只填|仅填|用|写|做|填|生成|制作|提交|起草|撰写).{0,18}(?:word|ppt|excel|在线文档)/iu.test(raw))return raw
  const topic=raw.replace(/[^\S\n]+/gu,' ').replace(/^(?:(?:麻烦|请|帮我|给我|帮忙|帮|去|在|从|到|一下|钉钉(?:上|里)?(?!文档)|搜索|查找|搜一下|找一下|搜|找|查|关于|把|将|按照|按|根据|参考|参照|结合|基于|用|为我|我要|需要|做一份|做个|写一份|写个|生成一份|生成|撰写|制作|整理一份|整理|准备|完成|填写|填报|填|最近的|最新的|原来的|之前的|上次的|看看)\s*)+/u,'')
    .split(/[，,。；;！!？?\n]/u)[0]
    .replace(/^(?:腾讯文档|钉钉文档|在线(?:文档|表格))(?:中|里|上)?(?:填写|补充|修改|更新|编辑|回填|填报|填)/u,'')
    .replace(/(?:填|补|写)(?:到|入|进)(?:腾讯|钉钉|在线)(?:文档|表格).*$/u,'')
    .replace(/(?:帮我|给我|只填|仅填|只写|只做|只需要|仅需|并且|并提交|的通知|的任务|(?:整理|制作|生成|写|做|转|改|导出|输出|汇总)(?:成|为)).*$/u,'')
    .replace(/(\.(?:xlsx?|pptx?|docx?))(?:制作|写|做|改|输出|导出|汇总|整理|交付|生成|填(?:写)?).+$/iu,'$1')
    .replace(/(?:请|要|需要)?(?:做|写|制作|撰写|生成|整理|提交|填写|输出|更新|补充|完善)?\s*(?:一份|一套|一个|[几两一二三四五六七八九十百\d]+\s*页)?\s*(?:Word|PPTX?|Excel|演示文稿|幻灯片|在线文档|钉钉文档|腾讯文档)\s*(?:版本?|文档|材料|表格?|汇报|文件|稿)?\s*$/iu,'')
    .replace(/(?:的|相关|对应|这个|这份|那个|那份|这次|那次|关于|这个任务|这次任务|任务通知)+$/u,'').trim()
  return (topic.length>=2?topic:raw).slice(0,80)
}
