import { resolveEditTab } from './ding-match.ts'

// Only leading worksheet qualifiers identify the target. Text inside the
// original or the replacement must never turn into an implicit sheet choice.
export function resolveWorkbookSheet(sheets:string[],instruction:string,selected='') {
  const invalid='说明中的工作表与当前页不一致或未找到。请切到对应页签，或修改表名。'
  if(selected&&!sheets.includes(selected))return {sheet:'',reason:invalid,instruction}
  const prefix=/^\s*(?:(?:请|麻烦|帮我|只|仅|把|将|在|给|对)\s*)*(?:(?:更新|填写|填报|填|补充|修改)\s*)?/u
  const lead=prefix.exec(instruction)?.[0]??''
  const head=instruction.slice(lead.length)
  let request=instruction
  // Also accept Chinese grid instructions such as “填写月度表第3行”.
  // Avoid interpreting a quoted literal as a sheet or removing the value.
  if(/^(?:工作表|页签|子表|sheet\b)/iu.test(head)&&/(?:更新|填写|填报|填|补充|修改)\s*$/u.test(lead))request=head
  const names=sheets.filter(name=>head.startsWith(name)&&/^(?:表|页)?(?:中|内|里|的)?(?:填|更新|修改|第\s*\d+行)/u.test(head.slice(name.length)))
  if(names.length>1)return {sheet:'',reason:invalid,instruction}
  if(names.length){
    const name=names[0]
    request=name+'!'+head.slice(name.length).replace(/^(?:表|页)?(?:中|内|里|的)?/u,'')
  }
  const result=resolveEditTab(sheets,request,selected?sheets.indexOf(selected):undefined)
  if(result.reason)return {sheet:'',reason:result.reason,instruction}
  return {sheet:result.tab===undefined?'':sheets[result.tab],instruction:result.instruction}
}
