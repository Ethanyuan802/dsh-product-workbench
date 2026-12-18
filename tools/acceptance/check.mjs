// Offline only. Convert eight unstructured user requests to exact preset jobs,
// or check the actual returned files and reviewer records. Never submit jobs.
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve,dirname,extname} from 'node:path'
import {cases,prepareBatch,reviewCase} from './eight.mjs'
import {tasks} from '../../presets/tasks.js'
import {materials} from '../../presets/materials.js'
import {materialSkillName} from '../../presets/material.js'
const [op,path]=process.argv.slice(2)
const byId=new Map([...tasks,...materials].map(item=>[item.id,item]))
for (const c of cases) {
  const preset=byId.get(c.id)
  if(!preset||preset.name!==c.name||(preset.skill??materialSkillName(preset))!==c.skill||
     (c.format==='pptx'&&preset.templateId!==c.templates[0]))throw Error('预设已变化，请重新核对 '+c.id)
}
const sha=buf=>createHash('sha256').update(buf).digest('hex')
const read=async file=>readFile(resolve(dirname(path),file))
if(op==='list')console.log(JSON.stringify(cases,null,2))
else if(op==='plan'){
  const jobs=prepareBatch(JSON.parse(await readFile(path,'utf8')))
  for (const job of jobs){
    job.files=job.files.map(f=>resolve(dirname(path),f))
    for(const f of job.files)await readFile(f)
  }
  console.log(JSON.stringify(jobs,null,2))
}else if(op==='check'){
  const records=JSON.parse(await readFile(path,'utf8'))
  if(!Array.isArray(records)||records.length!==cases.length||new Set(records.map(r=>r.session)).size!==cases.length)throw Error('应有八个独立会话')
  const result=[]
  for (const {id} of cases){
    try{
      const r=records.find(row=>row.id===id)
      if(!r)throw Error('缺少此类任务')
      const {artifact,artifactHash,receipt}=r
      const bytes=await read(artifact)
      if(sha(bytes)!==artifactHash||bytes[0]!==80||bytes[1]!==75)throw Error('交付文件与记录不符')
      if(!(await read(receipt)).length)throw Error('交付回执为空')
      result.push(reviewCase(id,{...r,format:extname(artifact).slice(1).toLowerCase()}))
    }catch(error){result.push({id,passed:false,score:null,reason:error.message})}
  }
  console.log(JSON.stringify(result,null,2))
  if(result.some(row=>!row.passed))process.exitCode=1
}else throw Error('使用 list、plan <输入清单.json> 或 check <独立评审记录.json>')
