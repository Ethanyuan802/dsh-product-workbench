import { test } from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { planDingQuery } from '../src/ding-query.ts'

const one = {id:'staffA',name:'王林'}
function directory(t, result = () => []) {
  const names=[]
  t.mock.method(childProcess,'execFile',(file,args,options,callback)=>{
    assert.equal(file,'fake-dws')
    assert.equal(options.shell,false)
    assert.equal(options.windowsHide,true)
    assert.deepEqual(args.slice(0,3),['contact','user','search'])
    assert.match(args[3],/^--query=\p{Script=Han}{2,4}$/u)
    assert.equal(args[4],'--jq')
    assert.match(args[5],/openDingTalkId/)
    const name=args[3].slice(8)
    names.push(name)
    const value=result(name)
    if (value instanceof Error) callback(value,'','403 forbidden, synthetic credential')
    else callback(null,JSON.stringify({ok:true,matches:value}),'')
    return {stdin:{end(){}}}
  })
  return names
}
const plan = (query,signal) => planDingQuery('fake-dws',query,signal)

test('ordinary work topics, calendar figures, item numbers and quoted subjects remain keyword searches',async t=>{
  const calls=directory(t,()=>[one])
  for(const keyword of ['项目中期检查','服务清单','产品特点','在线协作验证','钉钉文档','采购研发','验收批次2027','自查表10月16日','设备型号A37','设备采购27.xlsx','芯片台账 37.docx']){
    const result=await plan(keyword)
    assert.equal(result.strictSender,false,keyword)
    assert.deepEqual(result.terms,[keyword],keyword)
  }
  assert.deepEqual((await plan('《王林发的验收记录.xlsx》')).terms,['王林发的验收记录.xlsx'])
  assert.deepEqual((await plan('“王林”')).terms,['王林'])
  assert.deepEqual(calls,[])
})

test('spoken phase variants supplement the literal topic, including a different project and number',async t=>{
  directory(t)
  for (const [keyword,zh,num] of [['设备租赁37','设备租赁三期','设备租赁3期'],['数智工程五七','数智工程五期','数智工程5期'],['供应平台第２７','供应平台第二期','供应平台第2期']]) {
    const r=await plan(keyword)
    assert.deepEqual(r.terms,[keyword,zh,num])
    assert.match(r.hints.join(''),/口述候选/u)
    assert.equal(r.strictSender,false)
  }
  assert.deepEqual((await plan('档案系统三期')).terms,['档案系统三期','档案系统3期'])
  assert.ok((await plan('找档案系统三期填报的通知')).terms.includes('档案系统三期'))
  assert.ok((await plan('请大家填报档案系统三期成果自查表')).terms.includes('档案系统三期'))
})

test('an exact sender is kept separate from the real title and checked by stable directory ID',async t=>{
  const names=directory(t,name=>name===one.name?[one,one,{name:'王琳',id:'staffB'}]:[])
  for (const query of ['王林','发送人：王林','王林发的文件','请帮我从钉钉上找一下王林发给我的材料']) {
    const r=await plan(query)
    assert.deepEqual(r.terms,[],query)
    assert.deepEqual(r.senders,[one])
    assert.equal(r.strictSender,true)
    assert.equal(r.senderText,'王林')
    assert.deepEqual(r.hints,[])
  }
  for(const query of ['来自王林的年度验收','查询王林给我发的年度验收','发送人王林发的年度验收','年度验收，发送人 王林','王林 年度验收','年度验收、王林','王林发的《年度验收》']){
    const r=await plan(query)
    assert.equal(r.strictSender,true,query)
    assert.deepEqual(r.terms,['年度验收'],query)
  }
  const r=await plan('王林发来的验收材料7月12日.xlsx')
  assert.deepEqual(r.terms,['验收材料7月12日.xlsx'])
  assert.ok(names.every(name=>name==='王林'))
})

test('directory spelling suggestions are candidates, never substituted silently in the search terms',async t=>{
  directory(t,name=>name==='王霖'?[one,{name:'张霖',id:'x'},{name:'王林林',id:'y'},{name:'王霖',id:'bad id'}]:[])
  for(const query of ['王霖、档案系统37','档案系统 37 王霖','档案系统37 王霖发的','王霖发来的档案系统37','王霖，档案系统37']){
    const r=await plan(query)
    assert.equal(r.strictSender,true,query)
    assert.deepEqual(r.senders,[one],query)
    assert.ok(r.terms.includes('档案系统三期'),query)
    assert.ok(r.terms.every(term=>!term.includes('王')))
    assert.match(r.hints.join(''),/王霖.*候选.*王林/u)
    assert.doesNotMatch(r.hints.join(''),/staffA/u)
  }
  const guessed=await plan('王霖')
  assert.deepEqual(guessed.terms,[])
  assert.equal(guessed.literal,'王霖')
  assert.equal((await plan('发送人：王霖')).literal,undefined)
  assert.equal((await plan('王霖发来的项目清单')).literal,undefined)
  assert.equal((await plan('产品组 王霖')).literal,'产品组 王霖')
})

test('a missing first directory candidate does not discard a verified sender at the other boundary',async t=>{
  const names=directory(t,s=>s==='王林'?[one]:[])
  const q=await plan('安全性 王林')
  assert.deepEqual(names,['安全性','王林'])
  assert.deepEqual(q.terms,['安全性'])
  assert.deepEqual(q.senders,[one])
})

test('ambiguous directory IDs are bounded and disclosed, inconsistent records never grant a sender scope',async t=>{
  const results = Array.from({length:5},(_,i)=>({name:'王林',id:'staff'+i}))
  directory(t,()=>results)
  const r=await plan('王林')
  assert.equal(r.senders.length,4)
  assert.equal(r.strictSender,true)
  assert.match(r.hints.join(''),/同名.*前四/u)
  results.push({name:'王邻',id:'staff0'})
  const unavailable=await plan('王林发的季度报告')
  assert.equal(unavailable.strictSender,true)
  assert.deepEqual(unavailable.senders,[])
  assert.deepEqual(unavailable.terms,[])
})

test('a failed or empty explicit sender lookup never broadens to everyone or returns diagnostics',async t=>{
  directory(t,name=>name==='王林'?new Error('private raw error'):[])
  const r=await plan('王林发来的季度报告')
  assert.deepEqual(r.terms,[])
  assert.deepEqual(r.senders,[])
  assert.equal(r.strictSender,true)
  assert.match(r.hints.join(''),/授权/u)
  assert.doesNotMatch(JSON.stringify(r),/credential|private/u)
  const empty=await plan('季度报告，发送人：吴林')
  assert.deepEqual(empty.terms,[])
  assert.equal(empty.strictSender,true)
  assert.match(empty.hints[0],/未查到/u)
  const ordinary=await plan('新动态')
  assert.deepEqual(ordinary.terms,['新动态'])
  assert.equal(ordinary.strictSender,false)
})

test('caller cancellation is honored before accessing the directory',async t=>{
  const names=directory(t)
  await assert.rejects(plan('王林',AbortSignal.abort()),{name:'AbortError'})
  assert.deepEqual(names,[])
})
