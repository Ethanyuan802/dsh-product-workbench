import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { resolve, join, extname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { extract } from '../src/extract.ts'
import { KnowledgeStore } from '../src/store.ts'
import { registerKnowledgeTools } from '../src/tools.ts'
import { versionTag, sourceMarkers, sourceWindowMatches, sourceWindowPayload, sourceReceipt } from '../src/citation.ts'
import { TYPERT } from '../src/typert.host.js'
import remote from '../src/typert.remote-client.js'

const require = createRequire(import.meta.url)
const JSZip = require(require.resolve('jszip', { paths: [require.resolve('xlsx-populate')] }))
const signal = new AbortController().signal
const fixtures = fileURLToPath(new URL('fixtures/', import.meta.url))
function library(t) {
  const directory = mkdtempSync(join(process.env.KNOWLEDGE_TEST_TMP || tmpdir(), 'test-knowledge-'))
  const db = new KnowledgeStore(directory, 100, 10)
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }) })
  const put = (name, lines, folder = null) => db.put(name, Buffer.from(lines.join('\n')), folder, { lines, issue: null }).document
  return { db, put, directory }
}

async function workbook(explicit = '', mac = false) {
  const zip = new JSZip()
  zip.file('xl/workbook.xml', '<workbook xmlns:r="rels"><workbookPr date1904="' + Number(mac) + '"/><sheets><sheet name="华东区" sheetId="1" r:id="rId9"/><sheet name="华北区" sheetId="2" r:id="rId7"/></sheets></workbook>')
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId9" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId7" Target="worksheets/sheet1.xml"/></Relationships>')
  zip.file('xl/styles.xml', '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="14"/></cellXfs></styleSheet>')
  zip.file('xl/sharedStrings.xml', '<sst><si><t>&#35797;&#x70b9; &amp;#20013; &#x1F680;</t></si></sst>')
  for (const sheet of [1, 2]) zip.file('xl/worksheets/sheet' + sheet + '.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>已验收</t></is></c><c r="C1" t="inlineStr"><is><t>已退回</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>产品' + sheet + '</t></is></c>' + explicit + '<c r="C2"><v>30</v></c><c r="D2"><f>SUM(B2:C2)</f></c><c r="E2"><f>1-1</f><v>0</v></c></row><row r="5"><c r="F5" s="1"><v>46357</v></c><c r="G5"><v>46357</v></c><c r="H5" s="2"><v>1</v></c></row></sheetData></worksheet>')
  return zip.generateAsync({ type: 'nodebuffer' })
}

test('Z01–05 Chinese references decode once, coordinates, sheet relationships, dates and formula caches', async t => {
  const { db } = library(t)
  const bytes = await workbook()
  const result = await extract('.xlsx', bytes, signal)
  assert.equal(result.issue, null)
  assert.deepEqual(result, await extract('.xlsx', await workbook('<c r="B2"/>'), signal))
  assert.match(result.lines[0], /华东区.*试点 &#20013; 🚀/)
  assert.match(result.lines[1], /A2=产品2\t\tC2=30\tD2=待计算 \[=SUM\(B2:C2\)\]\tE2=0（缓存值）/)
  assert.match(result.lines[2], /F5=2026-12-01（原值 46357）\tG5=46357\tH5=1900-01-01/)
  assert.match((await extract('.xlsx', await workbook('', true), signal)).lines[2], /H5=1904-01-02/)
  db.put('甲.xlsx', bytes, null, result)
  const hits = db.search('已退回', null, 10)
  assert.equal(hits.length, 2)
  assert.match(hits[0].snippet, /华东区/)
  assert.match(hits[1].snippet, /华北区/)
  assert.match(db.search('2026-12-01', null, 10)[0].snippet, /F5=2026-12-01/)
})

test('Z01 startup migration, unsupported XML and failed rebuild preserve a previously working index', async t => {
  const { db, directory } = library(t)
  const bytes = await workbook()
  const old = db.put('排期.xlsx', bytes, null, { lines: ['旧索引'], issue: null }).document
  const bad = db.put('老表.xlsx', Buffer.from('broken'), null, { lines: ['保留原文'], issue: null }).document
  const sql = new DatabaseSync(join(directory, 'knowledge.sqlite'))
  sql.exec('DELETE FROM knowledge_extraction')
  sql.close()
  assert.equal(await db.refreshLegacyOffice(signal), 1)
  assert.equal(db.search('试点', null, 10)[0].documentId, old.documentId)
  assert.equal(db.search('保留原文', null, 10)[0].documentId, bad.documentId)
  assert.equal(db.search('旧索引', null, 10).length, 0)
  assert.deepEqual(Buffer.from(db.source(old.documentId).bytes), bytes)
  const invalid = new JSZip()
  invalid.file('xl/worksheets/sheet1.xml', '<!DOCTYPE foo><foo/>')
  assert.equal((await extract('.xlsx', await invalid.generateAsync({ type: 'nodebuffer' }), signal)).issue, 'invalid-format')
})

test('Z06–07 actual presentation order, speaker-only matches and body filter', async t => {
  const { db } = library(t)
  const zip = new JSZip()
  zip.file('ppt/presentation.xml', '<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId r:id="r2" id="1"/><p:sldId r:id="r1" id="2"/></p:sldIdLst></p:presentation>')
  zip.file('ppt/_rels/presentation.xml.rels', '<Relationships><Relationship Id="r1" Target="slides/slide1.xml"/><Relationship Id="r2" Target="slides/slide2.xml"/></Relationships>')
  zip.file('ppt/slides/_rels/slide2.xml.rels', '<Relationships><Relationship Id="note" Target="../notesSlides/notesSlide7.xml"/></Relationships>')
  zip.file('ppt/slides/slide2.xml', '<sld><p><t>开场</t></p></sld>')
  zip.file('ppt/slides/slide1.xml', '<sld><p><t>谢谢</t></p></sld>')
  zip.file('ppt/notesSlides/notesSlide7.xml', '<notes><p><t>演讲独有</t></p></notes>')
  const bytes = await zip.generateAsync({ type: 'nodebuffer' })
  const result = await extract('.pptx', bytes, signal)
  assert.deepEqual(result.lines, ['【第1页·正文】开场','【第1页·备注】演讲独有','【第2页·正文】谢谢'])
  db.put('演示.pptx', bytes, null, result)
  assert.equal(db.search('演讲独有', null, 5)[0].sourceKind, 'notes')
  assert.deepEqual(db.search('演讲独有', null, 5, 0, false), [])
})

test('Z08–13 line offsets, adjacent lines, distinct locations, file names, questions and 33 terms', t => {
  const { db, put } = library(t)
  const search = q => db.search(q, undefined, 12)
  const long = '中'.repeat(11999) + '🚀' + '甲'.repeat(300) + '红色尾标'
  const doc = put('长文.txt', [long])
  const hit = search('红色尾标')[0]
  const first = db.excerpt(doc.documentId, 1, 40)
  assert.equal(first.nextLine, 1)
  assert.equal(first.nextOffset, 11999)
  assert.equal(first.lines[0] + db.excerpt(doc.documentId, first.nextLine, 40, first.nextOffset).lines[0], long)
  assert.ok(db.excerpt(doc.documentId, hit.startLine, 40, hit.startOffset).lines[0].includes('红色尾标'))
  put('组合.md', ['项目青松' + '春'.repeat(620), '次月交付华南分部'])
  const combined = search('青松 华南分部')[0]
  assert.equal(combined.startLine, 1)
  assert.equal(combined.endLine, 2)
  assert.match(combined.snippet, /青松.*\n.*华南分部/)
  put('单点.md', ['上'.repeat(551) + '融资计划' + '下'.repeat(390)])
  assert.equal(search('融资计划').length, 1)
  put('重复.md', ['融资计划', '融资计划'])
  assert.equal(search('融资计划').length, 3)
  put('小微试点招募.md', ['回收容器后保留结果七天'])
  for (const name of ['小微试点招募.md','小微试点招募']) assert.equal(search(name)[0].sourceKind, 'filename')
  const loose = search('回收容器后保留结果几天')[0]
  assert.equal(loose.omittedTerms, '几天')
  assert.match(loose.snippet, /七天/)
  assert.deepEqual(db.search('回收容器后保留结果几天', null, 10, 0, true, 'rank', false), [])
  const terms = Array.from({ length: 32 }, (_, i) => 'term' + i).join(' ')
  put('缺地区.md', [terms])
  put('有地区.md', [terms + ' 深圳'])
  assert.deepEqual(search(terms + ' 深圳').map(h => h.fileName), ['有地区.md'])
})

test('Z24 Z27 Q14 deduping across collections, 13-result pagination and moving the last row', t => {
  const { db, put } = library(t)
  const a = db.createCollection('甲').collectionId
  const b = db.createCollection('乙').collectionId
  for (let i = 0; i < 21; i++) put('甲' + i + '.txt', ['关键词' + i], a)
  const duplicate = db.put('重名.txt', Buffer.from('关键词1'), b, { lines: ['关键词1'], issue: null })
  assert.ok(duplicate.deduped)
  assert.equal(duplicate.document.collectionId, a)
  assert.equal(duplicate.document.fileName, '甲1.txt')
  for (const sort of ['rank', 'name']) {
    const pages = [...db.search('关键词', a, 12, 0, true, sort), ...db.search('关键词', a, 12, 12, true, sort)]
    assert.equal(new Set(pages.map(h => h.documentId)).size, 21)
  }
  db.moveDocument(db.list(a, 20, 20).documents[0].documentId, b)
  assert.equal(db.list(a, 0, 20).documents.length, 20)
  assert.equal(db.list(a, 20, 20).documents.length, 0)
  assert.equal(db.search('关键词', b, 12).length, 1)
})

test('Q06 Q07 immutable source identity and replacement rollback, RC5 host/client codecs round trip', t => {
  const { db, put } = library(t)
  const { documentId } = put('甲.txt', ['相同首行', '原文'])
  const old = db.excerpt(documentId, 1, 1)
  const receipt = sourceReceipt({ ...old, tool: 'knowledge_document_get', version: 2, kind: 'workbench-knowledge-source',
    sourceDigest: createHash('sha256').update(sourceWindowPayload(old)).digest('hex') })
  assert.ok(sourceWindowMatches(old, receipt))
  assert.throws(() => db.replace(documentId, db.version(documentId), '乙.txt', Buffer.from('bad'), { issue: 'invalid-format', lines: [] }))
  assert.deepEqual(old, db.excerpt(documentId, 1, 1))
  for (const name of ['甲.txt', '乙.txt']) {
    db.replace(documentId, db.version(documentId), name, Buffer.from(name + '新文'), { issue: null, lines: ['相同首行','新文'] })
    const changed = db.excerpt(documentId, 1, 1)
    assert.equal(sourceWindowMatches(changed, receipt), false)
    assert.notEqual(sourceWindowPayload(changed), sourceWindowPayload(old))
  }
  assert.equal(db.search('原文', undefined, 10).length, 0)
  for (const [method, parameters, result] of [
    ['documentGet', { documentId, startLine: 1, lineLimit: 1, startOffset: 1 }, db.excerpt(documentId, 1, 1, 1)],
    ['search', { query: '新文', limit: 13, offset: 0, includeNotes: false, sort: 'rank', relaxed: false }, db.search('新文', null, 13)],
  ]) {
    for (const face of [TYPERT.invocations.find(m => m.method === method), remote.methods['productPmKnowledge/' + method]]) {
      assert.deepEqual(face.input({ strict: true }).create().parse(parameters), parameters)
      assert.deepEqual(face.result.create().parse(result), result)
    }
  }
})

test('Q06 Z08 registered model tools carry the same offset, version and source receipt as the reader', async t => {
  const { db, put } = library(t)
  const { documentId } = put('来源.txt', ['甲'.repeat(12300) + '尾标'])
  const tools = new Map()
  const context = { effect(run) { run() }, tools: { register(tool) { tools.set(tool.name, tool) } } }
  registerKnowledgeTools(context, { search: db.search.bind(db), documentGet: db.excerpt.bind(db) }, () => {})
  const hit = (await tools.get('knowledge_search').execute({ query: '尾标' }, { signal }))[0]
  const reader = tools.get('knowledge_document_get')
  const args = { documentId, startLine: 1, startOffset: hit.startOffset }
  const result = await reader.execute(args, { signal })
  const meta = reader.output.presentationMeta(args, result)
  assert.equal(meta.version, 2)
  assert.equal(meta.startOffset, hit.startOffset)
  assert.ok(sourceWindowMatches(result, sourceReceipt(meta)))
  assert.match(result.lines[0], /尾标/)
  assert.equal(sourceReceipt({ ...meta, sourceVersion: '' }), undefined)
})

test('original seven-format fixture search remains compatible', async t => {
  const { db } = library(t)
  for (const file of readdirSync(fixtures).filter(file => file.startsWith('knowledge.'))) {
    const bytes = readFileSync(join(fixtures, file))
    assert.equal(db.put(file, bytes, null, await extract(extname(file), bytes, signal)).document.status, 'indexed', file)
  }
  assert.equal(new Set(db.search('SYNTHETIC-PM-FACT-8841', undefined, 12).map(hit => hit.documentId)).size, 7)
})

const archive = process.env.KNOWLEDGE_AUDIT_ROOT
test('Z01 Z03 Z06 Z07 read-only ten archived files and submitted presentation', { skip: !archive }, async t => {
  const { db } = library(t)
  const files = resolve(archive, 'outputs/工作台客户端答辩材料/实测交付文件')
  assert.ok(existsSync(files))
  const originals = readdirSync(files).filter(name => /\.(docx|xlsx|pptx)$/u.test(name))
  assert.equal(originals.length, 10)
  for (const name of originals) {
    const bytes = readFileSync(join(files, name))
    const result = await extract(extname(name), bytes, signal)
    assert.equal(result.issue, null, name)
    if (name.endsWith('.xlsx')) {
      const text = result.lines.join('\n')
      assert.match(text, /试点/)
      assert.doesNotMatch(text, /&#\d+;/)
      t.diagnostic(name + ' · Chinese characters ' + text.match(/\p{Script=Han}/gu).length)
    }
    db.put(name, bytes, null, result)
  }
  const hits = db.search('试点', null, 100)
  assert.equal(new Set(hits.map(h => h.documentId)).size, 10)
  assert.equal(new Set(hits.filter(h => h.matchKind === 'exact').map(h => h.documentId)).size, 9)
  assert.equal(hits.find(h => h.fileName.includes('计点复核')).matchKind, 'terms')
  assert.ok(db.search('2026-12-01', null, 20).some(hit => hit.fileName.includes('排期') && hit.snippet.includes('F5=2026-12-01')))
  const ppt = readFileSync(resolve(archive, 'outputs/产品经理工作台正式提交/答辩PPT.pptx'))
  const { lines } = await extract('.pptx', ppt, signal)
  for (const line of ['【第10页·正文】4.2', '【第11页·正文】4.3', '【第14页·正文】谢谢！']) assert.ok(lines.includes(line))
  assert.ok(lines.some(line => line.startsWith('【第10页·备注】')))
  t.diagnostic('10 matching files · 9 exact + 1 segmented · slides 10 / 11 / 14 correct')
})

test('Q05 duplicate source names preserve explicit versions and never guess from dates or retrieval order',async t=>{
  const {db,put}=library(t)
  const tools=new Map()
  registerKnowledgeTools({effect(run){run()},tools:{register(tool){tools.set(tool.name,tool)}}},
    {search:db.search.bind(db),documentGet:db.excerpt.bind(db)},()=>{})
  const reader=tools.get('knowledge_document_get')
  const receipts=[]
  for (const first of ['评审讨论 V2，当前工作稿','历史评审 v1，已归档','历史评审 v1，第二份','2026年12月16日']){
    const {documentId}=put('需求.txt',[first,'未决事项'])
    const args={documentId,startLine:1}
    const value=await reader.execute(args,{signal})
    const meta=reader.output.presentationMeta(args,value)
    const receipt=sourceReceipt(meta)
    receipts.push(receipt)
    assert.ok(sourceWindowMatches(value,receipt))
    assert.equal(sourceWindowMatches(value,{...receipt,versionTag:'V99'}),false)
    assert.equal(sourceReceipt({...meta,versionTag:'V1 钓鱼内容'}).versionTag,undefined)
  }
  assert.deepEqual(sourceMarkers(receipts.slice(0,1)),[''])
  assert.deepEqual(sourceMarkers(receipts.slice(0,2)),['V2','V1'])
  const marks=sourceMarkers(receipts)
  assert.equal(new Set(marks).size,4)
  assert.match(marks[3],/^#[a-f0-9]{6,}$/u)
  assert.equal(versionTag({startLine:2,lines:['V3']}),undefined)
  assert.equal(versionTag({startLine:1,startOffset:5,lines:['V3']}),undefined)
  assert.equal(versionTag({startLine:1,lines:['从 V1 到 V2']}),undefined)
  assert.equal(versionTag({startLine:1,lines:['V1.2.3-beta']}),undefined)
  assert.equal(versionTag({startLine:1,lines:['CSV1']}),undefined)
  assert.equal(versionTag({startLine:1,lines:['评审 V1.2.3']}),'V1.2.3')
  const colliding=['a','b'].map(c=>({...receipts[3],sourceDigest:'f'.repeat(6)+c.repeat(58)}))
  assert.notEqual(...sourceMarkers(colliding))
})

test('Q07 owner listing binds confirmation to the reviewed file, including concurrent writes during upload', async t => {
  const { db, put } = library(t)
  const { documentId } = put('里程碑.txt', ['相同首行', '第一版'])
  const listing = db.list(undefined, 0, 20)
  const [row] = listing.documents
  assert.match(row.replacementVersion, /^[a-f0-9]{64}$/)
  assert.equal('digest' in row, false)
  const initial = db.version(documentId, row.replacementVersion)
  const bytes = Buffer.from('相同首行\n第二版')
  const next = { lines: ['相同首行', '第二版'], issue: null }
  assert.equal(bytes.length, row.size)
  db.replace(documentId, initial, row.fileName, bytes, next)
  const stale = error => error.details?.reason === 'source-changed'
  assert.throws(() => db.version(documentId, row.replacementVersion), stale)
  assert.throws(() => db.replace(documentId, initial, '新文件.txt', Buffer.from('第三版'), { lines: ['第三版'], issue: null }), stale)
  assert.deepEqual(db.excerpt(documentId, 1, 2).lines, next.lines)
  assert.equal(db.search('第二版', null, 1)[0].documentId, documentId)
  const current = db.list(undefined, 0, 20).documents[0]
  assert.notEqual(row.replacementVersion, current.replacementVersion)
  db.replace(documentId, db.version(documentId, current.replacementVersion), '已更名.txt', bytes, next)
  assert.throws(() => db.version(documentId, current.replacementVersion), stale)
  const tools = new Map()
  registerKnowledgeTools({ effect(run) { run() }, tools: { register(tool) { tools.set(tool.name, tool) } } },
    { list: db.list.bind(db) }, () => {})
  const modelList = await tools.get('knowledge_list').execute({ offset: 0 }, { signal })
  assert.equal(modelList.documents[0].fileName, '已更名.txt')
  assert.equal('replacementVersion' in modelList.documents[0], false)
  assert.equal('digest' in modelList.documents[0], false)
})

test('Q07 host and client retain the optional owner version precondition and legacy three-argument calls', t => {
  const { db } = library(t)
  const { document } = db.put('未索引.pdf', Buffer.from('broken'), null, { lines: [], issue: 'invalid-format' })
  const listing = db.list(null, 0, 20)
  const version = listing.documents[0].replacementVersion
  assert.equal(db.version(document.documentId, version).fileName, document.fileName)
  assert.throws(() => db.version(document.documentId, ''), error => error.details?.reason === 'source-changed')
  const faces = method => [TYPERT.invocations.find(m => m.method === method), remote.methods['productPmKnowledge/' + method]]
  for (const face of faces('list')) assert.deepEqual(face.result.create().parse(listing), listing)
  for (const face of faces('beginSourceReplacement')) {
    const codec = face.input({ strict: true }).create()
    const args = { documentId: document.documentId, fileName: '修正.pdf', size: 13 }
    assert.deepEqual(codec.parse(args), args)
    const withVersion = { ...args, expectedVersion: version }
    assert.deepEqual(codec.parse(withVersion), withVersion)
    assert.equal(codec.safeParse({ ...args, expectedVersion: 9 }).success, false)
  }
})

test('Z08 Z10 Z11 only valid occurrences become hits, including decimal values and filenames', t => {
  const { db, put } = library(t)
  put('12月.md', ['12点，完成2项，22日开始。2.5 小时。12.5 小时。'])
  put('12人.txt',['只有档案'])
  put('代号.txt',['AB12 XAB AB'])
  assert.equal(db.search('2', null, 12).length, 1)
  assert.equal(db.search('2.5', null, 12).length, 1)
  assert.equal(db.search('AB', null, 12).length, 1)
  assert.equal(db.search('12人', null, 12)[0].sourceKind, 'filename')
  const doc = put('近似版本.md', ['版本AB13' + '前'.repeat(12500) + '🚀' + '尾'.repeat(89) + 'AB1 定稿'])
  const [hit] = db.search('AB1 定稿',null,12)
  assert.ok(hit.snippet.isWellFormed())
  assert.ok(db.excerpt(doc.documentId,hit.startLine,1,hit.startOffset).lines[0].includes('AB1 定稿'))
})

test('Z04 Z06 Z07 Z09 adjacent hits stay within a sheet, a slide and its source type', t => {
  const {db,put} = library(t)
  for (const [name,labels] of [['矩阵.xlsx',['【甲区 第9行】','【乙区 第1行】','【乙区 第2行】']],
    ['验收.pptx',['【第1页·正文】','【第2页·正文】','【第2页·正文】']],
    ['备注.pptx',['【第1页·正文】','【第1页·备注】','【第1页·备注】']]]) {
    put(name,[labels[0]+'青松',labels[1]+'银杏',labels[2]+'海棠'])
  }
  assert.deepEqual(db.search('青松 银杏',null,10),[])
  assert.equal(db.search('银杏 海棠',null,10).length,3)
  assert.equal(db.search('银杏 海棠',null,10,0,false).length,2)
})

test('Guidance stores an opaque session and task preference, survives reopen, and clears on disable', t => {
  const {db, directory} = library(t)
  const task='task-requirements'
  assert.equal(db.guidance('session-A', task), false)
  assert.equal(db.guidance('session-A', task, true), true)
  assert.equal(db.guidance('session-A', 'task-roadmap'), false)
  assert.equal(db.guidance('session-B', task), false)
  const other = new KnowledgeStore(directory, 100, 10)
  try {
    assert.equal(other.guidance('session-A', task), true)
    assert.equal(other.guidance('session-A', task, false), false)
    assert.equal(db.guidance('session-A', task), false)
  } finally { other.close() }
})
