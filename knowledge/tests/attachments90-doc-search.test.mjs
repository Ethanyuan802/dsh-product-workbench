import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { searchOriginals } from '../src/ding-doc-search.ts'
import { resolveDingNotice, noticeDigest } from '../src/ding-read.ts'

const dws=join(homedir(),'.local','bin',process.platform==='win32'?'dws.exe':'dws')
const now=Date.now()-60000
const signal=new AbortController().signal
const make=(id,props={})=>({contentType:'ALIDOC',nodeType:'file',extension:'adoc',createTime:now,
  creatorUid:'syntheticCreator',name:'星桥周报',nodeId:'syntheticNode'+id,
  docUrl:'https://alidocs.dingtalk.com/i/nodes/syntheticNode'+id+'?token=privateToken#hidden',
  snippet:'不应展示的搜索摘要',...props})
const page=(documents,token='')=>({success:true,hasMore:!!token,nextPageToken:token,documents})
function fixture(t,pages) {
  const state={calls:[],identity:'syntheticSelf'}
  const realpath=fs.realpath.bind(fs),stat=fs.stat.bind(fs)
  t.mock.method(fs,'realpath',async path=>path===dws?path:realpath(path))
  t.mock.method(fs,'stat',async path=>path===dws?{isFile:()=>true,mode:0o755,uid:0}:stat(path))
  t.mock.method(childProcess,'execFile',(file,args,opts,cb)=>{
    assert.equal(file,dws)
    assert.equal(opts.shell,false)
    if(args[0]==='contact')cb(null,JSON.stringify({id:state.identity}),'')
    else {
      assert.deepEqual(args.slice(0,2),['doc','search'])
      assert.equal(args[args.indexOf('--limit')+1],'30')
      assert.ok(args.includes('--created-from')&&args.includes('--created-to'))
      state.calls.push(args)
      const result=pages.shift()
      if(typeof result==='function')result(state)
      if(result instanceof Error)cb(result,'',result.message)
      else cb(null,JSON.stringify(typeof result==='function'?page([make('Z')]):result),'')
    }
    return {stdin:{end(){}}}
  })
  state.run=(q='星桥周报',s=signal)=>searchOriginals('workspace',q,7,s)
  return state
}

test('name fallback follows hasMore on short pages, prefers exact matches, preserves distinct nodes and masks all locators',async t=>{
  const f=fixture(t,[page([make('A',{name:'星桥周报汇总',extension:'axls'}),make('B',{name:'星桥周报分析',extension:'able'})],'privateCursor'),
    page([make('A',{name:'星桥周报汇总',extension:'axls'}),make('C',{createTime:now-100}),make('D',{createTime:now-300})])])
  const p=await f.run()
  assert.equal(p.partial,false)
  assert.equal(f.calls.length,2)
  assert.ok(f.calls[1].includes('--cursor=privateCursor'))
  assert.deepEqual(p.items.map(x=>x.title),['星桥周报','星桥周报','星桥周报汇总','星桥周报分析'])
  assert.doesNotMatch(JSON.stringify(p),/synthetic|https?:|private|hidden|摘要|nodeId|creatorUid|docLink/u)
  const links=new Set()
  for(const item of p.items){
    const a=resolveDingNotice(item.id)
    assert.equal(item.kind,'online')
    assert.ok(item.documentOnly&&item.linkOnly&&item.requirementMissing&&item.hasOnlineUrl)
    assert.match(item.text,/按文档名找到，未关联到通知/u)
    assert.equal(a.ownerDigest,noticeDigest('syntheticSelf'))
    assert.equal(a.onlineDigest,noticeDigest(a.docLink))
    assert.equal(a.digest,noticeDigest(item.text))
    assert.match(a.docLink,/^https:\/\/alidocs\.dingtalk\.com\/i\/nodes\/syntheticNode[A-D]$/u)
    assert.ok(!a.senderId&&!a.messageId&&!a.conversationId&&!a.onlineRef)
    links.add(a.docLink)
  }
  assert.equal(links.size,p.items.length)
})

test('name fallback excludes wrong dates, external files, hidden links, unreadable, unrelated or malformed nodes',async t=>{
  const f=fixture(t,[page([make('A'),...[{name:'不匹配'}, {createTime:now-10*86400000}, {createTime:now+86400000},
    {extension:'docx'}, {nodeType:'folder'}, {contentType:'FILE'}, {isShortcut:true}, {linkSourceInfo:{}},
    {accessible:false}, {canRead:false}, {deleted:true}, {name:'星桥周报 syntheticCreator'},
    {nodeId:'fake/../../'}, {docUrl:'https://example.org/i/nodes/syntheticNodeB'}, {docUrl:make('A').docUrl},
    {createTime:null}, {name:null}].map(p=>make('B',p))])])
  const p=await f.run()
  assert.equal(p.items.length,1)
  assert.ok(p.partial)
  assert.ok(resolveDingNotice(p.items[0].id).docLink.endsWith('syntheticNodeA'))
})
test('pagination loops and conflicting copies cannot invent a unique result',async t=>{
  const f=fixture(t,[page([make('A')],'same'),page([make('A',{name:'星桥周报第二版'}),make('C')],'same')])
  const p=await f.run()
  assert.ok(p.partial)
  assert.equal(p.items.length,1)
  assert.equal(f.calls.length,2)
})
test('partial page transport failure preserves earlier safe results, auth failures and account changes do not',async t=>{
  const f=fixture(t,[page([make('A')],'next'),new Error('network'),page([make('B')],'next'),new Error('403'),
    state=>{state.identity='changed'}])
  const p=await f.run()
  assert.equal(p.items.length,1)
  assert.ok(p.partial)
  await assert.rejects(f.run(),e=>e.details.reason==='ding-auth')
  await assert.rejects(f.run(),e=>e.details.reason==='ding-auth')
})
test('empty search, URL and cancelled task make no doc search requests',async t=>{
  const f=fixture(t,[])
  await assert.rejects(f.run('  '),e=>e.details.reason==='ding-query')
  await assert.rejects(f.run('https://example.org/x'),e=>e.details.reason==='ding-query')
  await assert.rejects(f.run('星桥周报',AbortSignal.abort()),{name:'AbortError'})
  assert.equal(f.calls.length,0)
})
