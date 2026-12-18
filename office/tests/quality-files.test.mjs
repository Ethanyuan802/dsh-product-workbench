import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import X from 'xlsx-populate'
import { applyXlsxOperations } from '../src/xlsx.ts'
import { inspectFile, reviewFiles, revisionSummary, registerQualityTools } from '../src/quality-files.ts'

const Zip=createRequire(import.meta.resolve('xlsx-populate'))('jszip')
const signal=new AbortController().signal
const read=(path,bytes,archived=false)=>inspectFile({path,archived},bytes,signal)
async function office(path,xml){
  const zip=new Zip()
  for(const [key,value] of Object.entries(xml))zip.file(key,value)
  return read(path,await zip.generateAsync({type:'nodebuffer'}))
}
const paragraphs=lines=>lines.map(s=>'<p><r><t>'+s+'</t></r></p>').join('')
const doc=(name,lines)=>office(name,{'word/document.xml':'<document><body>'+paragraphs(lines)+'</body></document>'})
async function sheet(){
  const book=await X.fromBlankAsync()
  const page=book.sheet(0).name('排期')
  page.cell('A5').value('本人手改内容')
  page.cell('B6').value('保留期限待定')
  page.cell('C6').value('R2')
  page.cell('A7').value('Q4')
  page.cell('B7').value('每点单价')
  return book.outputAsync()
}
test('D09 D10 P20: scoped identifiers, read-only references and archive exclusion',async()=>{
  const original=await sheet()
  const planning=await read('当前.xlsx',original),prd=await doc('需求.docx',['R2','去重','Q4','必填字段','保留期限待定'])
  const weekly=await doc('周报.docx',['Q4','入口版本','保留期限待定'])
  weekly.archived=true
  const report=reviewFiles([planning,prd,weekly],['保留期限'])
  assert.deepEqual(report.conflicts.map(c=>c.id),['R2','Q4'])
  assert.deepEqual(report.conflicts[1].entries.map(e=>e.meaning),['每点单价','必填字段','入口版本'])
  assert.deepEqual(report.hits.map(hit=>hit.canSelect),[true,true,false])
  assert.equal(report.hits[0].location,'排期!B6')
  assert.equal(report.files[0].version.length,64)
  assert.throws(()=>reviewFiles([planning,weekly],[],true),/同格式/)
  assert.equal(weekly.positions[2].text,'保留期限待定')
  const {buffer}=await applyXlsxOperations(original,[{type:'xlsx.setCells',sheet:'排期',cells:{B6:'保留期限7天'}}])
  const latest=await read('新排期.xlsx',buffer)
  assert.deepEqual(reviewFiles([latest,prd,weekly],['保留期限']).hits.map(r=>r.text),['保留期限7天','保留期限待定','保留期限待定'])
  assert.equal(latest.positions.find(p=>p.location==='排期!B7').text,'每点单价')
})
test('P19: current hand-edited baseline is preserved; receipt lists only the second change',async()=>{
  const original=await sheet(),op={type:'xlsx.setCells',sheet:'排期',cells:{B6:'保留期限7天'}}
  const {buffer}=await applyXlsxOperations(original,[op])
  const before=await read('手改稿.xlsx',original),after=await read('修订稿.xlsx',buffer)
  const r=reviewFiles([before,after],[],true)
  assert.equal(r.comparison.total,1)
  assert.deepEqual(r.comparison.changes,[{location:'排期!B6',before:'保留期限待定',after:'保留期限7天'}])
  assert.equal(after.positions.find(p=>p.location==='排期!A5').text,'本人手改内容')
  assert.equal(before.positions.find(p=>p.location==='排期!B6').text,'保留期限待定')
  const notes=await revisionSummary(original,'手改稿.xlsx',[op],signal,buffer)
  assert.match(notes.join(' '),/手改稿.xlsx.*SHA-256.*排期!B6.*待定.*7天/)
  assert.doesNotMatch(notes.join(' '),/本人手改内容/)
  const oldDoc=await doc('v1.docx',['首段','保留原文','结尾'])
  const newDoc=await doc('v2.docx',['首段','新增内容','保留原文','结尾'])
  assert.equal(reviewFiles([oldDoc,newDoc],[],true).comparison.total,1)
})
test('W17: slide order follows the presentation relationship; notes never count as body text',async()=>{
  const ppt=await office('定价.pptx',{
    'ppt/presentation.xml':'<presentation xmlns:r="r"><sldIdLst><sldId r:id="rId2"/><sldId r:id="rId1"/></sldIdLst></presentation>',
    'ppt/_rels/presentation.xml.rels':'<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>',
    'ppt/slides/slide1.xml':'<slide>'+paragraphs(['说明'])+'</slide>',
    'ppt/slides/slide2.xml':'<slide>'+paragraphs(['互斥用量择一测算，不合计'])+'</slide>',
    'ppt/slides/_rels/slide1.xml.rels':'<Relationships><Relationship Id="n" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
    'ppt/notesSlides/notesSlide1.xml':'<notes>'+paragraphs(['互斥用量草稿'])+'</notes>',
  })
  const hits=reviewFiles([ppt],['互斥']).hits
  assert.deepEqual(hits.map(h=>h.location),['第1页·正文第1段','第2页·备注第1段'])
  assert.equal(hits[1].canSelect,false)
})
test('Review tools reject unselected paths, malformed formats and incomplete rules',async()=>{
  const tools={}
  registerQualityTools({tools:{register:t=>tools[t.name]=t}}, {maxPayloadBytes:1024})
  assert.deepEqual(Object.keys(tools),['office_review_files','office_review_scenarios'])
  const run=files=>tools.office_review_files.execute({files},{signal})
  await assert.rejects(run([]),/请选择/)
  await assert.rejects(run([{path:'a.docx'},{path:'a.docx'}]),/未重复/)
  await assert.rejects(run([{path:'a.txt'}]),/Office 文件路径/)
  await assert.rejects(read('a.pptx',Buffer.from('broken')),/无法读取/)
  const r=await tools.office_review_scenarios.execute({spec:{kind:'usage',modes:[{id:'A'}]}})
  assert.equal(r.modes[0].points,null)
})

test('P19: moving identical text to notes or another slide is a visible revision', async()=>{
  const snap=await doc('stub.docx',['三项验收已通过'])
  const slide=(page,part)=>({...snap,path:part+page+'.pptx',positions:[{text:'三项验收已通过',slide:page,location:'第'+page+'页·'+part+'第1段'}]})
  for(const after of [slide(1,'备注'),slide(2,'正文')]){
    const diff=reviewFiles([slide(1,'正文'),after],[],true).comparison
    assert.equal(diff.total,1)
    assert.equal(diff.changes[0].location,'第1页·正文第1段 → '+after.positions[0].location)
  }
})
