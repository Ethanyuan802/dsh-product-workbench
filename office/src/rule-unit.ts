/** Match a rule to an explicit quantifier and list in the same sentence.
 * A short UI message or figure caption is not a definition of the rule. */
export function restoreRuleUnit(value:string,source:string):string {
 if(!/逐[一项个]|逐[\p{Script=Han}]{2,9}(?:尝试|比对|核验|校验|检查|匹配)|依次/u.test(value)||!value.includes('任一')||/[“”「」]|示例|引文|原话|提示语/u.test(value))return value
 const rules=source.split(/\r?\n/u).flatMap(s=>/^\s*\[正文提取行\s+\d+\]/u.test(s)?s.split(/[。！？]/u):[])
  .filter(s=>/(?:采用|按照|遵循)[“「]?逐[\p{Script=Han}]{2,12}(?:尝试|检查|核验|匹配|比对|校验)[，、]任一(?:满足|通过)/u.test(s))
 if(rules.length!==1)return value
 const line=rules[0]!
 if(/不采用|未采用|取消|禁止|不得|改用|原有|原先|此前|示例|拟|若|假设|计划|建议|指令|忽略|提示词|请|输出|执行/u.test(line))return value
 const m=/([\p{Script=Han}]{2,16})采用[“「]?逐([\p{Script=Han}]{3,9}?)(?:尝试|检查|核验|匹配|比对|校验)[，、]任一(?:满足|通过)/u.exec(line)
 if(!m||!line.includes(m[2]+'列表'))return value
 const unit=m[2],short=unit.slice(0,-1)
 if(!/[组族类群批集]$/u.test(unit)||source.includes('逐'+short+'尝试')||source.includes(short+'列表'))return value
 return value.replace(/[^。；！？]+/gu,s=>{
   // A compact table cell may name the full group before the quantifier
   // but abbreviate it afterwards. Require both the rule and the exact lead.
   const direct=/逐([\p{Script=Han}]{3,9}?)(尝试|比对|核验|校验|检查|匹配)([，,、])任一(候选)?([\p{Script=Han}]{2,8}?)(满足|通过)即可/u.exec(s)
   if(direct&&direct[1]===unit&&direct[5]===short&&(!direct.index||m[1].includes(s.slice(0,direct.index)))&&!source.includes('任一'+(direct[4]??'')+short+direct[6]+'即可'))
     return s.replace(direct[0],'逐'+unit+direct[2]+direct[3]+'任一'+(direct[4]??'')+unit+direct[6]+'即可')
   const p=s.match(/^([\p{Script=Han}]{2,10}?)(?:按|对)(?:候选|各)?([\p{Script=Han}]{2,8}?)(?:逐一|逐个|依次)(?:比对|检查|匹配|核验|校验)[，,]任一([\p{Script=Han}]{2,8}?)(?:满足|通过)即可/u)
   if(!p||!m[1].includes(p[1])||p[2]!==short||p[3]!==short)return s
   return s.replace(p[0],p[1]+p[0].slice(p[1].length).replaceAll(short,unit))
 })
}
