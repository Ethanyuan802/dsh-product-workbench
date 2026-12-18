import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {reviewScenarios} from '../src/quality-scenarios.ts'
import {inspectFile,reviewFiles} from '../src/quality-files.ts'
import {readInput} from '../src/runtime.ts'
import {checkRatios} from '../src/fact-check.ts'
import {loadPresentationCatalog} from '../src/presentation-catalog.ts'
import {fileURLToPath} from 'node:url'
const signal=new AbortController().signal
const Zip=createRequire(import.meta.resolve('xlsx-populate'))('jszip')
const zip=async files=>{
  const z=new Zip()
  for(const [k,v] of Object.entries(files))z.file(k,v)
  return z.generateAsync({type:'nodebuffer'})
}
test('05,07: joined legacy phrase and a conflicting native chart remain locatable',async()=>{
  const make=async v=>inspectFile({path:v+'.pptx'},await zip({
    'ppt/slides/slide1.xml':'<sld><chart xmlns:r="r" r:id="G"/>'+['能力','发现重复退','能力（续）','款两次'].map(s=>'<p><t>'+s+'</t></p>').join('')+'</sld>',
    'ppt/slides/_rels/slide1.xml.rels':'<Relationships><Relationship Id="G" Target="../charts/chart2.xml"/></Relationships>',
    'ppt/charts/chart2.xml':'<chart xmlns:r="r"><ser><tx><v>用时</v></tx><cat><pt idx="0"><v>甲店</v></pt></cat><val><f>Sheet1!$B$2</f><pt idx="0"><v>'+v+'</v></pt></val></ser><externalData r:id="B"/></chart>',
    'ppt/charts/_rels/chart2.xml.rels':'<Relationships><Relationship Id="B" Target="../embeddings/data.xlsx"/></Relationships>',
    'ppt/embeddings/data.xlsx':await zip({'xl/worksheets/Sheet1.xml':'<worksheet><row r="2"><c r="B2"><v>90</v></c></row></worksheet>'}),
  }),signal)
  const pair=reviewFiles([await make(90),await make(190)],['重复退款','190'],true)
  assert.equal(pair.hitCount,3)
  assert.equal(pair.comparison.total,1)
  assert.match(pair.comparison.changes[0].after,/甲店.*190.*不符.*B2.*90/)
  assert.equal(pair.checks.length,1)
  assert.equal(pair.hits[1].canSelect,false)
})
test('06: stale selections reject before or during actual read',async()=>{
  let version='a',reads=0
  const ctx={workingDirectory:{ensure:()=>'/tmp'},fs:{resolve:x=>x,contains:()=>true,lstat:()=>({type:'file',version}),stat:()=>({type:'file'}),readBytes:()=>{reads++;version='b';return Buffer.from('x')}}}
  for(const expected of ['old','a'])await assert.rejects(readInput(ctx,{agent:{},signal},'x.docx',{maxFileBytes:50},expected),/重新确认/)
  assert.equal(reads,1)
})
test('08: archive and PDF stay read-only, scope includes three active conflicts',()=>{
  const sources=['扩大试点至八家门店','新增门店试点','扩围到八家门店','门店历史','门店签章'].map((text,i)=>({path:'文件'+i+(i===4?'.pdf':'.docx'),version:'v',archived:i===3,positions:[{location:'第1段',text,readonly:i===4}]}))
  const r=reviewFiles(sources,[],false,0,'暂缓扩围，保留两家门店试点')
  assert.equal(r.hits.filter(x=>x.canSelect).length,3)
  assert.equal(r.impacts.filter(x=>x.review==='只读对照').length,2)
})
test('17: punctuation normalizes, outcome and wording changes remain open',()=>{
  const status=observed=>reviewScenarios({kind:'acceptance',checks:[{id:'D1',expected:'退款只到账一次'}],records:[{id:'D1',ref:'TR-11',environment:'预生产环境',observed}]}).results[0].status
  assert.equal(status('退款只到账一次。'),'记录相符')
  assert.equal(status('退款只到账两次'),'记录不符')
  assert.equal(status('已到账一次'),'文字差异待复核')
})
test('18: explicit denominators and baselines without filling unknown quantities',()=>{
  const r=checkRatios('共抽查200笔，发现2笔重复退款，重复退款率为10%。用时从120分钟降至90分钟，降幅为50%。')
  assert.equal(r.length,2)
  assert.match(r[0],/1%/)
  assert.match(r[1],/25%/)
  assert.deepEqual(checkRatios('2/200=1%。从220分钟降至170分钟，降幅22.7%。预计下降50%。'),[])
  assert.match(checkRatios('1/0=10%')[0],/零/)
})
test('28: scenario preview and generation share placeholder filtering',async()=>{
  const catalog=await loadPresentationCatalog(fileURLToPath(new URL('../assets/',import.meta.url)),2e7)
  const x=await catalog.prepare('product-progress-roadmap',{title:'试点',current_capability:'待核实',background_conclusion:'建议推迟新增门店'},'discussion')
  assert.equal(x.slots.filter(s=>Object.values(s).some(Boolean)).length,2)
  assert.ok(x.sections.some(s=>s.missing.includes('current_capability')))
})
test('Named business IDs carry local meaning and opposite change directions are not equal',()=>{
 const pair=['换载扫码','发票模板'].map((x,i)=>({path:'文件'+i+'.docx',version:'v',positions:[{location:'第1行',text:'CC-48'},{location:'第2行',text:x}]}))
 const r=reviewFiles(pair,['CC-48'],false,0,'暂缓新增线路')
 assert.equal(r.conflictCount,1)
 assert.match(r.impacts[0].review,/换载扫码/)
 assert.match(checkRatios('人均核对用时从36分钟降至24分钟，增幅为33.3%。')[0],/方向矛盾/)
 assert.equal(checkRatios('120降至90，降幅为50%。').length,1)
})
test('Revoked and missing records do not count as release or progress evidence',()=>{
 const weekly={kind:'weekly',start:'2026-12-14',end:'2026-12-20',asOf:'2026-12-16'}
 for(const ref of ['决议14 已作废','决议14 已撤回','无依据','决议14 被驳回']){
   const r=reviewScenarios({kind:'acceptance',stage:'release',checks:[{id:'D1',expected:'到账一次'}],gates:{范围:ref,测试:'TR-002',物料审核:'审批单54'}})
   assert.deepEqual(r.gaps,['范围'])
   assert.equal(reviewScenarios({...weekly,items:[{date:'2026-12-15',own:true,confirmed:true,ref,text:'完成上线'}]}).included.length,0)
 }
})
test('Numeric text survives a round trip through the spreadsheet editor',async()=>{
 const {renderExcelWorkbookFromTemplate}=await import('../src/excel-generate.ts')
 const {applyXlsxOperations}=await import('../src/xlsx.ts')
 const {buffer}=await renderExcelWorkbookFromTemplate({templateId:'pm-requirements-v1',fields:{productName:'测试',owner:'QA',dataNote:'合成'},tables:{requirementRows:[{id:'6230',requirement:'验证',scenario:'试点',priority:'P0',acceptanceCriteria:'只写一次',result:'待验收'}]}})
 const res=await applyXlsxOperations(buffer,[{type:'xlsx.setCells',sheet:'需求与验收',cells:{G5:'通过'}}])
 const xml=await (await Zip.loadAsync(res.buffer)).file('xl/worksheets/sheet1.xml').async('string')
 assert.match(xml,/<c [^>]*r="A5"[^>]*t="s"/)
})
test('Duration, decimal bases and percentage points use compatible units and the right direction',()=>{
  for(const [text,result] of [
    ['登记用时由15分钟缩短到9分钟，降幅60%。',/40%/],
    ['耗时从2小时压缩至90分钟，缩短40%。',/25%/],
    ['处理时间由0.5秒降低至250毫秒，降幅25%。',/50%/],
    ['转化率从25%提高至35%，提高40个百分点。',/10 个百分点/],
    ['排队时长从20分钟延长至30分钟，降幅50%。',/方向矛盾/],
    ['从20台提高到30人，增幅50%。',/单位不同/],
  ])assert.match(checkRatios(text).join('|'),result)
  for(const text of ['登记用时由15分钟缩短到9分钟，降幅40%。','转化率从25%提高至35%，提高10个百分点。','转化率从25%提高至35%，增幅40%。','人均用时从2分钟降至60秒，减少50%。'])assert.deepEqual(checkRatios(text),[])
})
test('Review distinguishes a retained sub-clause from a conflicting expansion',()=>{
 const r=reviewFiles([{path:'a.docx',version:'x',positions:['晚间场应保留两个场馆。','下周新增两座场馆。','不同意保留两个场馆。'].map((text,i)=>({text,location:String(i)}))}],['场馆'],false,0,'暂停新增场馆，保留两个场馆。')
 assert.doesNotMatch(r.impacts[0].review,/冲突/)
 for(const hit of r.impacts.slice(1))assert.match(hit.review,/冲突/)
})
test('Chart narrative must distinguish a smaller spread from parallel declines',async()=>{
 const {reviewContent}=await import('../src/quality.ts')
 const test=(title,series)=>reviewContent('deck',{slides:[{type:'chart-with-insights',title,chart:{x:['一','二','三'],series:series.map(values=>({values}))}}]})
 assert.match(test('差距缩小',[[12,8,4],[12.2,8.2,4.2]]).join(''),/极差/)
 assert.deepEqual(test('差距缩小',[[12,8,4],[12.2,8.2,4.1]]),[])
 assert.match(test('持续下降',[[8,9,5]]).join(''),/并未逐期/)
})
