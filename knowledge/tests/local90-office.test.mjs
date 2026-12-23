import assert from 'node:assert/strict'
import { test } from 'node:test'
import { unzipSync, zipSync } from 'fflate'
import XlsxPopulate from 'xlsx-populate'
import { applyLocal, inspectLocal } from '../src/ding-local.ts'

const signal=new AbortController().signal
const main='http://schemas.openxmlformats.org/'
const rel=main+'officeDocument/2006/relationships'
const picture=Buffer.from([0,1,2,3,255,128])
const make=entries=>Buffer.from(zipSync(Object.fromEntries(Object.entries({
  '[Content_Types].xml':'<Types/>','_rels/.rels':'<Relationships/>',
  'media/image.png':picture,...entries
}).map(([n,v])=>[n,Buffer.from(v)]))))
const read=(b,k)=>Buffer.from(unzipSync(b)[k]).toString()
const edit=(id,before,after)=>({id,before,after})
function unchanged(before,after,changed){
  const x=unzipSync(before),y=unzipSync(after)
  assert.deepEqual(Object.keys(x).sort(),Object.keys(y).sort())
  for(const name in x)if(!changed.includes(name))assert.deepEqual(y[name],x[name],name)
}
const word=(extras={})=>make({
  'word/document.xml':'\uFEFF<?xml version="1.0" encoding="UTF-8"?>\r\n'+
    '<w:document xmlns:w="'+main+'wordprocessingml/2006/main"><w:body>'+
    '<w:p><w:r><w:t>🧾标题</w:t></w:r></w:p>\r\n'+
    '<w:p><w:r><w:t>已有 &amp; </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>原文</w:t></w:r><w:r><w:t>不变</w:t></w:r></w:p>'+
    '<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>隐藏内容</w:t></w:r></w:p>'+
    '<w:p><w:r><w:t>原文</w:t></w:r></w:p></w:body></w:document>',
  'word/footer1.xml':'<footer>不动</footer>',...extras
})
test('Word 修改跨样式段落，保留原件、相同文字、图片、页脚和其他文本格式',async()=>{
  const b=word(),original=Buffer.from(b)
  const {targets}=await inspectLocal('新稿.DOCX',b,signal)
  assert.deepEqual(targets.map(t=>t.before),['🧾标题','已有 & 原文不变','原文'])
  assert.match(targets[1].location,/第 2 段/u)
  assert.match(targets[1].context,/标题/u)
  const out=await applyLocal('新稿.docx',b,[edit(targets[1].id,targets[1].before,'已有 & 安全<改稿>不变')],signal)
  assert.deepEqual(b,original)
  unchanged(b,out,['word/document.xml'])
  assert.equal(read(out,'word/document.xml'),read(b,'word/document.xml').replace('原文','安全&lt;改稿&gt;'))
})
const slide=(label,show='1')=>'<p:sld xmlns:p="'+main+'presentationml/2006/main" xmlns:a="'+main+'drawingml/2006/main" show="'+show+'"><p:cSld><p:spTree>'+
  '<p:sp><p:nvSpPr><p:cNvPr id="4" name="标题"/></p:nvSpPr><p:txBody><a:p><a:r><a:t>'+label+'</a:t></a:r></a:p></p:txBody></p:sp>'+
  '<p:sp><p:nvSpPr><p:cNvPr id="5" hidden="1" name="隐藏框"/></p:nvSpPr><p:txBody><a:p><a:r><a:t>隐藏文字</a:t></a:r></a:p></p:txBody></p:sp>'+
  '</p:spTree></p:cSld></p:sld>'
test('PPT 按实际放映顺序定位对象，跳过隐藏页和隐藏对象，不动备注',async()=>{
  const b=make({
    'ppt/presentation.xml':'<p:presentation xmlns:p="'+main+'presentationml/2006/main" xmlns:r="'+rel+'"><p:sldIdLst>'+
      [3,2,1].map(i=>'<p:sldId id="'+(256+i)+'" r:id="rId'+i+'"/>').join('')+'</p:sldIdLst></p:presentation>',
    'ppt/_rels/presentation.xml.rels':'<Relationships>'+[1,2,3].map(i=>'<Relationship Id="rId'+i+'" Target="slides/slide'+i+'.xml"/>').join('')+'</Relationships>',
    'ppt/slides/slide1.xml':slide('第三页'),'ppt/slides/slide2.xml':slide('不显示','0'),
    'ppt/slides/slide3.xml':slide('第一页'),'ppt/notesSlides/notesSlide1.xml':'<notes>不改</notes>'
  })
  const {targets}=await inspectLocal('稿件.pptx',b,signal)
  assert.deepEqual(targets.map(t=>t.before),['第一页','第三页'])
  assert.match(targets[1].location,/第 3 页 · 标题/u)
  const out=await applyLocal('稿件.pptx',b,[edit(targets[0].id,'第一页','新的第一页')],signal)
  unchanged(b,out,['ppt/slides/slide3.xml'])
  assert.equal(read(out,'ppt/slides/slide3.xml'),slide('新的第一页'))
})

async function workbook(){
  const book=await XlsxPopulate.fromBlankAsync(),sheet=book.addSheet('服务清单')
  book.sheet(0).cell('A1').value('待填写')
  sheet.cell('A1').value('序号')
  sheet.cell('D2').value('本周成果')
  sheet.cell('E2').value('后续进展')
  for(let i=12;i<=20;i++)sheet.cell('B'+i).value('项目'+i)
  sheet.cell('D12').value('待填写').style('bold',true)
  sheet.cell('E13').value('现有文本')
  sheet.cell('E14').style('italic',true)
  sheet.cell('G12').formula('1+2')
  sheet.range('B4:D5').merged(true)
  sheet.cell('B4').value('合并标题')
  sheet.cell('C8').value('隐藏行')
  sheet.row(8).hidden(true)
  sheet.cell('F9').value('隐藏列')
  sheet.column('F').hidden(true)
  book.addSheet('隐藏表').hidden(true)
  return book.outputAsync()
}
test('Excel 在第二张表按定位改 18 格，保留样式、同值、公式及其他工作表并独立回读',async()=>{
  const b=await workbook(), {targets}=await inspectLocal('服务.xlsx',b,signal)
  const list=targets.filter(t=>/^服务清单![DE](1[2-9]|20)$/u.test(t.id))
  assert.equal(list.length,18)
  assert.equal(list[0].label,'本周成果')
  assert.match(list[0].context,/项目12/u)
  assert.doesNotMatch(JSON.stringify(targets),/隐藏行|隐藏列|隐藏表/u)
  const changes=list.map(({id,before},i)=>edit(id,before,i===0?'=1+2':'服务内容'+i+'<&>'))
  const out=await applyLocal('服务.xlsx',b,changes.reverse(),signal)
  unchanged(b,out,['xl/worksheets/sheet2.xml'])
  const copy=await XlsxPopulate.fromDataAsync(out),s=copy.sheet(1)
  for(const {id,after} of changes)assert.equal(s.cell(id.split('!')[1]).value(),after)
  assert.equal(s.cell('D12').formula(),undefined)
  assert.equal(s.cell('G12').formula(),'1+2')
  assert.equal(s.cell('D12').style('bold'),true)
  assert.equal(s.cell('E14').style('italic'),true)
  assert.equal(copy.sheet(0).cell('A1').value(),'待填写')
})
test('Excel 缺失行和空格按坐标有序插入，保留合并锚点并禁止改公式、隐藏数据和合并非锚位置',async()=>{
  const b=await workbook()
  const out=await applyLocal('表.xlsx',b,[edit('服务清单!D7','','后'),edit('服务清单!B7','','前'),edit('服务清单!B4','合并标题','新标题')],signal)
  const s=(await XlsxPopulate.fromDataAsync(out)).sheet(1)
  assert.equal(s.cell('D7').value(),'后')
  assert.equal(s.cell('B7').value(),'前')
  assert.equal(s.cell('B4').value(),'新标题')
  for(const [id,old] of [['服务清单!C5',''],['服务清单!G12',''],['服务清单!C8','隐藏行'],['服务清单!F9','隐藏列'],['隐藏表!A1',''],['服务清单!A9999999','']]) {
    await assert.rejects(applyLocal('表.xlsx',b,[edit(id,old,'禁止')],signal))
  }
})
test('拒绝旧值不一致、重复位置、危险 XML、取消和超出展开限制的包体',async()=>{
  const b=word(),x=edit('word:p4','原文','新内容')
  await assert.rejects(applyLocal('文档.docx',b,[{...x,before:'过期'}],signal),/原文已变化/u)
  await assert.rejects(applyLocal('文档.docx',b,[x,x],signal),/重复/u)
  await assert.rejects(inspectLocal('文档.docx',word({'docProps/a.xml':'<!DOCTYPE a><a/>'}),signal),/XML/u)
  await assert.rejects(inspectLocal('文档.docx',b,AbortSignal.abort()),{name:'AbortError'})
  const bomb=Buffer.from(b)
  const p=bomb.indexOf(Buffer.from([80,75,1,2]))
  bomb.writeUInt32LE(100*1024*1024,p+24)
  await assert.rejects(inspectLocal('文档.docx',bomb,signal))
})
test('超大稀疏工作表标明部分读取，第二张表依旧可写且受保护工作表不可改',async()=>{
  const book=await XlsxPopulate.fromBlankAsync()
  book.sheet(0).cell('XFD1048576').value('另一个原文')
  book.addSheet('目标').cell('E20').value('目标原文')
  const b=await book.outputAsync()
  const {targets,partial}=await inspectLocal('范围.xlsx',b,signal)
  assert.equal(partial,true)
  assert.equal(targets.find(t=>t.id==='目标!E20').before,'目标原文')
  const change=edit('目标!E20','目标原文','新文')
  const out=await applyLocal('范围.xlsx',b,[change],signal)
  unchanged(b,out,['xl/worksheets/sheet2.xml'])
  const files=unzipSync(b),path='xl/worksheets/sheet2.xml'
  files[path]=Buffer.from(read(b,path).replace('</sheetData>','</sheetData><sheetProtection sheet="1"/>'))
  await assert.rejects(applyLocal('范围.xlsx',Buffer.from(zipSync(files)),[change],signal),/受保护/u)
})

test('Excel 数组公式覆盖的空格不可改，含自闭合空行的工作表批量写入可回读',async()=>{
  const book=await XlsxPopulate.fromBlankAsync()
  const b=await book.outputAsync()
  const files=unzipSync(b),path='xl/worksheets/sheet1.xml'
  files[path]=Buffer.from('<worksheet xmlns="'+main+'spreadsheetml/2006/main"><dimension ref="A1:A3"/>'+
    '<sheetData><row r="1"><c r="A1"><f t="array" ref="A1:B2">COLUMN(A1:B2)</f><v>1</v></c></row>'+
    '<row r="3"/></sheetData></worksheet>')
  const original=Buffer.from(zipSync(files))
  await assert.rejects(applyLocal('保护.xlsx',original,[edit('Sheet1!B2','','禁止')],signal),/受保护/u)
  const out=await applyLocal('保护.xlsx',original,[edit('Sheet1!C3','','<A>'),edit('Sheet1!B3','','文本')],signal)
  const xml=read(out,path)
  assert.match(xml,/dimension ref="A1:C3"/u)
  assert.match(xml,/<row r="3"><c r="B3".*<c r="C3"/u)
  assert.match(xml,/ref="A1:B2">COLUMN\(A1:B2\)/u)
})
