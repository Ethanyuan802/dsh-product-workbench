import {test} from 'node:test'
import assert from 'node:assert/strict'
import cp from 'node:child_process'
import fs from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {noticeDigest,noticeText,rememberNotice} from '../src/ding-read.ts'
import {applyOnline,inspectOnline,resolveOnlineLink} from '../src/ding-online-edit.ts'

const node='FakeDocument',url='https://alidocs.dingtalk.com/i/nodes/'+node
const owner='FakeUser',workspace='Synthetic',signal=new AbortController().signal
const block=(id,s,type='p')=>[type,{uuid:id},['span',{'data-type':'text'},['span',{'data-type':'leaf'},s]]]
const change=(t,after='已完成')=>({id:t.id,after})
const command=(args,key)=>args[args.indexOf('--'+key)+1]
function mock(t,extension='adoc',link=url){
  const m={senderId:'FakeIssuer',conversationId:'cidFake',messageId:'FakeNotice',createTime:Date.now()-30000,
    text:'请填写工作进展 '+link+'?token=NeverForward'}
  const id=rememberNotice({messageId:m.messageId,ms:m.createTime,workspace,conversationId:m.conversationId,
    senderId:m.senderId,ownerDigest:noticeDigest(owner),query:'进展',digest:noticeDigest(noticeText(m.text)),
    onlineDigest:noticeDigest(link)})
  const file=join(homedir(),'.local','bin',process.platform==='win32'?'dws.exe':'dws')
  const original=fs.realpath.bind(fs),stat=fs.stat.bind(fs)
  t.mock.method(fs,'realpath',async p=>p===file?p:original(p))
  t.mock.method(fs,'stat',async p=>p===file?{isFile:()=>true,uid:0,mode:0o755}:stat(p))
  const state={m,id,owner,calls:[],writes:[],inspect:(tab,instruction)=>inspectOnline(workspace,id,tab,signal,instruction),
    info:{name:'进展汇总',extension,nodeId:node},doc:{revision:3,jsonml:['root',{sectPr:{}},block('FakeHeader','测试记录','h1'),
      block('FakeBlock','联调中'),block('FakeNext','需复核'),block('FakeRestricted','项目预算')]},
    si:{id:'FakeSheet',name:'进展',visibility:'visible',hiddenRows:[],hiddenCols:[],mergedRanges:[],nonEmptyRange:{range:'A1:D3'}},
    grid:{hasMore:false,returnedRange:'A1:D3',rowIndices:[1,2,3],colIndices:['A','B','C','D'],
      cells:[['产品','进展','备注','工时'],['产品甲','联调中','','21'],['产品乙','=B2','待修改','42']].map(r=>r.map(value=>({value})))},
    tabs:[{tableId:'FakeTable',name:'事项'}],
    fields:['测试编号','事项','进展','负责人','引用','自动'].map((fieldName,i)=>({fieldName,fieldId:'FakeF'+i,
      type:i===4?'lookup':'text',aiConfig:i===5?{}:undefined})),
    rows:[{recordId:'FakeRecord',cells:{FakeF0:'PM-01',FakeF1:'协作台',FakeF2:'联调中',FakeF3:'NeverForward'}}]}
  t.mock.method(cp,'execFile',(actual,args,opts,cb)=>{
    assert.equal(actual,file)
    assert.equal(opts.shell,false)
    assert.ok(!args.join(' ').includes('NeverForward'))
    const name=args.slice(0,args.findIndex(x=>x.startsWith('--'))).join(' ')
    state.calls.push({args,name})
    return {stdin:{end(stdin){
      let out
      const write=['doc +update','sheet range update','aitable +record-update'].includes(name)
      if(write){
        state.writes.push({name,args,stdin})
        if(state.reject)return cb(Error('DWS'),JSON.stringify({success:false,error:{code:state.reject}}),'')
        if(state.conflict||state.conflictAt===state.writes.length)return cb(Error('conflict'),'','REVISION_CONFLICT')
        if(state.lost)return cb(Error('lost'),'','timeout')
      }
      switch(name){
        case 'contact user get-self':out={id:state.owner};break
        case 'chat +chat-messages':out={messages:[m],complete:true,hasMore:false};break
        case 'doc info':out=state.info;break
        case 'doc read':out=state.doc;break
        case 'doc +update':state.doc={...JSON.parse(stdin),revision:state.doc.revision+1};out={success:true};break
        case 'sheet list':out={sheets:[{id:'FakeSheet',name:'进展'}]};break
        case 'sheet info':out=state.si;break
        case 'sheet range read':
          out=state.writes.length&&state.echo?.length?state.echo.shift():state.grid
          break
        case 'sheet range update':{
          const col=command(args,'range')[0],row=command(args,'range').slice(1)
          state.grid.cells[Number(row)-1][col.charCodeAt(0)-65].value=JSON.parse(command(args,'values'))[0][0].text
          out={success:true};break
        }
        case 'aitable +table-get':out={tables:state.tabs};break
        case 'aitable +field-get':out={fields:state.fields};break
        case 'aitable +record-query':out={records:state.rows,hasMore:state.hasMore,nextCursor:state.nextCursor};break
        case 'aitable +record-update':{
          for(const r of JSON.parse(command(args,'records')))Object.assign(state.rows.find(row=>row.recordId===r.recordId).cells,r.cells)
          out={};break
        }
        default:throw Error('Unexpected command')
      }
      if(name.startsWith('aitable '))out={data:out,status:'success',error:{},success:true}
      if(write&&state.switchOwner)state.owner='SomeoneElse'
      if(write&&state.emptyAck)return cb(null,'{}','')
      if(write&&state.lostAck)return cb(Error('lost'),'','timeout')
      cb(null,JSON.stringify(out),'')
    }}}
  })
  return state
}
test('Canonical links are task-bound. Tencent has no editable targets or external read',async t=>{
  const link='https://docs.qq.com/sheet/FakeTencent'
  const s=mock(t,'adoc',link)
  assert.equal(await resolveOnlineLink(workspace,s.id,signal),link)
  assert.deepEqual((await s.inspect()).targets,[])
  await assert.rejects(resolveOnlineLink('other',s.id,signal))
  assert.ok(s.calls.every(c=>c.name.startsWith('contact ')||c.name.startsWith('chat ')))
})
test('A reviewed JSONML revision guards the edit, retaining all other content',async t=>{
  const s=mock(t),v=await s.inspect()
  assert.equal(v.targets.length,2)
  assert.doesNotMatch(JSON.stringify(v),/Fake|预算|NeverForward/)
  const expected=structuredClone(s.doc.jsonml)
  expected[4][2][2][2]='已通过'
  const r=await applyOnline(v.snapshot,[change(v.targets[1],'已通过')],signal)
  assert.deepEqual(r.map(c=>c.status),['done'])
  assert.equal(s.writes.length,1)
  assert.equal(command(s.writes[0].args,'expected-revision'),'3')
  assert.deepEqual(s.doc.jsonml,expected)
  await assert.rejects(applyOnline(v.snapshot,[change(v.targets[0])],signal))
})
test('Malformed, duplicated, formula-like and fabricated edits cannot write',async t=>{
  const s=mock(t),v=await s.inspect(),c=change(v.targets[0])
  for(const changes of [[],[c,c],[{id:'FakeBlock',after:'X'}],[{...c,after:'＝SUM(A1)'}],[{...c,after:' x'}],[{...c,after:'手机号'}]])
    await assert.rejects(applyOnline(v.snapshot,changes,signal))
  await assert.rejects(applyOnline({},[c],signal))
  s.m.text='请填写工作进展 '+url+'Other'
  assert.equal((await applyOnline(v.snapshot,[c],signal))[0].status,'conflict')
  assert.equal(s.writes.length,0)
})
test('A changed owner or missing revision prevents any update',async t=>{
  const s=mock(t),v=await s.inspect()
  delete s.doc.revision
  assert.deepEqual((await s.inspect()).targets,[])
  s.owner='Other'
  assert.equal((await applyOnline(v.snapshot,[change(v.targets[0])],signal))[0].status,'conflict')
  assert.equal(s.writes.length,0)
})
for(const [flag,status] of [['conflict','conflict'],['lost','unknown'],['lostAck','unknown'],['emptyAck','unknown'],['switchOwner','unknown']]){
  test('Write outcome '+flag+' is reconciled without resending',async t=>{
    const s=mock(t),v=await s.inspect()
    s[flag]=true
    const r=await applyOnline(v.snapshot,[change(v.targets[0])],signal)
    assert.equal(r[0].status,status)
    if(flag==='lostAck'||flag==='emptyAck')assert.match(r[0].reason,/回查时原件已是目标值/u)
    assert.equal(s.writes.length,1)
  })
}
test('A sheet point update skips changed cells and preserves validation, formulas and restricted fields',async t=>{
  const s=mock(t,'axls'),v=await s.inspect()
  assert.deepEqual(v.targets.map(x=>x.label),['进展','备注','备注'])
  assert.doesNotMatch(JSON.stringify(v),/Fake|工时|=B2/)
  s.grid.cells[1][1].value='同事更新'
  s.grid.cells[2][2].dataValidation={type:'dropdown'}
  const results=await applyOnline(v.snapshot,v.targets.map(x=>change(x)),signal)
  assert.deepEqual(results.map(x=>x.status),['conflict','done','conflict'])
  assert.equal(command(s.writes[0].args,'range'),'C2')
  assert.equal(s.writes.length,1)
})
test('Merges, hidden ranges, changed sheet IDs, incomplete and reordered results fail closed',async t=>{
  const s=mock(t,'axls')
  for(const [obj,key,bad] of [[s.si,'mergedRanges',['A1:C1']],[s.si,'hiddenRows',[3]],[s.si,'id','Other'],
    [s.grid,'returnedRange','A2:D4'],[s.grid,'rowIndices',[1,3,2]],[s.grid,'hasMore',true]]){
    const old=obj[key]
    obj[key]=bad
    assert.deepEqual((await s.inspect()).targets,[])
    obj[key]=old
  }
  const v=await s.inspect()
  s.grid.cells[1][0].value='其他项目'
  assert.equal((await applyOnline(v.snapshot,[change(v.targets[0])],signal))[0].status,'conflict')
  assert.equal(s.writes.length,0)
})
for(const [echo,expected,reads] of [[['联调中','联调中'],'done',3],[['同事修改'],'unknown',1],
  [['联调中','联调中','联调中'],'unknown',3]]){
  test('Readback '+echo.join('/')+' never causes a second write',async t=>{
    const s=mock(t,'axls'),v=await s.inspect()
    s.echo=echo.map(value=>{
      const item=structuredClone(s.grid)
      item.cells[1][1].value=value
      return item
    })
    const [result]=await applyOnline(v.snapshot,[change(v.targets[0])],signal)
    assert.equal(result.status,expected)
    if(expected==='unknown')assert.match(result.reason,reads===1?/其他人编辑/:/仍为原值/)
    assert.equal(s.writes.length,1)
    assert.equal(s.calls.filter(x=>x.name==='sheet range read').length,reads+2)
  })
}
for(const position of [1,5,10])for(const when of ['before','during']){
  test('One conflict '+when+' write '+position+' preserves nine other independent edits',async t=>{
    const s=mock(t,'axls')
    s.grid.returnedRange=s.si.nonEmptyRange.range='A1:B11'
    s.grid.colIndices=['A','B']
    s.grid.rowIndices=Array.from({length:11},(_,i)=>i+1)
    s.grid.cells=s.grid.rowIndices.map(i=>(i===1?['产品','进展']:['产品'+i,'联调中']).map(value=>({value})))
    const v=await s.inspect()
    assert.equal(v.targets.length,10)
    if(when==='before')s.grid.cells[position][1].value='同事修改'
    else s.conflictAt=position
    const r=await applyOnline(v.snapshot,v.targets.map(x=>change(x)),signal)
    assert.equal(r.filter(x=>x.status==='done').length,9)
    assert.equal(r[position-1].status,'conflict')
    assert.equal(s.grid.cells[position][1].value,when==='before'?'同事修改':'联调中')
    const ranges=s.writes.map(x=>command(x.args,'range'))
    assert.equal(new Set(ranges).size,when==='before'?9:10)
    assert.equal(ranges.length,new Set(ranges).size)
  })
}
test('An AI table uses the selected table, record and field IDs, not row ordinals or sensitive data',async t=>{
  const s=mock(t,'able')
  s.info.name='AI 事项&备注'
  s.tabs.unshift({tableId:'FakeOther',name:'其他'})
  assert.deepEqual((await s.inspect()).tabs,['其他','事项'])
  const v=await s.inspect(1)
  assert.deepEqual(v.targets.map(x=>x.label),['事项','进展'])
  assert.doesNotMatch(JSON.stringify(v),/Fake|NeverForward/)
  s.rows[0].cells.FakeF1='已变更'
  const results=await applyOnline(v.snapshot,v.targets.map(x=>change(x)),signal)
  assert.deepEqual(results.map(x=>x.status),['conflict','done'])
  assert.equal(s.writes.length,1)
  assert.deepEqual(JSON.parse(command(s.writes[0].args,'records')),[{recordId:'FakeRecord',cells:{FakeF2:'已完成'}}])
  for(const {args} of s.calls.filter(c=>c.name==='aitable +record-query')){
    assert.ok(args.includes('--field-ids=FakeF0,FakeF1,FakeF2'))
    assert.ok(args.includes('--table-id=FakeTable'))
  }
  // Independently reread two candidates before writing and only the changed one after.
  assert.equal(s.calls.filter(c=>c.args.includes('--record-ids=FakeRecord')).length,3)
})

test('AI table uses an exact named or numbered tab and locally verifies the row before any edit',async t=>{
  const {matchEdits}=await import('../src/ding-match.ts')
  const s=mock(t,'able')
  s.tabs[0].name='联调复核_03'
  s.tabs.unshift({tableId:'FakeOther',name:'不应读取'})
  s.rows.push({recordId:'Unrelated',cells:{FakeF0:'PM-011',FakeF1:'PM-01',FakeF2:'联调中'}})
  for(const instruction of [
    '在联调复核_03中，把测试编号 PM-01 的进展改为“已完成”',
    '在第二个子表（联调复核_03）中，把测试编号为 PM-01 行的“进展”改为“已完成”',
    '把第 2 个页签 PM-01 行的进展改为已完成',
    '联调复核_03，把 PM-01 的进展改为已完成',
  ]){
    const v=await s.inspect(undefined,instruction)
    assert.equal(v.tab,1,instruction)
    assert.equal(v.targets.length,2,instruction)
    const r=await matchEdits({kind:'online',instruction:v.instruction,targets:v.targets,notice:'',extraText:'',english:false,references:[]},
      async()=>assert.fail('An explicit update does not need evidence or a model'))
    assert.deepEqual(r,{changes:[{id:'t2',after:'已完成'}],unresolved:[]},instruction)
  }
  const requests=s.calls.filter(c=>c.name==='aitable +record-query')
  assert.equal(requests.length,4)
  assert.ok(requests.every(({args})=>args.includes('--table-id=FakeTable')&&args.includes('--query=PM-01')))
  assert.equal(s.writes.length,0)
})

test('Unknown, ambiguous, contradictory, or filtered tab choices never load the wrong table',async t=>{
  const s=mock(t,'able')
  s.tabs.unshift({tableId:'FakeOther',name:'其他'})
  for(const instruction of ['把进展改为事项','把“事项”改为“新事项”','在子表不存在中把进展改为已完成',
    '把第3个子表的进展改为已完成','第二子表（其他）中把进展改为已完成','第一子表把备注改为已核；第二子表把进展改为已完成']){
    const v=await s.inspect(undefined,instruction)
    assert.deepEqual(v.tabs,['其他','事项'])
    assert.equal(v.tab,undefined,instruction)
    assert.deepEqual(v.targets,[],instruction)
  }
  assert.deepEqual((await s.inspect(0,'把第二个子表的进展改为已完成')).targets,[])
  s.tabs[0].hidden=true
  assert.deepEqual((await s.inspect(undefined,'把第一个子表的进展改为已完成')).targets,[])
  assert.deepEqual((await s.inspect()).targets,[])
  assert.ok(!s.calls.some(c=>c.name==='aitable +record-query'||c.name==='aitable +field-get'))
  assert.equal(s.writes.length,0)
})

test('Partial AI record pages cannot establish a unique row',async t=>{
  const s=mock(t,'able')
  for(const field of ['hasMore','nextCursor']){
    s[field]=field==='hasMore'?true:'More'
    const v=await s.inspect()
    assert.deepEqual(v.targets,[])
    assert.match(v.reason,/记录不完整/u)
    delete s[field]
  }
  assert.equal(s.writes.length,0)
})

test('Full-text search hints cannot stand in for exact row identity',async t=>{
  const s=mock(t,'able')
  s.rows[0].cells.FakeF1='包含 PM-02'
  const v=await s.inspect(undefined,'把测试编号 PM-02 的进展改为“核验通过”')
  assert.match(v.reason,/未找到唯一匹配的业务编号/u)
  assert.deepEqual(v.targets,[])
  assert.equal(s.writes.length,0)
})

test('AI table writes and verifies each field independently even when another is rejected',async t=>{
  const s=mock(t,'able'),v=await s.inspect()
  s.conflictAt=1
  const r=await applyOnline(v.snapshot,v.targets.map(x=>change(x)),signal)
  assert.deepEqual(r.map(x=>x.status),['conflict','done'])
  assert.equal(s.rows[0].cells.FakeF1,'协作台')
  assert.equal(s.rows[0].cells.FakeF2,'已完成')
  assert.deepEqual(s.writes.map(w=>Object.keys(JSON.parse(command(w.args,'records'))[0].cells)),[['FakeF1'],['FakeF2']])
  assert.equal(s.calls.filter(c=>c.args.includes('--record-ids=FakeRecord')).length,3)
  await assert.rejects(applyOnline(v.snapshot,v.targets.map(x=>change(x)),signal))
  assert.equal(s.writes.length,2)
})

test('Whole-document writes stop on any revision change or an unrelated body edit',async t=>{
  const s=mock(t)
  for(const edit of [()=>s.doc.revision++,()=>s.doc.jsonml[4][2][2][2]='同期变更']){
    const v=await s.inspect()
    edit()
    assert.equal((await applyOnline(v.snapshot,[change(v.targets[0])],signal))[0].status,'conflict')
  }
  assert.equal(s.writes.length,0)
})

test('Host document search links validate their owner, canonical node and access without querying chat',async t=>{
  const s=mock(t)
  const anchor={workspace,ms:Date.now(),conversationId:'',messageId:'',query:'项目',digest:'',docLink:url,
    onlineDigest:noticeDigest(url),ownerDigest:noticeDigest(owner)}
  const id=rememberNotice(anchor)
  assert.equal(await resolveOnlineLink(workspace,id,signal),url)
  assert.equal((await inspectOnline(workspace,id,undefined,signal)).targets.length,2)
  for(const bad of [{messageId:'Fake'},{docLink:url+'?bad'},{onlineDigest:noticeDigest('other')},{ownerDigest:noticeDigest('other')}]){
    await assert.rejects(resolveOnlineLink(workspace,rememberNotice({...anchor,...bad}),signal))
  }
  for(const docLink of ['https://docs.qq.com/sheet/FakeTencent',url+'?x',url+'/..',url.replace('com/','com.attacker/')])
    await assert.rejects(resolveOnlineLink(workspace,rememberNotice({...anchor,docLink,onlineDigest:noticeDigest(docLink)}),signal))
  s.info.nodeId='Other'
  await assert.rejects(resolveOnlineLink(workspace,id,signal))
  assert.ok(!s.calls.some(c=>c.name.startsWith('chat ')))
})

for(const [kind,instruction,label] of [
  ['adoc','将正文第1段的“联调中”改为“已完成”','测试记录'],
  ['axls','将进展!B2改为已完成','进展'],
  ['able','把测试编号PM-01的进展改为已完成','进展'],
]){
  test(kind+' precise instruction to verified update',async t=>{
    const {matchEdits}=await import('../src/ding-match.ts')
    const s=mock(t,kind),v=await s.inspect()
    const r=await matchEdits({kind:'online',instruction,notice:'',extraText:'',english:false,references:[],targets:v.targets},
      async()=>{throw Error('A literal request should not use the model')})
    assert.equal(r.changes.length,1,r.unresolved.join(','))
    assert.equal(v.targets.find(x=>x.id===r.changes[0].id).label,label)
    assert.equal((await applyOnline(v.snapshot,r.changes,signal))[0].status,'done')
    assert.equal(s.writes.length,1)
  })
}

test('A read-only document can still be opened, but grants no edit targets',async t=>{
  const s=mock(t)
  Object.assign(s.info,{canEdit:false,name:'事项汇总 20261222'})
  const id=rememberNotice({workspace,ms:Date.now(),conversationId:'',messageId:'',query:'事项',digest:'',docLink:url,
    onlineDigest:noticeDigest(url),ownerDigest:noticeDigest(owner)})
  assert.equal(await resolveOnlineLink(workspace,id,signal),url)
  assert.deepEqual((await inspectOnline(workspace,id,undefined,signal)).targets,[])
  s.info.canRead=false
  await assert.rejects(resolveOnlineLink(workspace,id,signal))
  assert.equal(s.writes.length,0)
})
test('One in-flight write per original, without consuming another independent review on a different request',async t=>{
  const s=mock(t),a=await s.inspect(),b=await s.inspect()
  const first=applyOnline(a.snapshot,[change(a.targets[0])],signal)
  await assert.rejects(applyOnline(b.snapshot,[change(b.targets[0],'另一项')],signal))
  assert.equal((await first)[0].status,'done')
  assert.equal((await applyOnline(b.snapshot,[change(b.targets[0],'另一项')],signal))[0].status,'conflict')
  assert.equal(s.writes.length,1)
})

test('AI numbering wins over response order, including reordered schema at commit and readback',async t=>{
  const s=mock(t,'able')
  s.fields.unshift(s.fields.splice(2,1)[0])
  s.fields[1].readOnly=true
  const first=await s.inspect()
  assert.equal(first.targets.find(x=>x.label==='进展').location,'事项 · PM-01 · 进展')
  s.fields.reverse()
  const second=await s.inspect()
  assert.deepEqual(second.targets,first.targets)
  const progress=first.targets.find(x=>x.label==='进展')
  const result=await applyOnline(first.snapshot,[change(progress)],signal)
  assert.equal(result[0].status,'done')
  assert.deepEqual(JSON.parse(command(s.writes[0].args,'records')),[{recordId:'FakeRecord',cells:{FakeF2:'已完成'}}])
})
test('AI identity requires a unique safe key or explicit primary, and cannot be edited',async t=>{
  const s=mock(t,'able')
  s.fields[0].fieldName='项目'
  assert.deepEqual((await s.inspect()).targets,[])
  s.fields[0].isPrimary=true
  const v=await s.inspect()
  assert.deepEqual(v.targets.map(x=>x.label),['事项','进展'])
  s.rows[0].cells.FakeF0='PM-02'
  assert.deepEqual((await applyOnline(v.snapshot,v.targets.map(x=>change(x)),signal)).map(x=>x.status),['conflict','conflict'])
  assert.equal(s.writes.length,0)
  s.rows.push({...s.rows[0],recordId:'FakeDuplicate'})
  assert.deepEqual((await s.inspect()).targets,[])
})
for(const reject of ['PERMISSION_DENIED','BUSINESS_REJECTED','INVALID_FIELD']){
  test('Explicit refusal is failed without resubmission '+reject,async t=>{
    const s=mock(t,'able'),v=await s.inspect()
    s.reject=reject
    assert.equal((await applyOnline(v.snapshot,[change(v.targets[0])],signal))[0].status,'failed')
    assert.equal(s.writes.length,1)
  })
}
