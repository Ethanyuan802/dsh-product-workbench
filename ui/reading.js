/** Read extracted lines, preserving physical row and page identifiers. */
export function readingGroups(lines) {
  const groups=new Map()
  for(const line of lines) {
    const sheet=/^【(.+) 第(\d+)行】(.*)$/u.exec(line)
    const slide=/^【第(\d+)页·(正文|备注)】(.*)$/u.exec(line)
    const key=sheet ? sheet[1] : slide ? 'P'+slide[1] : ''
    if(!groups.has(key))groups.set(key,{name:key,rows:[],lines:[],notes:[]})
    const group=groups.get(key)
    if(sheet) {
      const values=Object.create(null)
      for(const cell of sheet[3].split('\t')) {
        const match=/^([A-Z]+)\d+=(.*)$/u.exec(cell)
        if(match)values[match[1]]=match[2]
      }
      group.rows.push({num:Number(sheet[2]),values})
    } else if(slide?.[2]==='备注')group.notes.push(slide[3])
    else group.lines.push(slide?slide[3]:line)
  }
  return [...groups.values()]
}

function visible(value) {
  return value?.replace(/（原值 [0-9.]+）$/u,'').replace(/（缓存值） \[=.*$/u,'')??''
}
export function tableHighlight(group) {
  const head=group.rows.find(r=>r.num===4)?.values
  const after=group.rows.filter(r=>r.num>4)
  if(head?.E==='单模式点数' && head.A==='使用方式'){
    const rule=group.rows.find(r=>r.num===2)?.values.A
    if(!rule||!/互斥|不合计|不作跨方式合计/u.test(rule))return
    return {kind:'usage',rule,rows:after.filter(r=>r.num===5||r.num===6)
      .map(({num,values:v})=>({num,label:v.A,value:visible(v.E)}))}
  }
  if(head?.F==='计划开始'&&head.G==='计划结束'&&head.H==='执行状态') {
    const id=Object.keys(head).find(c=>['任务编号','关联需求','需求编号'].includes(head[c]))
    if(!id)return
    return {kind:'plan',rows:after.filter(({values:v})=>v[id]&&!v[id].startsWith('全表')).map(({num,values:v})=>({
      num, id:v[id], item:v.B, start:visible(v.F), end:visible(v.G), status:visible(v.H),
      depends:visible(v.N)||visible(v.J)
    }))}
  }
}
