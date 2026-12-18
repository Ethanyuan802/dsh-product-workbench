import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {loadPresentationCatalog} from '../src/presentation-catalog.ts'
import {validateDeckGenerationSpec} from '../src/presentation-schema.ts'
const catalog=await loadPresentationCatalog(fileURLToPath(new URL('../assets',import.meta.url)),20*1024*1024)
const check=slide=>validateDeckGenerationSpec({slides:[slide]})
test('M10 M11 default and scenario catalog, line budgets',async()=>{
  const {defaultTemplate,templates}=catalog.list()
  assert.equal(templates.length,4)
  for(const {id} of [defaultTemplate,...templates]){
    const info=catalog.list(id)
    assert.ok(info.tool.startsWith('office_create'))
    if(id===defaultTemplate.id){assert.ok(info.slideManifests.flow);continue}
    await catalog.prepare(id,{title:'产品试点简报'})
    await assert.rejects(catalog.prepare(id,{title:'产品试\n点简报'}),/行/)
  }
})
test('Z14 Z15 Z17 Z19 Z22 constrain headings, process and exclusive comparison',()=>{
  assert.throws(()=>check({type:'closing',contact:'联'.repeat(80)}))
  assert.throws(()=>check({type:'key-message',title:'空页'}))
  assert.throws(()=>check({type:'flow',title:'流程',steps:[]}))
  assert.doesNotThrow(()=>check({type:'cover',title:'章节'}))
  assert.doesNotThrow(()=>check({type:'flow',title:'复核',steps:[{actor:'系统',action:'列出缺项'},{actor:'产品经理',action:'人工复核'}],exception:'复核不通过时由运营退回'}))
  const a={name:'连续使用',formula:'1 × 30 × 1',result:'30 点'}
  const b={name:'集中使用',formula:'30 × 1 × 1',result:'30 点'}
  assert.throws(()=>check({type:'alternatives',title:'互斥',options:[a,a]}))
  assert.doesNotThrow(()=>check({type:'alternatives',title:'互斥',options:[a,b]}))
})
test('Z16 Z18 full deck keeps order and identifies omissions, discussion needs evidence',async()=>{
  const id='rd-acceptance'
  const info=catalog.list(id)
  const key=info.slides[1].fields[0].key
  const input={title:'试点验收',[key]:'待确认'}
  await assert.rejects(catalog.prepare(id,input,'discussion'),/正文/)
  const all=await catalog.prepare(id,input,'full')
  assert.equal(all.slots.length,17)
  assert.equal(all.slots[1][key],'')
  assert.ok(all.sections[1].missing.includes(key))
  const discussion=await catalog.prepare(id,{...input,[key]:'尚未收到前次决议文件'},'discussion')
  assert.ok(!discussion.sections[1].missing.includes(key))
})

test('placeholder-only input is not usable content for any discussion deck',async()=>{
  for(const template of catalog.list().templates){
    const {id}=template
    const full=await catalog.prepare(id,{title:'试点复核'},'full')
    const key=full.sections.slice(1).find(x=>x.fields.length).fields[0].key
    for(const value of ['待补','暂无','待核实。','待填写','TBD','N/A','…']){
      await assert.rejects(catalog.prepare(id,{title:'试点复核',[key]:value},'discussion'),/正文/)
    }
  }
})

test('Chart context survives normalization and cannot spill into the footer',()=>{
 const chart={type:'chart-with-insights',title:'本期对比',chart:{kind:'bar',x:['一','二'],series:[{name:'人数',values:[1,2]}]},insights:['第二组多一人']}
 const body='统计范围按照原件记录。'
 assert.equal(check({...chart,body}).slides[0].body,body)
 assert.throws(()=>check({...chart,body:'甲'.repeat(53)}),/52/)
 assert.throws(()=>check({...chart,body:'甲\n乙'}),/单行/)
})

test('leadership slides keep context, business result and selectable native layouts',()=>{
  const body='客户提交批量订单后才获知可用资源不足，开通受阻。'
  const table={type:'table',title:'将容量检查提前到选配阶段',body,columns:['阶段','变化'],rows:[['选配','确认可用量'],['下单','按可用量调整']],note:'客户可在下单前调整配置。'}
  for(const layout of ['comparison','timeline','ledger','matrix','evidence']){
    assert.deepEqual(check({...table,layout}).slides[0],{...table,layout})
  }
  assert.throws(()=>check({...table,layout:'invalid'}),/layout/)
  assert.throws(()=>check({...table,body:'长'.repeat(91)}),/body/)
  const flow={type:'flow',title:table.title,body,steps:[{actor:'销售',action:'按客户申请的桌面数量和磁盘规格确认现有资源能否满足订单需求'},{actor:'运维',action:'核对扩容对象'}],exception:table.note}
  assert.deepEqual(check(flow).slides[0],flow)
})
