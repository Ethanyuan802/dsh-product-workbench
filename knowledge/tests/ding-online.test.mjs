import {test} from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {noticeDigest, noticeText, rememberNotice} from '../src/ding-read.ts'
import {extractMessageOnlineUrl} from '../src/ding-intent.ts'
import {previewOnlineTask} from '../src/ding-online.ts'

const node='SyntheticOnlineNodeFAKE'
const url='https://alidocs.dingtalk.com/i/nodes/'+node
const workspace='synthetic-project'
const person='SyntheticOwner'
const executable=join(homedir(),'.local','bin',process.platform==='win32'?'dws.exe':'dws')
function setup(t,options={}){
  const calls=[]
  const message={senderId:'SyntheticIssuer',conversationId:'cidSynthetic',messageId:'Original',
    createTime:Date.now()-600000,text:'请填写工作进展 '+url+'?access_token=NeverTransmit#more',...options.message}
  const linked=options.link&&{...message,messageId:'Linked',createTime:message.createTime+15000,text:options.link}
  const online=extractMessageOnlineUrl(linked||message)
  const input={notificationId:rememberNotice({messageId:message.messageId,ms:message.createTime,workspace,
    conversationId:message.conversationId,senderId:message.senderId,ownerDigest:noticeDigest(person),query:'工作进展',
    linkOnly:options.linkOnly,digest:noticeDigest(noticeText(message.text)),onlineDigest:online?noticeDigest(online):undefined,
    onlineRef:linked?{messageId:linked.messageId,senderId:linked.senderId,ms:linked.createTime}:undefined})}
  let owners=0
  const orig=fs.realpath.bind(fs),stat=fs.stat.bind(fs)
  t.mock.method(fs,'realpath',async p=>p===executable?p:orig(p))
  t.mock.method(fs,'stat',async p=>p===executable?{isFile:()=>true,uid:0,mode:0o755}:stat(p))
  t.mock.method(childProcess,'execFile',(file,args,opts,cb)=>{
    const name=args.slice(0,args.findIndex(v=>v.startsWith('--'))).join(' ')
    calls.push({file,args,opts,name})
    function mock(){
      switch(name){
        case 'contact user get-self':return {id:++owners===options.changed?'Other':person}
        case 'chat +chat-messages':
        case 'chat +search-msg':return {complete:true,hasMore:false,messages:
          options.direct&&name==='chat +chat-messages'?[]:options.messages?.(message,linked)||[message,...(linked?[linked]:[])]}
        case 'doc info':return {nodeId:node,extension:'adoc',name:'本周进展',...options.info}
        case 'doc read':return options.doc||{content:'# 进展\n已验证\n密码：NeverTransmit\n访问地址 https://example.com/secret\n电话 13000000000'}
        case 'sheet list':return {sheets:[{sheetId:'sheet1',sheetName:'进度表'}]}
        case 'sheet range read':return {cells:
          [[{value:'进展'},{value:'电话'},{value:'工时'},{value:'产品'}],[{value:'完成'},{value:'NeverTransmit'},{value:'42'},{value:'=Formula'}]]}
        case 'aitable +table-get': return {data:{tables:options.tabs||[{tableId:'T1',tableName:'事项'},{tableId:'T2',tableName:'进展'}]}}
        case 'aitable +field-get':return {data:{fields:[{fieldId:'F12',fieldName:'进展',type:'text'},{fieldId:'F22',fieldName:'工号',type:'text'},
          {fieldId:'F23',fieldName:'引用',type:'lookup'},{fieldId:'F24',fieldName:'公式',type:'formula'}]}}
        case 'aitable +record-query':return {data:{records:[{recordId:'NeverTransmit',cells:{F12:'完成联调',F22:'NeverTransmit',F23:'NeverTransmit'}}]}}
        default:throw Error('Unexpected command: '+name)
      }
    }
    if(options.deny===name)cb(Error('forbidden'),'', '403 Access denied NeverTransmit')
    else {
      const result=mock()
      const envelope=name.startsWith('aitable ')?{success:true,status:'success',error:{},...result,...options.envelope}:result
      cb(null,JSON.stringify(envelope),'')
    }
    return {stdin:{end(){}}}
  })
  t.after(()=>{
    for(const {file,args,opts} of calls){
      assert.equal(file,executable)
      assert.equal(opts.shell,false)
      assert.ok(opts.signal)
      assert.doesNotMatch(args.join(' '),/NeverTransmit|https?:|--yes|--output|--password|--base-url|--raw|--debug|--download|update|create|delete|insert/iu)
    }
  })
  const read=async(extra={},space=workspace,signal=new AbortController().signal)=>{
    const result=await previewOnlineTask(space,{...input,...extra},signal)
    assert.doesNotMatch(JSON.stringify(result),/NeverTransmit|Synthetic|cidSynthetic|13000000000|https?:|#more|F22/u)
    return result
  }
  return {read,calls,options}
}
test('AI tables accept DWS empty error objects only with a confirmed successful response',async t=>{
  const {read,options,calls}=setup(t,{info:{extension:'able'}})
  for(const envelope of [{success:false},{error:{code:'restricted'}},{status:'failed',error:null},{success:undefined},{error:[]}]){
    options.envelope=envelope
    const r=await read()
    assert.equal(r.status,'manual')
    assert.equal(r.tabs,undefined)
    assert.equal(r.text,'')
  }
  options.envelope={}
  assert.deepEqual((await read()).tabs,['事项','进展'])
  assert.equal(calls.some(c=>c.name==='aitable +record-query'),false)
})
test('Verified DingTalk text strips URLs, fragments, secrets and IDs, using only fixed read commands',async t=>{
  const {read,calls}=setup(t)
  const result=await read()
  assert.equal(result.status,'ready')
  assert.match(result.text,/已验证/u)
  assert.deepEqual(calls.map(c=>c.name),['contact user get-self','chat +chat-messages','doc info','doc read','contact user get-self'])
  assert.ok(calls.at(-2).args.includes('--node='+node))
})
test('A verified same-sender adjacent link works when the notice itself contains no URL',async t=>{
  const {read}=setup(t,{message:{text:'请填写工作进展'},link:url})
  assert.equal((await read()).status,'ready')
})
test('Changed link content or sender fails before doc info',async t=>{
  const {read,calls,options}=setup(t,{message:{text:'请填写工作进展'},link:url})
  for(const patch of [{text:url+'CHANGED'},{senderId:'other'},{messageId:'OtherMessage'}]){
    options.messages=(m,l)=>[m,{...l,...patch}]
    assert.equal((await read()).status,'manual')
  }
  assert.equal(calls.some(c=>c.name==='doc info'),false)
})
test('A searchable self-shared link card works without reading unrelated private messages',async t=>{
  const {read,calls}=setup(t,{linkOnly:true,direct:true,message:{senderId:person,text:url+'?v=1 '+url+'?v=2'}})
  assert.equal((await read()).status,'ready')
  assert.ok(calls.some(c=>c.name==='chat +search-msg'))
})
test('Unsupported Tencent and unverified, multiple, or absent links offer paste without an external request',async t=>{
  for(const [label,text] of [['腾讯文档','https://docs.qq.com/sheet/FakeTencent123'],['在线文档',url+' '+url+'2'],
    ['在线文档','https://alidocs.dingtalk.com.example.org/i/nodes/ID'],['在线文档','在线文档请补录']]){
    await t.test(label+text.slice(-3),async s=>{
      const {read,calls}=setup(s,{message:{text}})
      const r=await read()
      assert.equal(r.status,'manual')
      assert.equal(r.platform,label)
      assert.match(r.reason,/粘贴/u)
      assert.ok(!calls.some(c=>/^(doc|sheet|aitable) /.test(c.name)))
    })
  }
})
test('The selected narrow sheet range omits formulas and effort and contact columns',async t=>{
  const {read,calls}=setup(t,{info:{extension:'axls'}})
  const {table,text}=await read()
  assert.deepEqual(table.columns,[{key:'A',label:'进展'},{key:'D',label:'产品'}])
  assert.equal(table.rows[0].id,2)
  assert.match(text,/完成/u)
  assert.doesNotMatch(text,/Formula|42|工时|电话/u)
  assert.ok(calls.find(c=>c.name==='sheet range read').args.includes('A1:L16'))
})
test('Multiple AI tables require deliberate tab selection, restrict field IDs and detect reordering',async t=>{
  const {read,calls,options}=setup(t,{info:{extension:'able'}})
  assert.deepEqual((await read()).tabs,['事项','进展'])
  assert.ok(!calls.some(c=>c.name.includes('field-get')))
  const r=await read({tab:1})
  assert.equal(r.status,'ready')
  assert.equal(r.table.rows[0].cells.A,'完成联调')
  const reads=calls.filter(c=>c.name==='aitable +record-query')
  assert.ok(reads[0].args.includes('--table-id=T2'))
  assert.ok(reads[0].args.includes('--field-ids=F12'))
  assert.ok(!reads[0].args.includes('--all'))
  options.tabs=[{tableId:'T2',tableName:'进展'},{tableId:'T1',tableName:'事项'}]
  assert.equal((await read({tab:1})).status,'manual')
  assert.equal(calls.filter(c=>c.name==='aitable +record-query').length,1)
})
test('Rejects untrusted workspace, node, tab and caller-provided document ID without DWS',async t=>{
  const {read,calls}=setup(t)
  await assert.rejects(read({},'different'))
  await assert.rejects(read({url}))
  await assert.rejects(read({node}))
  await assert.rejects(read({tab:-1}))
  await assert.rejects(read({notificationId:'not-a-task'}))
  await assert.rejects(read({},workspace,AbortSignal.abort()))
  assert.equal(calls.length,0)
})
test('No underlying file traversal on redirection, account switch or access denial',async t=>{
  for(const options of [{info:{nodeId:'Other'}},{info:{extension:'dlink'}},{info:{extension:'able',baseId:'Other'}},{changed:1},{changed:2},{deny:'doc info'}]){
    await t.test(JSON.stringify(options),async s=>{
      const {read,calls}=setup(s,options)
      const result=await read()
      assert.equal(result.status,'manual')
      assert.equal(result.text,'')
      if(options.changed!==2)assert.equal(calls.some(c=>c.name==='doc read'),false)
    })
  }
})
test('Real task classifier to preview: shared card has only one canonical URL and no client-visible node ID',async t=>{
  const {searchFillTasks}=await import('../src/fill-tasks.ts')
  const {read}=setup(t,{message:{senderId:person,messageType:'interactiveCard',
    text:'[分享] 产品特点与操作建议 '+url+'?source=NeverTransmit '+url+'?second=NeverTransmit'},info:{extension:'able'}})
  const result=await searchFillTasks({query:'产品特点',days:30},workspace,new AbortController().signal)
  assert.equal(result.items.length,1)
  const item=result.items[0]
  assert.equal(item.kind,'online')
  assert.equal(item.hasOnlineUrl,true)
  assert.doesNotMatch(JSON.stringify(item),/NeverTransmit|https?:|SyntheticOnlineNode/)
  const query={notificationId:item.id}
  assert.deepEqual((await read(query)).tabs,['事项','进展'])
  assert.match((await read({...query,tab:1})).text,/完成联调/u)
})
