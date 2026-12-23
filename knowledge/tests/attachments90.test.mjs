import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { boundAttachment, discoverAttachments } from '../src/ding-attachments.ts'
import { searchFillTasks } from '../src/fill-tasks.ts'
import { localTime, noticeDigest, noticeText, rememberNotice } from '../src/ding-read.ts'

const now=Math.floor(Date.now()/60000)*60000-3600000
const workspace='synthetic-workspace'
const me='syntheticAccount'
const notice={conversationId:'cidSyntheticOriginal',senderId:'syntheticIssuer',messageId:'syntheticNotice',
  messageType:'text',createTime:now,text:'请更新星桥项目的 Word 和 PPT，填写附件。'}
const dws=join(homedir(),'.local','bin',process.platform==='win32'?'dws.exe':'dws')
const signal=new AbortController().signal
function original(kind='word',text='待填',extra={}) {
  const word=kind==='word'
  const path=word?'word/document.xml':'ppt/presentation.xml'
  const type=word?'wordprocessingml.document':'presentationml.presentation'
  const ns='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const rel=(target,t)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+ns+'/'+t+'" Target="'+target+'"/></Relationships>'
  const files={
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/'+path+'" ContentType="application/vnd.openxmlformats-officedocument.'+type+'.main+xml"/></Types>',
    '_rels/.rels':rel(path,'officeDocument'),
    [path]:word?'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>'+text+'</w:t></w:r></w:p></w:body></w:document>':
      '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="'+ns+'"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>',
    ...(!word?{'ppt/_rels/presentation.xml.rels':rel('slides/slide1.xml','slide'),
      'ppt/slides/slide1.xml':'<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld/></p:sld>'}:{}),
    ...extra,
  }
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name,xml])=>[name,strToU8(xml)]))))
}
const doc=original(),ppt=original('ppt')
function file(id,name,minutes=1,opts={}) {
  return {...notice,messageType:'file',messageId:'syntheticMsg'+id,text:'[文件] '+name,createTime:now+minutes*60000,
    resourceRefs:[{name,resourceId:'syntheticFile'+id,resourceIdType:'fileId'}],...opts}
}
const ref=row=>({name:row.resourceRefs[0].name,resourceId:row.resourceRefs[0].resourceId,ms:row.createTime,
  senderId:row.senderId,messageId:row.messageId})
function fixture(t,refs,bytes={},anchor=notice,fileOnly=false) {
  const state={messages:fileOnly?[anchor]:[anchor,...refs],self:me,downloads:[],dirs:[],partial:false}
  const realpath=fs.realpath.bind(fs),stat=fs.stat.bind(fs)
  t.mock.method(fs,'realpath',async path=>path===dws?path:realpath(path))
  t.mock.method(fs,'stat',async path=>path===dws?{isFile:()=>true,mode:0o755,uid:0}:stat(path))
  t.mock.method(childProcess,'execFile',(executable,args,opts,cb)=>{
    assert.equal(executable,dws)
    assert.equal(opts.shell,false)
    const arg=k=>args.find(a=>a.startsWith('--'+k+'='))?.slice(k.length+3)
    async function run(){
      if(args[0]==='contact')return {id:state.self}
      if(args[1]==='+chat-messages'||args[1]==='+search-msg')return {complete:!state.partial,hasMore:false,messages:state.messages}
      assert.equal(args[1],'+messages-resource-download')
      const id=arg('resource-id')
      state.downloads.push(id)
      state.dirs.push(opts.cwd)
      const data=bytes[id.replace(/^syntheticFile/,'')]
      await fs.writeFile(join(opts.cwd,args[args.indexOf('--output')+1]),data)
      state.onDownload?.()
      return {messageVerified:true,resourceId:id,messageId:arg('message-id'),resourceType:'fileId',
        sizeBytes:data.length,output:'/fake/path',url:'https://example.org/synthetic',...state.override}
    }
    run().then(r=>cb(null,JSON.stringify(r),''),err=>cb(err,'','confidential diagnostics'))
    return {stdin:{end(){}}}
  })
  const text=fileOnly?ref(anchor).name:noticeText(anchor.text)
  const notificationId=rememberNotice({conversationId:anchor.conversationId,messageId:anchor.messageId,
    ms:anchor.createTime,senderId:anchor.senderId,workspace,query:'星桥项目',taskText:text,digest:noticeDigest(text),
    taskRefs:refs.map(ref),templateRefs:[],ownerDigest:noticeDigest(me),fileOnly})
  const read=(p={},s=signal)=>discoverAttachments(workspace,{notificationId,kind:'word',asOf:'',...p},s)
  const bound=(r,p={})=>boundAttachment(p.space??workspace,p.path??r.template.path,p.version??r.template.version,
    p.notice??notificationId,p.asOf??'')
  return Object.assign(state,{read,bound,notificationId})
}
const choose=(result,index=0)=>({discoveryId:result.discoveryId,formKey:result.forms[index].key})
const reason=code=>error=>error?.details?.reason===code
const stale=reason('DISCOVERY')
const invalid=reason('ding-attachment')

test('verified task search opens original Word and PPT bytes, excluding history, replies, neighbors and other senders',async t=>{
  const rows=[file('D','星桥项目待编辑.docx'),file('P','星桥项目模板.pptx'),file('H','星桥项目历史版.docx'),
    file('R','星桥项目交稿.docx'),file('F','星桥项目最终版.pptx'),file('O','星桥项目待填.docx',1,{senderId:me}),
    file('Other','星桥项目修改.docx',1,{senderId:'different',replyToMessageId:notice.messageId})]
  const f=fixture(t,rows,{D:doc,P:ppt})
  const page=await searchFillTasks({query:'星桥项目',days:1},workspace,signal)
  const task=page.items.find(i=>i.text===notice.text)
  assert.ok(task)
  f.messages.push(file('N','星桥项目待更新.docx'))
  for(const [kind,expected] of [['word',doc],['ppt',ppt]]) {
    const r=await f.read({kind,notificationId:task.id,form:'/fake/path',resourceId:'syntheticFileN'})
    assert.equal(r.forms.length,1)
    assert.match(r.template.version,/^ding:/)
    assert.equal(r.template.path,'钉钉·'+r.template.name)
    assert.doesNotMatch(JSON.stringify(r),/synthetic|https?:|fake|bytes|resourceId|messageId|ownerDigest|conversationId/iu)
    assert.deepEqual(f.bound(r,{notice:task.id}),expected)
    f.bound(r,{notice:task.id}).fill(0)
    assert.deepEqual(f.bound(r,{notice:task.id}),expected)
    for(const p of [{space:'other'},{path:'../../tmp'},{version:'file:'+r.discoveryId},{asOf:localTime(now+600000)}])
      assert.throws(()=>f.bound(r,{notice:task.id,...p}),stale)
    assert.throws(()=>f.bound(r),stale)
  }
  assert.deepEqual(f.downloads,['syntheticFileD','syntheticFileP'])
  for(const dir of f.dirs)await assert.rejects(fs.stat(dir),{code:'ENOENT'})
})

test('same-name versions remain separate even at one timestamp. Selection rechecks the resource and exact scope',async t=>{
  const a=file('A','星桥项目.docx'), b=file('B','星桥项目.docx')
  const newer=original('word','第二版')
  const f=fixture(t,[a,b],{A:doc,B:newer})
  const list=await f.read()
  assert.equal(list.template,undefined)
  assert.equal(list.forms.length,2)
  assert.notEqual(list.forms[0].key,list.forms[1].key)
  assert.deepEqual(f.downloads,[])
  const pick=choose(list,1)
  await assert.rejects(f.read({...pick,kind:'ppt'}),stale)
  await assert.rejects(f.read({...pick,asOf:localTime(now+600000)}),stale)
  await assert.rejects(f.read({formKey:pick.formKey}),stale)
  f.messages=[notice,b,a]
  const opened=await f.read(pick)
  assert.deepEqual(f.bound(opened),newer)
  f.messages=[notice,a,file('C','星桥项目.docx')]
  await assert.rejects(f.read(pick),stale)
  assert.throws(()=>f.bound(opened),stale)
  assert.deepEqual(f.downloads,['syntheticFileB'])
})

test('a missing version does not silently select the remaining one, and selection respects the cutoff',async t=>{
  const a=file('A','星桥项目.docx'),b=file('B','星桥项目.docx',3)
  const f=fixture(t,[a,b],{A:doc})
  f.messages=[notice,a]
  const list=await f.read()
  assert.equal(list.partial,true)
  assert.equal(list.template,undefined)
  assert.equal(list.forms.length,1)
  assert.deepEqual(f.downloads,[])
  const asOf=localTime(now+60000)
  const opened=await f.read({asOf})
  assert.deepEqual(f.bound(opened,{asOf}),doc)
  assert.throws(()=>f.bound(opened),stale)
  await assert.rejects(f.read({asOf:localTime(now-60000)}),stale)
})

test('a reference named by number is not a target, file-only tasks must match their original card',async t=>{
  const a=file('A','附件1 星桥项目.docx'), b=file('B','附件2 星桥项目.docx')
  const f=fixture(t,[a,b],{B:doc},{...notice,text:'附件1仅供参考，请修改附件2。'})
  assert.equal((await f.read()).template.name,b.resourceRefs[0].name)
  assert.deepEqual(f.downloads,['syntheticFileB'])
})
test('a file-only PPT task opens solely its verified original',async t=>{
  const p=file('P','星桥汇报.PPTX')
  const f=fixture(t,[p],{P:ppt},p,true)
  assert.equal((await f.read()).forms.length,0)
  const r=await f.read({kind:'ppt'})
  assert.deepEqual(f.bound(r),ppt)
  f.messages=[{...p,senderId:'someoneElse'}]
  await assert.rejects(f.read({kind:'ppt'}),reason('ding-notice'))
  assert.throws(()=>f.bound(r),stale)
})

test('revocation, cancellation and a changed account cannot publish or retain stale original bytes',async t=>{
  const a=file('D','星桥项目.docx')
  const f=fixture(t,[a],{D:doc})
  const r=await f.read()
  const controller=new AbortController()
  f.onDownload=()=>controller.abort()
  await assert.rejects(f.read({},controller.signal),{name:'AbortError'})
  assert.deepEqual(f.bound(r),doc)
  f.onDownload=()=>{f.self='different'}
  await assert.rejects(f.read(),stale)
  assert.throws(()=>f.bound(r),stale)
})

test('invalid DWS download receipts, fake or mismatched packages, macros, DTD and broken slide targets are rejected',async t=>{
  const bytes={D:doc,P:ppt}
  const f=fixture(t,[file('D','星桥项目.docx'),file('P','星桥汇报.pptx')],bytes)
  for(const override of [{sizeBytes:1},{messageVerified:false},{resourceId:'different'}]) {
    f.override=override
    await assert.rejects(f.read(),invalid)
  }
  f.override={}
  for(const bad of [Buffer.from('fake'),ppt,original('word','',{'word/vbaProject.bin':'macro'}),
    original('word','',{'word/document.xml':'<!DOCTYPE test><document/>'}),
    original('word','',{'_rels/.rels':'<Relationships/>'})]) {
    bytes.D=bad
    await assert.rejects(f.read(),invalid)
  }
  bytes.P=original('ppt','',{'ppt/_rels/presentation.xml.rels':'<Relationships/>'})
  await assert.rejects(f.read({kind:'ppt'}),invalid)
})

test('a single sentence can distinguish an issuer-provided reference and the intended editable target',async t=>{
  const a=file('A','附件1 星桥项目.docx'),b=file('B','附件2 星桥项目.docx')
  const f=fixture(t,[a,b],{B:doc},{...notice,text:'请参考附件1并修改附件2。'})
  assert.equal((await f.read()).template.name,b.resourceRefs[0].name)
  assert.deepEqual(f.downloads,['syntheticFileB'])
})

test('same message with a different resource and same card with changed bytes invalidate older selections',async t=>{
  const a=file('D','星桥项目.docx')
  const data={D:doc}
  const f=fixture(t,[a],data)
  const first=await f.read()
  data.D=original('word','修改')
  const second=await f.read()
  assert.throws(()=>f.bound(first),stale)
  assert.deepEqual(f.bound(second),data.D)
  f.messages=[notice,{...a,resourceRefs:[{...a.resourceRefs[0],resourceId:'syntheticReplacement'}]}]
  await assert.rejects(f.read(choose(second)),stale)
  assert.throws(()=>f.bound(second),stale)
  assert.deepEqual(f.downloads,['syntheticFileD','syntheticFileD'])
})
