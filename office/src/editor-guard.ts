/** Reject an uncertain edit locally. Passing this test does not establish source truth. */
const digit = '零一二三四五六七八九'
function normal(s:string):string {
  return s.normalize('NFKC').replace(/\s+/gu,'').replace(/(?<=\d),(?=\d{3}(?!\d))/gu,'')
    .replace(/(?<=\d)\.0+(?!\d)/gu,'').replace(/−/gu,'-')
    .replace(/百分之(\d+(?:\.\d+)?)/gu,'$1%')
    .replace(/([一二三四五六七八九十两\d])成(?!功|员|本|立|果|交|为|长|熟|绩|就)/gu,(_,n:string)=>String(10*(n==='十'?10:n==='两'?2:digit.includes(n)?digit.indexOf(n):Number(n)))+'%')
    .replace(/([零一二三四五六七八九两])(?=[十百千万亿家户人省台套项个次倍年月日天])/gu,(_,n:string)=>String(n==='两'?2:digit.indexOf(n)))
    .replace(/亿元人民币|亿人民币/gu,'亿元').replace(/万元人民币|万人民币/gu,'万元')
    .replace(/营收/gu,'收入').replace(/家企业|家单位|家公司/gu,'家').replace(/名员工|名人员|名用户/gu,'人')
    .replace(/免费(?:使用)?|免收费用|无需付费|不收费|不计费|不收取费用/gu,'免收费用')
    .replace(/尚未(?:完成)?验收|暂未(?:完成)?验收|未(?:完成)?验收(?!通过)|尚待验收|等待验收/gu,'待验收')
    .replace(/尚未|暂未|还未|没有|并未/gu,'未')
    .replace(/无需|不需要|不必|无须/gu,'免于')
    .replace(/严禁|禁止|不允许|不得|不可(?!用)/gu,'禁止')
}
const amount=/[+\-]?\d+(?:\.\d+)?(?:万亿|[十百千万亿])?(?:个百分点|百分点|%|人次|小时|分钟|个月|工作日|万元|亿元|美元|人民币|GB|MB|TB|KB|毫秒|元|家|户|人|名|省|市|县|台|套|项|个|类|批|件|倍|日|天|月|年|次|秒|吨|张|笔|条|份|款|座|单|种|场|所|间|段)?|(?:百分之)?[一二三四五六七八九十百千万亿]+(?:个百分点|元|家|户|人|名|台|套|项|个|倍|日|月|年|次|件|笔|条|份|款|座|单|种|场|所|间|段)/gu
const groups = [
  /预计|预期|预测|有望|估计|估算|预估|预计可/u,
  /计划|拟(?:于|定于|开展|采取|组织|实施|完成|覆盖|新增|建|在|由|将|向|推出|上线|选|提供|支持|为|试|对|通过|按|用|推广|启动|实现|接入)|打算|规划于|将于|下一步将/u,
  /力争|争取|目标为|目标是/u,
  /待验收/u,/待确认|待验证|待核实|有待|尚待/u,/待审批|待审核|待评审/u,/待测试/u,/待上线/u,
  /未(?!(?:来|知|成年))|不(?:计|收|得|可|能|允许|支持|接入|提供|开放|具备|包含|通过|覆盖|纳入|含|予|启用|涉及|适用|达标|具|需要|承担|在|足|再|会)|无法|禁止|免于|免收费用|无权|无效|拒绝|失败|并非/u,
  /增长|增加|上升|提高|提升|上涨|上浮|扩大|增至|升至|升高|高于|上调|新增|增加到/u,
  /减少|下降|降低|下滑|下跌|缩短|收窄|下调|减少到|减至|降至|低于|缩减|下浮/u,
  /持平|不变|未变/u,
  /约(?=\d)|近(?=\d)|大约|左右|余[家户人套台]|多[家户人套台]/u,
  /不低于|至少|以上|≥/u,
  /不超过|至多|最多|以下|≤/u,
  /同比/u,/环比/u,
  /试点|试用|试运行|试行|试商用/u,
]
function markers(s:string) {
  const text=s.replace(/^(?:试点|试用|试运行|试行|试商用)(?=进展|工作安排|情况|方案|报告)/u,'').replace(/不低于|不超过/gu,v=>v==='不低于'?'≥':'≤')
  return groups.map((rule,i)=>rule.test(text)?i:-1).filter(i=>i>=0).join(',')
}
function sorted(items:string[]){return items.sort().join('|')}
function facts(s:string){
  const parts=s.split(/[,，。；;、\n！!?？]/u).filter(Boolean)
  const values:string[]=[],status:string[]=[],links:string[]=[],subjects:string[]=[]
  const associations=new Map<string,string>()
  for(const part of parts){
    const marks=markers(part)
    if(marks)status.push(marks)
    const nums=part.match(amount)??[]
    values.push(...nums)
    // Preserve shared category names even for labels outside a predefined vocabulary.
    // Only compare unique local anchors when both versions keep the same wording.
    if(parts.length>1&&nums.length){
      const key=nums.join(',')
      for(const m of part.matchAll(/(?=([\p{Script=Han}A-Za-z]{2}))/gu)){
        const anchor=m[1]!
        const previous=associations.get(anchor)
        associations.set(anchor,previous===undefined||previous===key?key:'')
      }
    }
    const targets=part.match(/(?:[甲乙丙丁戊己庚辛壬癸A-Z](?:省|市|区|县|地|类|组|方|公司|项目|产品|方案|客户|团队|业务|部门|厂商|平台|系统|渠道|分公司|款)|(?:方案|产品|客户|项目|部门|类别|分组)[A-Z甲乙丙丁]|[1-9]类(?=[客户企用产项目])|收入|成本|利润|支出|销量|订单量|签约量|个人客户|企业客户|新增用户|存量用户|付费用户|免费用户|境内|境外|线上|线下)/gu)??[]
    if(nums.length||marks)subjects.push(...targets.map(t=>t+'@'+marks+':'+nums.join(',')))
    for(const n of nums)links.push(n+'@'+marks)
  }
  return {associations,values:sorted(values),status:sorted(status),links:sorted(links),subjects:sorted(subjects)}
}

export function protectReportFacts(before:string,after:string):string|undefined {
  const a=normal(before), b=normal(after)
  if(a===b)return
  const x=facts(a),y=facts(b)
  if(x.values!==y.values)return '数值、单位或数量级有变化'
  if(x.status!==y.status||x.links!==y.links)return '趋势、否定、范围或进展状态有变化'
  for(const [anchor,n] of x.associations){
    const changed=y.associations.get(anchor)
    if(n&&changed&&n!==changed)return '统计对象对应的数值有变化'
  }
  if(x.subjects!==y.subjects)return '统计对象与数值或状态的对应关系有变化'
}

/** Permit a missing qualifier to be put back only at its original location in an attested phrase.
 * Removing a qualification, swapping a subject, or changing even one number never takes this path. */
export function restoresQualifier(before:string,after:string,evidence:{content:string}[]){
 const tight=(s:string)=>s.normalize('NFKC').replace(/\s+/gu,'').replace(/[。！!]+$/u,'')
 const a=tight(before),b=tight(after)
 if(a.length<5||b.length<=a.length||b.length>a.length+10||!evidence.length)return false
 // All characters outside one inserted qualifier must still match, in order.
 const safe=/(?:仅适用于|仅限于|仅限|仅在|仅|试点期间|试点|首批|部分|约(?=\d)|不超过|至少|最多|计划|拟于|预计|拟|建议|尚待|待验证|未完成|尚未|未能|未|按需|经授权后|上线后|在试用期内)/gu
 const unchanged=[...b.matchAll(safe)].some(m=>{
  const left=b.slice(0,m.index),right=b.slice(m.index!+m[0].length)
  return right.length>=2&&left+right===a
 })
 if(!unchanged)return false
 // Require the exact, complete qualified clause, not e.g. a positive fragment of a negation.
 return evidence.some(doc=>doc.content.split(/[。！？；\r\n]/u).some(line=>{
   const clause=tight(line.replace(/^\s*\[[^\]]{1,120}\]\s*/u,''))
   return clause===b
 }))
}
