/** Query planning only. Suggestions never select a document or authorize an edit.
 * Stable directory IDs stay in the host and must be checked against each message. */
import { validId } from './ding-context.ts'
import { taskSearchTerm } from './ding-intent.ts'
import { runOnline } from './ding-online.ts'
import { KnowledgeError } from './errors.ts'

type Sender = { id:string, name:string }
export type DingQuery = {
  terms:string[], senders:Sender[], senderText:string, strictSender:boolean, hints:string[], literal?:string
}
type Parts = { name:string, topic:string, explicit:boolean }
const han = /^\p{Script=Han}{2,4}$/u
const officeName = /\.(?:xlsx?|xlsm|pptx?|docx?|pdf|zip|wps|et|dps)$/iu
const label = /^(?:发送人|发件人|发送者|来自|由)\s*[:：]?\s*|^@/u
const ask = /^(?:(?:麻烦|请|帮我|帮忙|给我|(?:去|在|从|到)?钉钉(?:里|上)?(?!文档)|搜索|查找|查询|找到|搜|找|查(?=一下)|看看|一下|最近|上次|之前|最新的)\s*)+/u
const generic = /^(?:那[个份张]|这[个份张]|一[个份张])?(?:文件|表格?|原件|材料|任务|通知|附件|文档|链接|消息|清单|模板|表单|资料|在线文档|在线表格)$/u
const topicEnd = /(?:报[表告]?|单|模板|表格?|项目|文档|通知|方案|计划|会议|纪要|部门|任务|数据|检查|申请|清单|材料|预算|评审|分析|产品|附件|需求|测试|调研|系统|平台|桌面|验收|文稿|[一二三四五六七八九十]期)$/u
const trim = (s:string) => s.replace(/^[\s，,、;；:：。]+|[\s，,、;；:：。]+$/gu,'')
const nameLike = (s:string) => han.test(s) && !generic.test(s) && !topicEnd.test(s) &&
  (s.length <= 3 || /^(?:欧阳|上官|司马|诸葛|夏侯|东方|皇甫|令狐|慕容|司徒|公孙|南宫|宇文)/u.test(s))

function* senderParts(input:string):Generator<Parts> {
  // Recognize both “人名发的主题” and “主题，发送人 人名”.
  const sent = /(?:^|[\s，,、;；])(?:(?:发送人|发件人|发送者|由|来自|@)\s*[:：]?\s*)?(\p{Script=Han}{2,4}?)(?:之前|上次|最近|昨天|今天)?(?:给我|给大家)?(?:转发|发送|分享|下发|发|传)(?:过来|过|来|给我|给大家)?(?:的|了)/u.exec(input)
  if (sent) { yield {name:sent[1],topic:trim(input.replace(sent[0],' ')),explicit:true}; return }
  const from = /^(?:由|来自|发件人|发送人)\s*[:：]?\s*(\p{Script=Han}{2,4})的(.+)$/u.exec(input)
  if (from) { yield {name:from[1],topic:from[2],explicit:true}; return }
  const labelled = /(?:^|[\s，,、;；])(?:发送人|发件人|发送者|来自|@)\s*[:：]?\s*(\p{Script=Han}{2,4})(?=$|[\s，,、;；])/u.exec(input)
  if (labelled) { yield {name:labelled[1],topic:trim(input.replace(labelled[0],' ')),explicit:true}; return }
  const words = input.split(/[\s，,、;；]+/u)
  if (words.length === 1 && !officeName.test(input)) {
    const poss = /^(\p{Script=Han}{2,4})的(.+)$/u.exec(input)
    if (poss && nameLike(poss[1])) { yield {name:poss[1],topic:poss[2],explicit:false}; return }
  }
  // Check at most two boundaries. A directory miss leaves the keyword intact.
  for (const index of new Set([0,words.length-1])) {
    const word = words[index], name = word.replace(label,'')
    const explicit = name !== word
    if (explicit ? han.test(name) : nameLike(name)) {
      yield {name,topic:words.filter((_,i)=>i!==index).join(' '),explicit}
    }
  }
}

const projection = '{ok:.success,matches:[.result[]|{id:.openDingTalkId,name:.name}]}'
async function lookup(file:string,name:string,signal:AbortSignal) {
  const page = await runOnline(file,['contact','user','search','--query='+name,'--jq',projection],signal)
  if (page.ok!==true || !Array.isArray(page.matches)) throw new Error('directory lookup unavailable')
  const found = new Map<string, Sender>()
  for (const row of page.matches) {
    if (!row || !validId(row.id) || typeof row.name!=='string' || !han.test(row.name)) continue
    // Only the directory may propose spellings. Do not use a local name table,
    // partial substring or a display name as an identity.
    if (row.name.length!==name.length || row.name[0]!==name[0] ||
        [...name].filter((ch,i)=>row.name[i]!==ch).length>1) continue
    if (found.has(row.id) && found.get(row.id)?.name!==row.name) throw new Error('inconsistent identity')
    found.set(row.id,{id:row.id,name:row.name})
  }
  const matches = [...found.values()]
  const exact = matches.filter(row=>row.name===name)
  return exact.length ? exact : matches
}

const digits = '零一二三四五六七八九十'
function searchTerms(raw:string,hints:string[]) {
  if (!raw) return []
  if (officeName.test(raw)) return [raw]
  const term = taskSearchTerm(raw)
  const topic = term.replace(/^(?:关于|有关|需要|让我|要求|请大家|大家|请|要)*(?:补充|回填|填报|填写|报送|提交|修改|更新|上报|报备|补报|统计|补齐|交)?(?:一下|的|关于)?/u,'')
    .replace(/(?:的|相关的?|对应的?)?(?:那[个份张]|这[个份张])?(?:填报|填写|报送|修改|提交|回填|上报|催报|补充|汇报)?(?:通知|任务|要求|表格|文件|附件|链接|在线文档|在线表格)$/u,'')
    .replace(/(?:的)?(?:填报|回填|报送|上报|催报)的?$/u,'')
    .trim()
  const core = topic.length>=2 ? topic : term
  const terms = new Set([term])
  if (core!==term && !generic.test(core)) terms.add(core)
  // Preserve literal model numbers and dates. A spoken terminal phase number
  // may also be typed as a digit followed by the homophone 七/7.
  const phase = /^(.{1,50}?\p{Script=Han})\s*([1-9一二三四五六七八九十])\s*([期七7起])(?=$|[\s的，,、]|项目|填报|报送|回填|自查|专利|申请|通知|统计|成果)/u.exec(core.normalize('NFKC'))
  if (phase && !/[年月日周季第\d一二三四五六七八九十]$/u.test(phase[1].replace(/第$/u,'')) && !/\d{3,}/u.test(phase[1])) {
    const [,base,value,suffix]=phase
    const ordinal = Number(value) || digits.indexOf(value)
    const variants = [base+digits[ordinal]+'期',base+ordinal+'期']
    if (suffix!=='期') hints.push('保留原词，并按口述候选“'+digits[ordinal]+'期”补搜，请核对项目和版本。')
    for (const candidate of variants) terms.add(candidate)
  }
  return [...terms].filter(t=>t.length>0&&t.length<=80).slice(0,3)
}

export async function planDingQuery(file:string,query:string,signal?:AbortSignal):Promise<DingQuery> {
  signal?.throwIfAborted()
  const literal = trim(query)
  const clean = literal.replace(ask,'') || literal
  const input = officeName.test(literal) && !/^(?:请|帮我|找|查找|搜|搜索)/u.test(literal) ? literal : clean
  const quoted = /^(?:《([^》]+)》|“([^”]+)”|"([^"]+)")$/u.exec(input)
  if (quoted) return {terms:[quoted[1]||quoted[2]||quoted[3]],senders:[],senderText:'',strictSender:false,hints:[]}
  const hints:string[] = []
  let senders:Sender[] = [], senderText='', strictSender=false, topic=input, preserveLiteral=false
  const timeout = AbortSignal.timeout(3000)
  for (const parts of senderParts(input)) {
    try {
      senders = await lookup(file,parts.name,signal ? AbortSignal.any([signal,timeout]) : timeout)
    } catch (error) {
      signal?.throwIfAborted()
      const issue = error instanceof KnowledgeError && error.details.reason==='ding-auth'
        ? '通讯录无读取权限，请检查钉钉授权' : '暂时无法核实发送人，请检查网络后重试'
      hints.push(issue+'，也可改搜完整文件名。')
      if (!parts.explicit) break
    }
    if (parts.explicit || senders.length) {
      strictSender = true
      preserveLiteral = !parts.explicit
      senderText = parts.name
      topic = generic.test(parts.topic) ? '' : parts.topic
      if (!senders.length && !hints.length) hints.push('未查到该发送人，请核对通讯录姓名或改搜文件名。')
      if (senders.some(s=>s.name!==parts.name)) {
        const names = [...new Set(senders.slice(0,4).map(s=>s.name))].join('、')
        hints.push('“'+parts.name+'”的通讯录候选为“'+names+'”，请核对发送人和文件。')
      }
      if (senders.length>1) hints.push(senders.length>4
        ? '同名或近似联系人较多，仅列前四人的候选文件，请加项目词或文件名。'
        : '通讯录中有多位候选人，请根据会话、时间和文件核对。')
      senders = senders.slice(0,4)
      break
    }
  }
  signal?.throwIfAborted()
  const terms = strictSender && !senders.length ? [] : searchTerms(topic,hints)
  // An unlabelled short name could also be a title. Its literal search must
  // stay separate from sender-filtered hits, even if the directory has a match.
  return {terms,senders,senderText,strictSender,hints,...(preserveLiteral?{literal:input}:{})}
}
