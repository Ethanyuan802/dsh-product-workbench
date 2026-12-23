import { isFillPlaceholder } from './fill-placeholders.ts'

export const fillGuidance:string = [
  '先从通知和用户要求中确定填报对象、时间、范围、字数及交付要求。对照原表分组和已有条目逐行选材，合并分组只在本组内沿用。不要跨组挪用、重复拆写或照搬示例和历史答卷。',
  '合同类功能清单用简洁、可核验的条款。功能名称用能区分同组条目的短语，一行一项。单项描述通常宜 50–80 字，写清对象、具体动作和可验收的结果，通知或用户另有要求时从其要求。不要为凑字数扩展承诺。',
  '从适用于本期、本组、本项的材料中提取目标、量化指标和成果物。数字须有原文支持，保留单位、范围、比较方向和统计口径。只在材料明确时写具体指标、日期和交付件，不能把通知示例或其他项目数据当作本项依据。',
  '区分计划、目标、实测、交付和验收。计划不能写成已完成，测试通过不能写成验收通过，历史结果不能直接作为本期承诺。缺少依据的字段保留原文或留空。',
  'ref 按指定格式逐行标明依据，指向支持本项的通知、段落或表项。reason 只写缺口、冲突或需要核对的具体内容。名称和描述中不写来源、填表说明和核对意见。',
].join('\n')

// Match whole values with their units. A source row number or a larger percentage
// containing the same digits is not evidence for the proposed metric.
function quantities(text:string) {
  const values=new Set<string>()
  const pattern=/(?:(?<!\d)[−-])?\d+(?:,\d{3})*(?:\.\d+)?(?:[ \t]*(?:%|‰|个百分点|万元|亿元|元|万|亿|毫秒|分钟|小时|秒|年|月|日|天|周|个|项|套|台|人|户|家|种|次|条|份|类|页|倍|[kmgt]i?b(?:\/s)?\b|ms\b|s\b|qps\b))?/giu
  for (const [value] of text.matchAll(pattern)) values.add(value.replace(/[, \t]/gu,'').replace('−','-').toLowerCase())
  return values
}

// A completed design or pilot is not evidence of delivery. Check each clause
// separately so that a status elsewhere in the same document cannot validate it.
const accepted=/(?:通过(?:了)?验收|验收(?:已)?通过)|\bpassed acceptance\b/iu
const tested=/(?:通过(?:了)?(?:测试|验证)|(?:测试|验证)(?:已)?通过)|\bpassed (?:tests?|validation)\b/iu
const stages:[string,RegExp][]=[
  ['design',/设计|方案|\bdesign\b/iu],
  ['demo',/演示|原型|\b(?:demo|prototype)\b/iu],
  ['validation',/验证|测试|联调|试点|试用|\b(?:validation|test|pilot)\b/iu],
  ['development',/开发|研发|\bdevelopment\b/iu],
  ['acceptance',/验收|\bacceptance\b/iu],
  ['launch',/上线|投产|发布|\b(?:launched|deployed|released)\b/iu],
  ['delivery',/交付|\bdelivered\b/iu],
]
const completed=/已(?:经)?(?:正式)?(?:完成|实现|交付|落地|上线|投产|发布|达成|达到|建成|支持|具备|验收)|完成了|\b(?:completed|delivered|launched|deployed|released)\b/iu
const qualified=/计划|拟于|拟在|拟通过|预计|目标为|(?:须|应|需|待|若|争取|有望)(?:在.{0,10}内)?通过|验收通过后|测试通过后|尚未|未能|未通过|未完成|未验收|待验收|争取|有望|力争|推进中|持续推进|进行中|\b(?:not|planned|expected|pending|will be)\b/iu
function claims(text:string,title:string) {
  const results=new Map<string,string>()
  for (const part of text.split(/[。！？!?；;，,\n]|\.\s+/u)) {
    if (qualified.test(part)) continue
    const action=part===title ? part : part.replace(title,'')
    if (accepted.test(action)) results.set(part.trim(),'accepted')
    else if (tested.test(action)) results.set(part.trim(),'tested')
    else if (completed.test(action)) results.set(part.trim(),stages.find(([,pattern])=>pattern.test(action))?.[0] ?? 'complete')
  }
  return results
}

function defaultLengthApplies(source:string) {
  const range=source.match(/(\d{1,5})\s*[-~至–—]\s*(\d{1,5})\s*字/u)
  if (range) return range[1]==='50' && range[2]==='80'
  return /合同|功能清单/u.test(source) &&
    !/(?:不超过|不少于|限|控制在|最多|至少)\s*\d{1,5}\s*字|\d{1,5}\s*字(?:内|左右|以内|以上)/u.test(source)
}

/** Advisory only. The caller supplies source text, never the model's own citations or reasoning. */
export function inspectDraft(row:{title:string,body:string,ref:string,reason?:string}, evidence:string,english=false):string[] {
  const warnings:string[]=[]
  const warn=(zh:string,en:string)=>warnings.push(english ? en : zh)
  const [title,body,ref,source]=[row.title,row.body,row.ref,evidence].map(v=>v.normalize('NFKC').trim())
  const missing=(value:string)=>!value || isFillPlaceholder(value)
  if (missing(title) || missing(body)) warn('名称或描述未填完整，请核对本行依据。','Check the sources for the missing name or description.')
  if (!source || missing(ref) || /^(?:无|暂无|不详|待核实|待确认|无依据|无资料|n\/a|none|unknown)$/iu.test(ref)) {
    warn('缺少可核对的依据，请补充通知或材料中的对应条目。','Identify the supporting passage in the notice or source material.')
  }
  if (!missing(body)) {
    const length=[...body.replace(/\s/gu,'')].length
    if (body===title) warn('描述重复名称，请写明具体功能和结果。','The description repeats the name. Specify the action and result.')
    else if (/\p{Script=Han}/u.test(body) && (length<50 || length>80) && defaultLengthApplies(source)) {
      warn(`描述约 ${length} 字，合同类单项描述宜 50–80 字，以填报要求为准。`,
        `Description is about ${length} characters. Aim for 50–80 Chinese characters per contract item unless specified otherwise.`)
    }
  }
  const draft=title+'\n'+body
  const numbers=quantities(draft)
  if (numbers.size) {
    const supported=quantities(source)
    const unmatched=[...numbers].filter(value=>!supported.has(value))
    if (unmatched.length) {
      const list=unmatched.slice(0,3).map(v=>v.length>24 ? v.slice(0,24)+'…' : v).join(english ? ', ' : '、')
      warn(`请核对 ${list} 的依据，材料中未匹配到相同数值和单位。`,`Check ${list}. No matching value and unit found in the sources.`)
    }
  }
  const assertions=claims(draft,title)
  if (assertions.size) {
    const records=claims(source,title)
    const supported=new Set<string>()
    for (const [line,stage] of records) if (!missing(title) && line.includes(title)) supported.add(stage)
    for (const [part,stage] of assertions) {
      if (supported.has(stage) || (part.length>=8 && records.has(part))) continue
      warn('请核实本项对应阶段的完成记录，计划和在研进展不能作为交付或验收依据。','Check completion records for this item and stage. Plans and work in progress cannot establish delivery or acceptance.')
      break
    }
  }
  return warnings
}
