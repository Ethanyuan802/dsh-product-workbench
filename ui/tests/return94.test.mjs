// Isolated component checks. No host, model, filesystem RPC or DingTalk client.
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformSync } from 'esbuild'

const here=path=>fileURLToPath(new URL(path,import.meta.url))
const read=path=>readFileSync(here(path),'utf8')
const script=transformSync(read('../ding-return.jsx'),{loader:'jsx',format:'cjs'}).code
const css=read('../ding-return.css')
const receipt='11111111-2222-4333-a444-555555555555'
const base={receipt,online:false,fileName:'修订副本.xlsx',changes:[{status:'done'}],unresolved:[]}

test('A return offer requires a complete edit, a specific named output and a receipt, without exposing the receipt',()=>{
  const mod={exports:{}}
  new Function('module','require',script)(mod,k=>k==='react'?{...React,useLayoutEffect:React.useEffect}:css)
  const render=(patch={})=>renderToStaticMarkup(React.createElement(mod.exports.DingReturn,
    {...base,t:zh=>zh,call:()=>assert.fail('render must not contact the host'),...patch}))
  for(const patch of [{receipt:null},{receipt:'old'},{fileName:' '},{changes:[]},{unresolved:['未确认']},
    ...['pending','failed','conflict','unknown'].map(status=>({online:true,changes:[{status:'done'},{status}]}))]){
    assert.equal(render(patch),'')
  }
  assert.match(render(),/发回钉钉/)
  assert.match(render({online:true}),/通知原会话/)
  assert(!render().includes(receipt))
})

const runner=process.env.PRODUCT_PM_PLAYWRIGHT
const chrome=process.env.KNOWLEDGE_CHROMIUM||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const skip=(!runner||!existsSync(chrome))?'Set PRODUCT_PM_PLAYWRIGHT and KNOWLEDGE_CHROMIUM for offline browser checks':false

test('Return dialog rejects stale previews, stale credentials and duplicate confirmations offline',{skip},async t=>{
  const {chromium}=createRequire(import.meta.url)(runner)
  const browser=await chromium.launch({headless:true,executablePath:chrome,
    args:['--disable-background-networking','--disable-component-update','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']})
  t.after(()=>browser.close())
  const page=await browser.newPage({offline:true,acceptDownloads:false,serviceWorkers:'block',viewport:{width:320,height:390}})
  const errors=[]
  page.on('request',()=>errors.push('Unexpected network request'))
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(3500)
  await page.setContent('<div class="pm-ui pm-dt"><div id="app" class="dt-buttons"></div></div>')
  for(const file of ['../workbench.css','../ding-task.css'])await page.addStyleTag({content:read(file)})
  for(const file of ['react/umd/react.production.min.js','react-dom/umd/react-dom.production.min.js'])
    await page.addScriptTag({content:read('../../node_modules/'+file)})
  await page.evaluate(({script,css,base})=>{
    const mod={exports:{}}
    new Function('module','require',script)(mod,k=>k==='react'?React:css)
    const root=ReactDOM.createRoot(document.querySelector('#app'))
    const source={type:'group',id:'00000000-0000-4000-8000-000000000001',name:'示例小组',source:'唐明 · 2026-11-10 12:15'}
    window.second={...source,id:'00000000-0000-4000-8000-000000000002',name:'审核小组',source:'唐平 · 2026-11-12 13:15'}
    window.ticket={kind:'local',fileName:base.fileName,token:'00000000-0000-4000-8000-000000000003',
      version:'副本摘要 000000000001',account:'示例账号 · 测试组织',expiresAt:Date.now()+120000,sources:[source]}
    window.calls=[]
    window.preview=()=>ticket
    function call(action,input,signal){
      calls.push({action,input,signal})
      if(action==='omniReturnPreview')return preview()
      if(action==='omniReturnStatus')return {status:'blocked'}
      if(action==='omniReturnConfirm')return new Promise(resolve=>window.finish=resolve)
      throw Error('Unexpected action')
    }
    window.render=patch=>ReactDOM.flushSync(()=>root.render(React.createElement(mod.exports.DingReturn,
      {...base,t:zh=>zh,call,...patch})))
    render()
  },{script,css,base})
  const q=key=>page.locator('[data-ding=return-'+key+']')
  const button=q('preview'),confirm=q('confirm'),dialog=q('dialog'),result=q('result')
  const sends=()=>page.evaluate(()=>calls.filter(c=>c.action==='omniReturnConfirm').map(c=>c.input))
  const closed=()=>dialog.waitFor({state:'detached'})

  await t.test('Cancellation and an edit switch invalidate delayed previews before the reply can reach the UI',async()=>{
    await page.evaluate(()=>window.preview=()=>new Promise(resolve=>window.delayed=resolve))
    await button.click()
    await q('cancel').click()
    await closed()
    await page.evaluate(()=>{delayed(ticket);window.preview=()=>new Promise(resolve=>window.delayed=resolve)})
    await button.click()
    await page.evaluate(()=>{render({receipt:'00000000-0000-4000-8000-000000000004'});delayed(ticket)})
    await closed()
    assert(await page.evaluate(()=>calls.length===2&&calls.every(c=>c.signal.aborted)))
    assert.equal(await confirm.count(),0)
    assert.deepEqual(await sends(),[])
  })

  await t.test('Malformed, mismatched, unverified or expired tickets do not expose confirmation',async()=>{
    for(const bad of ['wrong-name','bad-link','blank-account','empty','same-name','same-id','expired','unknown-kind']){
      await page.evaluate(bad=>{
        const s=ticket.sources[0],online=bad==='bad-link'
        const variants={'wrong-name':{fileName:'旧稿.xlsx'},'blank-account':{account:'  '},empty:{sources:[]},
          'same-name':{sources:[s,{...second,name:'示例 小组'}]},'same-id':{sources:[s,{...second,id:s.id}]},
          expired:{expiresAt:Date.now()-10},'unknown-kind':{kind:'other'},
          'bad-link':{kind:'online',link:'https://alidocs.dingtalk.com.example.test/x'}}
        window.preview=()=>({...ticket,...variants[bad]})
        render({online})
      },bad)
      await button.click()
      await result.waitFor()
      assert.equal(await result.getAttribute('data-status'),'blocked')
      assert.equal(await confirm.count(),0)
    }
    assert.deepEqual(await sends(),[])
  })

  await t.test('Dismissing a multi-chat review clears the selection. Enter and scripted clicks are inert',async()=>{
    await page.evaluate(()=>window.preview=()=>({...ticket,sources:[...ticket.sources,second]}))
    await button.click()
    await q('source').last().check()
    await confirm.press('Enter')
    await confirm.evaluate(el=>el.click())
    assert.deepEqual(await sends(),[])
    await page.keyboard.press('Escape')
    await closed()
    await button.click()
    await confirm.waitFor()
    assert(await confirm.isDisabled())
    assert.equal(await dialog.locator('input:checked').count(),0)
    assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.querySelector('.dt-return-body').scrollWidth<=el.querySelector('.dt-return-body').clientWidth))
    assert(await confirm.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight))
    assert(!await dialog.evaluate(el=>el.innerHTML.includes(ticket.token)||el.innerHTML.includes(second.id)))
    await q('cancel').click()
  })

  await t.test('Expiry is rechecked synchronously, even before a background timer runs',async()=>{
    await page.evaluate(()=>window.preview=()=>ticket)
    await button.click()
    await confirm.waitFor()
    await page.evaluate(()=>{window.clock=Date.now;Date.now=()=>ticket.expiresAt+1})
    await confirm.click()
    await page.evaluate(()=>{Date.now=clock})
    assert.match(await result.innerText(),/过期/)
    assert.deepEqual(await sends(),[])
  })

  await t.test('A double click submits once. An uncertain result followed by a blocked query never offers to resend',async()=>{
    await page.evaluate(()=>window.preview=()=>({...ticket,sources:[...ticket.sources,second]}))
    await button.click()
    await q('source').last().check()
    await confirm.dblclick()
    await page.keyboard.press('Escape')
    assert(await q('cancel').isDisabled())
    assert(await confirm.isDisabled())
    const expected=await page.evaluate(()=>[{token:ticket.token,sourceId:second.id,confirmed:true}])
    assert.deepEqual(await sends(),expected)
    await page.evaluate(()=>finish({status:'unknown'}))
    await closed()
    await page.evaluate(()=>{render({receipt:null});render()})
    assert.equal(await button.count(),0)
    await q('status').click()
    await page.locator('[data-ding=return-result][data-status=unknown]').waitFor()
    assert.match(await result.innerText(),/原会话核实/)
    assert.equal(await button.count(),0)
    assert.equal(await confirm.count(),0)
    assert.deepEqual(await sends(),expected)
    assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.action==='omniReturnStatus').map(c=>c.input)),[{receipt}])
    assert.deepEqual(errors,[])
  })
})
