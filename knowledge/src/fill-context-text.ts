// Select evidence from extract(). Keep the original wording, dates and source
// order: a "完成..." milestone under a work plan is not a completion report.
const compact = (s:string) => s.normalize('NFKC').replace(/[\s\p{Cf}]/gu,'').toLowerCase()
const generic = /^(?:项目|课题|工作|内容|(?:项目)?任务书?|交付物?|(?:项目|年度|工作)?计划|进度|进展|目标|成果|需求|说明|描述|阶段|月报|周报|年报|日报|年度|材料|技术|服务|清单|功能|系统|平台|研发|建设|完成|(?:\d{2,4}年?度?)?(?:\d{1,2}月)?(?:\d{1,2}日)?|q[1-4])$/u
const date = /(?:19|20)\d{2}(?:年|[./-]\d)|\d{1,2}月|[一二三四1-4]季度|q[1-4]|本月|上月|下月|本周|下周|截至/iu
const plan = /任务书|工作计划|年度计划|月报|周报|年报|立项书|项目报告|项目名称|进展报告|实施方案|项目计划/u
const outcome = /交付|目标|成果|产出|里程碑|考核|验收|指标|核心任务|预期|应提交|应提供|形成|输出|deliverables?|objectives?|milestones?/iu
const deliverable = /交付|成果清单|提交物|源代码|操作手册|使用手册|测试报告|交底书|原型系统|软件包|deliverables?/iu
const metric = /[0-9０-９]\s*(?:[%％]|毫秒|秒|分钟)|[≤≥<>]|不低于|不高于|不少于|不超过|准确率|错误率|成功率|达标率|流程|全链路|时延|\b(?:wer|cer|sla|p\d{2})\b/iu
const progress = /进展|进度|主要工作|已完成|完成|实现|上线|发布|联调|验证|阶段|在研|推进|计划|拟于|预计|progress|completed?/iu
const numbered = /^(?:#{1,6}\s*|[一二三四五六七八九十百]+[、.]|第[一二三四五六七八九十\d]+[章节部分]|[（(][一二三四五六七八九十\d]+[）)]|\d{1,2}[.、]\s*)/u
const section = /^(?:项目|研究|工作|任务|建设|技术|主要|阶段性?|年度|本月|下月|本周|下周|预期|计划|总体|关键|考核|当前|实施|研发|本期|后续|下一步)*(?:目标|进展|成果|交付物?|内容|计划|里程碑|任务|指标|工作|情况|问题|安排|时间节点|完成情况|方向|说明|要求|小结)[:：]?$/u
const privateLabel = /金额|预算|经费|费用|报价|单价|总价|税额|含税|人月|人天|薪资|名单|人员|负责|牵头人|经办人|填[报表]人|编制人|审核人|签字|签名|责任人|参与人|成员|组长|组员|^项目组:?$|姓名|工号|身份证|联系方式|联系人|联络人|通讯录|电话|手机号|邮箱(?:地址|:|$)|电子邮件|微信号?|账号|帐号|账户|用户名|口令|密码|密钥|令牌|amount|budget|price|personnel|contact|phone|e-?mail|account|username|password|api[_-]?key|accesskey|secret|token/iu
const privateValue = /[@￥¥$€£]|(?:万|亿|美|欧)元|人民币|\d(?:元|万块)|(?:cny|rmb|usd)\d|\d{9,}|1[3-9](?:-?\d){9}|0\d{2,3}\)?-?\d{7,8}|https?:\/\//iu
const names = /^[\p{Script=Han}]{2,4}(?:[、,][\p{Script=Han}]{2,4})+$/u
const sensitive = (s:string) => privateLabel.test(s) || privateValue.test(s) ||
  names.test(s) && !/报告|文档|手册|代码|组件|软件|任务|说明|制品|流程/u.test(s)
const field = /^(?:序号|项目|项目名称|课题名称|产品名称|工作内容|名称|任务|目标|交付物|时间|时间节点|进展|成果|日期|里程碑|编号|备注|说明|描述|工作计划|考核指标|主要内容|验收标准|任务名称|工作进展|模块|功能|功能描述|对应课题)$/u
const organization = /(?:公司|单位|集团|学院|大学|政府|研究院|研究所|研究中心|实验室|事业部|委员会|银行|分院|技术部|办公室|部门)$/u
const staffField = /^(?:姓名|性别|年龄|员工编号|员工号|工号|职称|职务|身份证号|出生日期|联系方式|所在部门|角色)$/u
const headingField = (s:string) => field.test(s) || staffField.test(s) ||
  s.length <= 24 && /(?:单位|名称|编号|序号|内容|目标|成果|时间点|时间节点|分工|任务|指标|交付物|验收方式|验收条件|起止时间)$/u.test(s)
const possiblePerson = (s:string) => /^[\p{Script=Han}]{2,4}(?:[、,;][\p{Script=Han}]{2,4})*$/u.test(s) &&
  !headingField(s) && !organization.test(s) && !/课题|任务|流程|手册|代码|文档|报告|软件|原型|系统|平台|工具|开发|验证|测试|联调|交付|完成|演示|版本/u.test(s)

/** A header such as "预算" can govern an entire column of unlabelled numbers.
 * Remove it before matching, and do not let a roster heading admit its rows. */
function* screened(text:string) {
  const hidden = new Set<number>()
  const inferred = new Set<number>()
  let table = '', excluded = false, subjectColumn = -1, width = 0, roster = false, hasHeader = false
  for (const raw of text.split(/\r\n?|\n/u)) {
    const marker = /^【(?:(.+?) 第\d+行|第\d+页(?:·正文|·备注)?)】/u.exec(raw)
    const sheet = marker?.[1] ?? ''
    const prefix = marker?.[0] ?? ''
    const body = raw.slice(prefix.length)
    if (!body.trim()) {
      // Empty paragraphs can separate two Word tables with the same width.
      // A row of empty cells is still part of its table.
      if (!sheet && !body.includes('\t')) width = 0
      continue
    }
    const tabular = !!sheet || body.includes('\t')
    const cells = body.split('\t')
    if (sheet !== table || !tabular || !sheet && width !== cells.length) {
      hidden.clear()
      inferred.clear()
      subjectColumn = -1
      roster = false
      hasHeader = false
    }
    width = cells.length
    if (sheet !== table) excluded = false
    table = sheet
    if (sensitive(compact(sheet))) continue
    const labels = cells.map(cell => compact(cell.replace(/^[A-Z]{1,3}\d+=/u,'')))
    // Do not confuse a Word form's alternating labels/values with column
    // headings. Hiding "负责人" alone would expose the name in the next cell.
    const staff = labels.includes('姓名') && labels.some(s => s !== '姓名' && staffField.test(s))
    const header = staff || cells.length > 1 && labels.some(headingField) &&
      labels.every(s => !s || headingField(s) || privateLabel.test(s))
    if (header) {
      hidden.clear()
      inferred.clear()
      hasHeader = true
      roster = staff
      subjectColumn = labels.findIndex(s => /^(?:项目|项目名称|产品名称|课题名称)$/u.test(s))
      labels.forEach((s,i) => { if (privateLabel.test(s) || staffField.test(s)) hidden.add(i) })
    }
    if (roster) continue
    // A Word table can begin mid-page without a header. Infer likely name
    // positions beside an institution, including rows with merged blank cells.
    if (!hasHeader && tabular) {
      let prev = -1
      for (const [i,s] of labels.entries()) {
        if (!s) continue
        if (prev >= 0 && organization.test(labels[prev]) && possiblePerson(s)) inferred.add(i)
        if (prev >= 0 && organization.test(s) && possiblePerson(labels[prev])) inferred.add(prev)
        prev = i
      }
    }
    const titleField = !header && /^(?:项目名称|课题名称|产品名称)$/u.test(labels[0]) && !!labels[1]
    const value = (titleField ? cells.slice(0,2) : cells)
      .filter((_,i) => !hidden.has(i) && !(inferred.has(i) && possiblePerson(labels[i]))).join('\t').trim()
    const cleaned = compact(value)
    if (!cleaned || /^\d+(?:\.\d+)?$/u.test(cleaned)) continue
    if (sensitive(cleaned)) {
      if (cleaned.length <= 50 && privateLabel.test(cleaned) && !/[:=].+/u.test(cleaned)) excluded = true
      continue
    }
    if (excluded) {
      if (!section.test(value.replace(numbered,'')) && !plan.test(value) && !outcome.test(value) && !progress.test(value)) continue
      excluded = false
    }
    yield {prefix,value,tabular,subject:header ? '' : labels[subjectColumn],titleField}
  }
}

/** Prefer complete sentences. PDF exports can contain an entire chapter on one line. */
function* paragraphs(value:string, size:number) {
  // Bound the number of passages even for punctuation-heavy exports.
  for (let start=0; start<value.length;) {
    if (start+size >= value.length) { yield value.slice(start); break }
    const window = value.slice(start,start+size)
    const end = Math.max(...['。','！','？','；'].map(p => window.lastIndexOf(p)))+1
    const count = end >= size/2 ? end : size - Number(/[\uD800-\uDBFF]/u.test(window[size-1]))
    yield window.slice(0,count)
    start += count
  }
}

type Passage = { text:string; score:number; parents:number[] }

/** Extract short, topic-specific evidence from the text of one admitted source.
 * A generic term, document type, date or a match only in excluded data cannot
 * independently qualify a document. No filesystem access or model calls. */
export function relevantContext(text:string, keywords:string[], limit=3500):string {
  const max = Math.floor(limit)
  if (!Number.isFinite(max) || max < 1) return ''
  const terms = [...new Set(keywords.map(compact).filter(s => s.length >= 2 && !generic.test(s) && /[\p{L}]/u.test(s)))]
  if (!terms.length) return ''
  const rows:Passage[] = []
  const cover:number[] = []
  let heading = -1, subheading = -1, anchor = -1, titleMatches = false
  let inTopic = false, lastMatch = -2
  for (const {prefix,value,tabular,subject,titleField} of screened(text)) {
    for (const part of paragraphs(value, Math.min(520,Math.max(32,max-prefix.length)))) {
      const line = part.trim()
      if (!line) continue
      const index = rows.length
      const key = compact(line)
      const hit = terms.some(term => key.includes(term))
      if (subject && !hit) continue
      const short = !tabular && line.length <= 90 && !/[。！？；\t]/u.test(line)
      const header = short && numbered.test(line)
      const isCover = index < 3 && (titleField || short && !header && (plan.test(line) || index === 0 && hit || date.test(line) && line.length <= 24))
      const isHeading = short && !isCover && (header || section.test(line) || /(?:项目|方向|课题|业务|平台|系统|交付物|进展|计划)[:：]?$/u.test(line))
      if (isCover) {
        cover.push(index)
        if (hit) titleMatches = inTopic = true
      } else if (isHeading) {
        const nested = /^(?:[（(]|\d+[.、]|##)/u.test(line)
        if (nested) subheading = index
        else { heading = index; subheading = -1 }
        if (hit) inTopic = true
        else if (!nested && !section.test(line.replace(numbered,'')) && /.项目|方向|业务|平台|系统/u.test(line.replace(numbered,''))) inTopic = false
        else if (!nested && header) inTopic = titleMatches
        lastMatch = -2
      }
      const parents = [...cover,heading,subheading].filter(i => i >= 0 && i !== index)
      const near = !tabular && lastMatch === index - 1
      const dated = date.test(line)
      const goal = outcome.test(line)
      const state = progress.test(line)
      let score = 0
      if (hit || inTopic || near) {
        score = 1 + (hit ? 32 : 0) + (goal ? 40 : 0) + (state ? 12 : 0) + (dated ? 24 : 0) + (near ? 5 : 0)
        if (dated && state) score += 30
        if (metric.test(line)) score += 48
        if (deliverable.test(line) || [heading,subheading].some(i => i >= 0 && i < index && deliverable.test(rows[i].text))) score += 44
        if (isCover && hit) score += 150
        if (isHeading && hit) score += 30
      }
      if (hit) {
        if (anchor === -1 || score > rows[anchor].score) anchor = index
        lastMatch = tabular ? -2 : index
        const prev = rows[index-1]
        if (prev && !isHeading && !isCover && !tabular) prev.score = Math.max(prev.score,4)
      }
      rows.push({ text:prefix+line, score, parents })
    }
  }
  if (anchor < 0) return ''
  // Always keep at least one direct match. Include its headings together with
  // each selected passage before spending space on less relevant paragraphs.
  const chosen = new Set<number>()
  let used = 0
  const order = rows.map((_,i) => i).filter(i => rows[i].score > 0)
    .sort((a,b) => rows[b].score - rows[a].score || a-b)
  for (const i of [anchor,...order]) {
    if (chosen.has(i)) continue
    const add = [...rows[i].parents,i].filter(n => !chosen.has(n))
    const cost = add.reduce((sum,n) => sum + rows[n].text.length + 1,0)
    if (used + cost > max + 1) {
      if (i !== anchor) continue
      if (rows[i].text.length > max) return ''
      chosen.add(i)
      used += rows[i].text.length + 1
      continue
    }
    for (const n of add) chosen.add(n)
    used += cost
  }
  return [...chosen].sort((a,b) => a-b).map(i => rows[i].text).join('\n')
}
