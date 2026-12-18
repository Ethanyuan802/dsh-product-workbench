import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { draftStore, chooseWorkspace, shortLocation, launch, preparePrompt, projectSession, readBaseline, weeklyBody, weeklyIssue } from '../workflows.js'
import { zh, en, entries } from '../locales.js'

const t = key => zh[key]
const A = { workspaceId: 'A', path: '/A', sessionIds: ['s1', 's2'] }
const B = { workspaceId: 'B', path: '/B', sessionIds: ['s3'] }
const sessions = { byId: {
  s1: { id: 's1', cwd: '/A', blank: false, updatedAt: 20 },
  s2: { id: 's2', cwd: '/A', blank: true, updatedAt: 90 },
  s3: { id: 's3', cwd: '/B', blank: false, updatedAt: 30 },
} }

test('Explicit project selection wins over recency, blank and archived sessions are not offered', () => {
  assert.equal(chooseWorkspace([A, B], sessions, []), B)
  assert.equal(chooseWorkspace([A, B], sessions, [], 'A'), A)
  assert.equal(projectSession(A, sessions, []).id, 's1')
  assert.equal(projectSession(A, sessions, ['s1']), undefined)
  assert.equal(projectSession({ ...B, path: '/C' }, sessions, []), undefined)
})

test('Only the current selection reaches a new prompt, old sessions and other versions stay out', () => {
  const draft = '排期'
  const files = [{ path: '项目_PRD_v1.docx' }]
  const selected = preparePrompt(t, { draft, scope: 'files', files })
  assert.match(selected, /项目_PRD_v1\.docx/u)
  assert.doesNotMatch(selected, /v2|\/Users\//u)
  const clean = preparePrompt(t, { draft, scope: 'input', files })
  assert.equal(clean, draft + '\n\n' + zh['scope.inputText'])
  assert.doesNotMatch(clean, /\.docx/u)
  assert.match(preparePrompt(t, { scope: 'project' }), /每项新增事实/u)
  assert.throws(() => preparePrompt(t, { scope: 'files', files, review: true }), /INVALID_FILE/u)
  for (const path of ['../escape.docx', '/absolute.docx', 'C:\\root.docx', '\\share', 'test\n.docx', 'a/./b']) {
    assert.throws(() => preparePrompt(t, { scope: 'files', files: [{ path }] }), /INVALID_FILE/u)
  }
})

test('Start a fresh pinned RC5 session with a retained binding and preserve any existing draft', async () => {
  const log = []
  let result = 'applied'
  const ctx = {
    layout: { beginNavigation: () => new AbortController().signal },
    sessions: {
      create: async opts => { log.push(opts); return 's3' },
      list: { getSnapshot: () => sessions },
      retain: () => ({ release: () => log.push('release') }),
      binding: id => ({ sessionId: id }),
    },
    conversation: { input: { requestDraftInitialization: (binding, opts) => { log.push([binding.sessionId, opts]); return result } } },
    uiWorkspace: { openSession: id => log.push(['open', id]) },
  }
  const launchTask = () => launch(ctx, B, 'task-roadmap', 'schedule', new AbortController().signal)
  await launchTask()
  assert.deepEqual(log, [
    { workspaceId: 'B', agentPreset: 'task-roadmap' },
    ['s3', { prompt: 'schedule', whenDraftExists: 'keep' }],
    ['open', 's3'], 'release',
  ])
  result = 'preserved'
  log.length = 0
  await assert.rejects(launchTask(), /DRAFT_EXISTS/u)
  assert.equal(log.at(-1), 'release')
  assert.equal(log.length, 3)
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(launch(ctx, A, 'task-roadmap', '', abort.signal), { name: 'AbortError' })
  assert.equal(log.length, 3)
})

test('One-shot recovery tears down the workspace stream after the first baseline', async () => {
  let closed = false
  const remote = { workspace: { async *follow(signal) {
    try { yield { type: 'baseline', value: { items: [A] } } }
    finally { closed = signal.aborted }
  } } }
  const snapshot = await readBaseline(remote, new AbortController().signal)
  assert.deepEqual(snapshot.items, [A])
  assert.equal(closed, true)
  assert.equal(snapshot.recovered, true)
  await assert.rejects(readBaseline({ workspace: { async *follow() { yield { type: 'upsert' } } } }, new AbortController().signal))
})

test('Weekly copy requires a single complete dated body and excludes delivery notes', () => {
  const body = '报告周期 2026-12-14 至 2026-12-20\n本周进展\n需求已核实。'
  const block = '\x60\x60\x60text\n' + body + '\n\x60\x60\x60'
  const read = (text, seq = 7) => weeklyBody({ locations: { getTurn: () => [0] }, nodes: { get: () => ({
    kind: 'turn-tail', data: { closing: { finalNode: { seq: 7, messageId: 'answer' }, blocks: [{ kind: 'text', text }] } },
  }) } }, 2, seq)
  assert.equal(read('周报正文\n' + block + '\n交付说明 附件路径 /Users/fixture/file.docx'), body)
  for (const text of [block + '\n' + block, body, block.replace('需求已核实', '附件路径'), block.slice(0, -1)]) assert.equal(read(text), '')
  assert.equal(read(block, 5), '')
})

test('Bilingual entries and template previews reflect the shipping catalog', async () => {
  const catalog = JSON.parse(await readFile(new URL('../../office/assets/presentation-templates/catalog.json', import.meta.url), 'utf8'))
  assert.equal(entries.length, 9)
  assert.deepEqual(Object.keys(en), Object.keys(zh))
  for (const words of [en, zh]) {
    assert.equal(new Set(entries.map(entry => words[entry.id + '.name'])).size, 9)
    for (const value of Object.values(words)) assert.ok(value.trim())
    for (const item of catalog.templates) {
      const outline = words['material-' + item.id + '.outline'].split('\n')
      assert.equal(outline.length, item.slides.length)
      if (words === zh) assert.deepEqual(outline, item.slides.map(slide => slide.title))
    }
  }
  assert.match(zh['task-roadmap.format'], /Excel 排期/u)
  assert.match(zh['material-rd-acceptance.format'], /17 页/u)
  assert.match(en.WRITE_FAILED, /Save failed/u)
})

test('Home location avoids account names and preserves the final folder', () => {
  assert.deepEqual(shortLocation('/Users/tester/Project B'), { parent: '', leaf: 'Project B' })
  assert.deepEqual(shortLocation('/home/tester/Projects/Project B'), { parent: 'Projects', leaf: 'Project B' })
  assert.deepEqual(shortLocation('C:\\Users\\tester\\Project A'), { parent: '', leaf: 'Project A' })
})

test('U09 weekly copy rejects misplaced local references, attachments and period-free drafts', () => {
  function read(body) {
    const closing = { finalNode: { seq: 3, messageId: 'answer' },
      blocks: [{ kind: 'text', text: '\x60\x60\x60text\n' + body + '\n\x60\x60\x60' }] }
    return weeklyBody({ locations: { getTurn: () => [0] },
      nodes: { get: () => ({ kind: 'turn-tail', data: { closing } }) } }, 1, 3)
  }
  const report = '工作周报｜12月1日至12月4日\n本周完成测试。\n下周核对样件。'
  for (const bad of ['\\\\nas\\个人目录\\评审.txt', 'file:///private/tmp/附件.pdf',
    '%2FUsers%2Ftest%2FDownloads', '～/不应带出的资料.pdf', '附件：对比稿.pdf', '~/Downloads/记录.txt',
    '附：/data/项目/材料.txt', '附：/私有目录/项目/更新.txt', '附：%252Fdata%252F项目%252F材料.txt',
    'D:/草稿/进展.txt', '交付说明 另存为新稿', '字体检查 缺失字体']) {
    assert.equal(read(report + '\n' + bad), '', bad)
  }
  for (const empty of ['周报\n完成 1.2 版本验收', '项目周报\n本周完成 3/4 项需求', '周报\n本周投入 1.5 人日',
    '周报 v1.2\n开发完成。', '周报\n3/4 项需求完成', '报告周期', '周报', '周报\n待补', '本周', 'Week', 'weekend\nnotes', '报告周期：待补充\n讨论稿']) {
    assert.equal(read(empty), '', empty)
  }
  for (const good of [report, report + '\n参考 https://example.org/home/users/guide', '工作周报（12.01）\n完成走查。',
    '周报\n报告周期：12/01–12/07\n完成 3/4 项需求，投入 1.5 人日。', '工作周报 12.1-12.7\n通过 1.2 版本验收。',
    '周报\n12/1 至 12/7\n已完成 3/4 项。', '2026-12-14 至 2026-12-20\n完成两次评审。', 'Weekly report · Dec 14–20\nUpdated the schedule.', '第 46 周工作进展\n已完成走查。']) {
    assert.equal(read(good), good)
  }
})

test('U07 isolates unsent text by workspace identity, folder and task and expires removed projects', () => {
  const drafts = draftStore()
  const a = drafts.forProject(A), b = drafts.forProject(B)
  a.set('requirements', '甲需求')
  a.set('report', '甲周报')
  b.set('requirements', '乙需求')
  assert.equal(drafts.forProject({...A, path:B.path}).get('requirements'), undefined)
  assert.equal(drafts.forProject({...B, path:A.path}).get('requirements'), undefined)
  assert.equal(drafts.forProject({...A}).get('requirements'), '甲需求')
  assert.equal(drafts.forProject({...B}).get('requirements'), '乙需求')
  a.delete('requirements')
  assert.equal(a.get('requirements'), undefined)
  assert.equal(a.get('report'), '甲周报')
  drafts.retain([B])
  assert.equal(a.get('report'), undefined)
  assert.equal(b.get('requirements'), '乙需求')
})

test('U09 a task timestamp alone is not the reporting window', () => {
  const read = body => weeklyBody({locations:{getTurn:()=>[1]},nodes:{get:()=>({kind:'turn-tail',data:{closing:{
    finalNode:{messageId:'ok',seq:1},blocks:[{kind:'text',text:'\x60\x60\x60text\n'+body+'\n\x60\x60\x60'}]
  }}})}},1,1)
  for (const body of ['我的周报\n12月2日完成工作。','周报\n2026-12-02 完成归档。','Weekly report\nDec 14 completed work.',
    '工作周报（12.01）\nhttps://example.org/guide请参考/Users/guest/work/demo.txt']) assert.equal(read(body),'')
  for (const body of ['周报\n12月2日至6日\n已完成走查。','周报｜2026年12月2日\n完成两项。','工作周报\n统计周期 12月28日至1月3日\n本周通过。'])
    assert.equal(read(body),body)
})

test('New chat stages only chosen attachments after initializing the draft and rolls back rejected batches', async () => {
  for (const scenario of ['ok','noAccess','busy','partial','declined','navigation','oversize','moved']) {
    const events = []
    const binding = { ctx: {}, session: { getSnapshot: () => ({ subagent: null }), projections: {
      faceOf: () => ({ getSnapshot: () => ({ mediaTypes:['image/png'], maxImageBytes:10 }) })
    } } }
    const ctx = {
      layout:{ beginNavigation: () => new AbortController().signal },
      sessions:{ create: async () => 's', binding: () => binding,
        list:{ getSnapshot: () => ({ byId:{ s:{ cwd: scenario === 'moved' ? '/B' : '/A' } } }) },
        retain: () => ({ ready:Promise.resolve(binding), release:() => events.push('release') }) },
      uiSession:{ whenAccess: (_, action, cb) => {
        assert.equal(action, 'fileUploads/upload')
        return scenario === 'noAccess' ? () => {} : cb()
      } },
      conversation:{
        input:{
          requestDraftInitialization: (_, {prompt}) => { events.push(prompt); return scenario === 'busy' ? 'preserved' : 'applied' },
          for: () => ({
            addAttachments: ids => { events.push(ids.join(',')); return scenario !== 'declined' },
            removeAttachment: id => { events.push('remove:'+id); return true }
          })
        },
        createDrafts: (_, [file]) => {
          if (scenario === 'partial' && file.name === 'b') throw Error('failed')
          events.push('stage:'+file.name)
          return [{id:file.name}]
        },
        releaseDraftAttachment: id => events.push('free:'+id)
      },
      uiWorkspace:{ openSession: () => { if (scenario === 'navigation') throw Error('failed'); events.push('open') } }
    }
    const attempt = launch(ctx, A, 'standard', 'draft', new AbortController().signal, false,
      [{ name:'a', type:'text/plain' }, { name:'b', type:'image/png',size:scenario==='oversize'?11:5 }])
    if (scenario === 'ok') {
      await attempt
      assert.deepEqual(events,['draft','stage:a','stage:b','a,b','open','release'])
    } else {
      await assert.rejects(attempt)
      if (scenario === 'oversize') assert.deepEqual(events, [])
      else assert.equal(events.at(-1),'release')
      assert.ok(!events.includes('open'))
      const count = scenario === 'partial' ? 1 : ['declined','navigation'].includes(scenario) ? 2 : 0
      assert.equal(events.filter(x => x.startsWith('stage:')).length,count)
      assert.equal(events.filter(x => x.startsWith('free:')).length,count)
      assert.equal(events.filter(x => x.startsWith('remove:')).length,scenario === 'navigation' ? 2 : 0)
    }
  }
})

test('Review plans pin versions, preserve ordered baseline, bound decision and split mixed formats into valid batches', () => {
  const files = Array.from({length: 13}, (_, i) => ({
    path: i === 1 ? '签字.pdf' : i + '.docx', version: 'v' + i, workspaceId: 'A', workspacePath: '/Users/private',
    ...(i === 2 ? {archived:true} : {}),
  }))
  const review = (files, draft = '') => preparePrompt(t, {scope: 'files', files, review: true, draft})
  const prompt = review(files, '暂缓扩围，仅保留两家门店')
  assert.doesNotMatch(prompt, /Users|private/)
  assert.match(prompt, /office_review_files/)
  const groups = JSON.parse(prompt.split('\n\n').at(-1))
  assert.deepEqual(groups.map(row => row.files.length), [12,2])
  assert.deepEqual(groups.map(row => row.files[0]), [{path:'0.docx',version:'v0'},{path:'0.docx',version:'v0'}])
  assert.equal(groups[0].files[2].archived, true)
  assert.equal(groups[0].compare, undefined)
  assert.equal(groups[1].compare, true)
  assert.equal(groups[1].decision, '暂缓扩围，仅保留两家门店')
  assert.equal(groups[1].files[1].version, 'v12')
  assert.equal(JSON.parse(review(files.slice(0,2)).split('\n\n').at(-1))[0].compare, undefined)
  assert.throws(() => review([files[0],files[0]]), /INVALID_FILE/)
  assert.throws(() => review([files[0],{...files[1], version:undefined}]), /VERSION_UNKNOWN/)
  assert.throws(() => review([files[0],{...files[1], workspaceId:'B'}]), /INVALID_FILE/)
  assert.throws(() => review([files[0],{...files[1], path:'image.png'}]), /INVALID_FILE/)
  assert.doesNotThrow(() => review(files,'🌱'.repeat(800)))
  assert.throws(() => review(files,'🌱'.repeat(801)), /REVIEW_TOO_LONG/)
  assert.deepEqual(JSON.parse(preparePrompt(t,{scope:'files',files:[files[0]]}).split('\n\n').at(-1)),[{path:'0.docx',version:'v0'}])
})

test('Cancellation releases retained references without waiting for a hung create, binding or final version check', async () => {
  for (const phase of ['create','ready','check']) {
    const pending = Promise.withResolvers(), started = Promise.withResolvers()
    const delay = () => { started.resolve(); return pending.promise }
    const events = []
    const ctx = {
      layout:{beginNavigation:()=>new AbortController().signal},
      sessions:{
        create:()=>phase==='create'?delay():Promise.resolve('s1'),
        list:{getSnapshot:()=>sessions},
        retain:()=>({ready:phase==='ready'?delay():Promise.resolve({}), release:()=>events.push('release')}),
        binding:()=>({}),
      },
      conversation:{input:{requestDraftInitialization:()=>events.push('initialize')}},
      uiWorkspace:{openSession:()=>events.push('open')},
    }
    const abort = new AbortController()
    const attempt = launch(ctx,A,'standard','draft',abort.signal,false,phase==='ready'?[{type:'text/plain'}]:[],phase==='check'?delay:undefined)
    await started.promise
    abort.abort(new DOMException('timeout','TimeoutError'))
    let timer
    try {
      await assert.rejects(Promise.race([attempt,new Promise((_, reject) => {timer=setTimeout(()=>reject(Error('hung')),300)})]),/TIMEOUT/)
    } finally { clearTimeout(timer) }
    pending.resolve(phase==='create'?'s1':{})
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(events,phase==='create'?[]:['release'])
  }
})

test('Known image limits block before create. Discovered limits and rejected attachments reuse only the owned blank', async () => {
  let count=0, draft='', allow=false
  const requests=[], opened=[], registered=[]
  const limits={mediaTypes:['image/png'],maxImageBytes:10,maxImagesPerMessage:2,maxMessageImageBytes:14}
  const binding={ctx:{},session:{getSnapshot:()=>({subagent:null}),projections:{faceOf:()=>({getSnapshot:()=>limits})}}}
  const byId={}
  const ctx={
    layout:{beginNavigation:()=>new AbortController().signal},
    sessions:{
      list:{getSnapshot:()=>({byId})}, binding:id=>byId[id]&&binding,
      create:async options=>{
        requests.push(options)
        const id=options.sessionId??'owned'+(++count)
        byId[id]={cwd:A.path,blank:true}
        return id
      },
      retain:()=>({ready:Promise.resolve(binding),release:()=>{}}),
    },
    conversation:{
      input:{
        requestDraftInitialization:(_,opts)=>{if(draft)return 'preserved';draft=opts.prompt;return 'applied'},
        for:()=>({
          state:{getSnapshot:()=>({phase:'plain',draft,attachmentIds:[],occurrences:[]})},
          setDraft:value=>{draft=value},addAttachments:()=>allow,removeAttachment:()=>true,
        }),
      },
      createDrafts:()=>[{id:'upload'}],releaseDraftAttachment:id=>registered.push(id),
    },
    uiSession:{whenAccess:(_,action,fn)=>fn()},
    uiWorkspace:{openSession:id=>opened.push(id)},
  }
  const enter = (...sizes) => launch(ctx,A,'standard','draft',new AbortController().signal,false,
    sizes.map(size=>({type:'image/png',size})))
  await assert.rejects(enter(11),/IMAGE_LIMIT/)
  assert.equal(draft,'')
  assert.equal(requests.length,1)
  await assert.rejects(enter(8,8),/IMAGE_LIMIT/)
  await assert.rejects(enter(1,1,1),/IMAGE_LIMIT/)
  assert.equal(requests.length,1)
  await assert.rejects(enter(8),/ATTACH_FAILED/)
  assert.equal(draft,'')
  assert.deepEqual(registered,['upload'])
  allow=true
  await enter(8)
  assert.equal(draft,'draft')
  assert.equal(count,1)
  assert.deepEqual(opened,['owned1'])
  assert.deepEqual(requests.map(r=>r.sessionId),[undefined,'owned1','owned1'])
  // A successful handoff consumes the retry. Other blanks are never requested.
  draft=''
  await enter(5)
  assert.equal(count,2)
})

test('A changed version during preparation prevents initialization, staging and navigation',async()=>{
  const events=[]
  const ctx={
    layout:{beginNavigation:()=>new AbortController().signal},
    sessions:{create:async()=>'s1',list:{getSnapshot:()=>sessions},retain:()=>({release:()=>events.push('release')})},
    conversation:{input:{requestDraftInitialization:()=>events.push('init')}},
    uiWorkspace:{openSession:()=>events.push('open')},
  }
  await assert.rejects(launch(ctx,A,'standard','draft',new AbortController().signal,false,[],async()=>{
    events.push('verify')
    throw Error('WORKSPACE_CHANGED')
  }),/WORKSPACE_CHANGED/)
  assert.deepEqual(events,['verify','release'])
})

test('Weekly copy accepts extension prose but blocks actual file references, invalid dates and reversed ranges',()=>{
  function check(period,line='修复 .pdf 文件打开问题。'){
    const body=period+'\n'+line
    const closing={finalNode:{messageId:'answer',seq:1},blocks:[{kind:'text',text:'\x60\x60\x60text\n'+body+'\n\x60\x60\x60'}]}
    const snapshot={locations:{getTurn:()=>[1]},nodes:{get:()=>({kind:'turn-tail',data:{closing}})}}
    return [weeklyBody(snapshot,1,1)===body,weeklyIssue(snapshot,1,1)]
  }
  for(const valid of ['报告周期 2026-12-14 至 2026-12-20','2024年2月29日至3月3日','12月28日至1月3日','2026/12/29–2027/01/02','Weekly report · Dec 14–20'])
    assert.deepEqual(check(valid),[true,''],valid)
  for(const text of ['附件：签字.pdf','下载到 /Users/test/file.docx','请检查 docs/readme.xlsx','D:\\temp\\a.pdf'])
    assert.deepEqual(check('周报 12.1-12.7',text),[false,''],text)
  for(const invalid of ['报告周期 2026-02-30 至 2026-02-31','2026年2月29日至3月3日','报告周期 2026/04/31','工作周报（13.1）','Weekly report · Feb 30–31'])
    assert.deepEqual(check(invalid),[false,'WEEKLY_DATE_INVALID'],invalid)
  for(const reversed of ['2026-12-20 至 2026-12-14','12月20日至14日','2026/12/29–2026/01/02','Weekly report · Dec 20–14'])
    assert.deepEqual(check(reversed),[false,'WEEKLY_DATE_ORDER'],reversed)
})
