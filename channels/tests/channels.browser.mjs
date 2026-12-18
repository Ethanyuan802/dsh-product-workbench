/** Synthetic browser-only settings preview. No host, network, credentials or provider login. */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PRODUCT_PM_PLAYWRIGHT || 'playwright')
const root = fileURLToPath(new URL('../../', import.meta.url))
const theme = process.env.CHANNEL_THEME
const out = process.env.CHANNEL_PREVIEW
if (out) mkdirSync(out, { recursive: true })
const { outputFiles } = await build({
  stdin: { contents: `
    import {createRoot} from 'react-dom/client'
    import {useSyncExternalStore} from 'react'
    import {ChannelsSection} from './channels/src/client/ChannelsSection.tsx'
    import {ChannelSettingsController} from './channels/src/client/controller.ts'
    import {zh} from './channels/src/client/locales.ts'
    const api = Object.fromEntries(['snapshot', 'saveDingTalk', 'updateAccount', 'retryAccount', 'retryDelivery', 'startWeixinLogin', 'pollWeixinLogin', 'cancelWeixinLogin']
      .map(name => [name, (...args) => window.rpc(name, args.filter(a => !(a instanceof AbortSignal)))]))
    const controller = window.controller = new ChannelSettingsController(api)
    function usePage(select) { return select(useSyncExternalStore(controller.store.subscribe, controller.store.getSnapshot)) }
    createRoot(document.querySelector('#app')).render(<ChannelsSection usePage={usePage} controller={controller} t={key => zh[key]}/>)
  `, loader: 'tsx', resolveDir: root },
  outfile: 'channels-preview.js', write: false, bundle: true, platform: 'browser', jsx: 'automatic', format: 'iife',
  define: { 'process.env.NODE_ENV': '"production"' },
  nodePaths: process.env.CHANNEL_UI_NODE_PATH ? [process.env.CHANNEL_UI_NODE_PATH] : [],
  plugins: [{ name: 'rc5-button', setup(plugin) {
    plugin.onResolve({ filter: /^@deepseek-ai\/dsh-client-ui-primitives$/ }, () => ({
      path: require.resolve('@deepseek-ai/dsh-client-ui-primitives/src/Button.tsx'),
    }))
  } }],
})
const browser = await chromium.launch({ executablePath: process.env.CHANNEL_CHROMIUM, headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 880 }, deviceScaleFactor: 1.5 })
  page.setDefaultTimeout(4000)
  const errors = [], requests = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => { requests.push(route.request().url()); return route.abort() })
  await page.setContent('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body><main><h2>钉钉与微信</h2><div id="app"></div></main></body></html>')
  if (theme) {
    for (const name of ['base.css', 'design-platform.css']) await page.addStyleTag({ content: readFileSync(join(theme, name), 'utf8') })
  }
  await page.addStyleTag({ content: `
    body { font-family:var(--dsw-font-family); color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-2); margin:0; }
    main { max-width:660px; margin:auto; padding:24px; } h2 {font-size:20px; font-weight:550; margin:0 0 12px;} button{font-family:inherit;}
  ` })
  await page.addStyleTag({ content: outputFiles.find(file => file.path.endsWith('.css')).text })
  const calls = [], ok = value => ({ ok: true, value })
  let account = { id: 'dingtalk:project', kind: 'dingtalk', enabled: true, allowSending: true, autoReply: true,
    configured: true, clientId: 'fixture', allowFrom: ['team-01', 'team-02'], groupPolicy: 'open',
    groupAllowFrom: [], applied: true, failedDeliveries: [], state: 'connected' }
  let failStop = false, failPoll = true, ttl = 60000, resolveSave
  await page.exposeFunction('rpc', async (name, args) => {
    calls.push([name, ...args])
    if (name === 'snapshot') return ok({ accounts: [structuredClone(account)], pollIntervalMs: 200 })
    if (name === 'updateAccount') {
      Object.assign(account, args[0])
      if (failStop) {
        account.applied = false
        return { ok: false, error: { code: 'productPmChannels/not-applied', details: { reason: 'stop' } } }
      }
      return ok()
    }
    if (name === 'retryDelivery') {
      assert.equal(args[0], 'weixin:demo')
      assert.equal(args[1], 'message-B')
      account.failedDeliveries = []
      account.state = 'session-created'
      return ok()
    }
    if (name === 'retryAccount') { account.applied = true; account.state = 'connected'; return ok() }
    if (name === 'saveDingTalk') { await new Promise(resolve => { resolveSave = resolve }); return ok() }
    if (name === 'startWeixinLogin') return ok({ id: 'fixture-' + calls.length, state: 'waiting', image: null, expiresAt: Date.now() + ttl })
    if (name === 'pollWeixinLogin') {
      if (failPoll) return { ok: false, error: { code: 'productPmChannels/failed' } }
      return ok({ id: args[0], state: 'confirmed', image: null, expiresAt: Date.now() + ttl })
    }
    throw new Error('Unexpected RPC ' + name)
  })
  await page.addScriptTag({ content: outputFiles.find(file => file.path.endsWith('.js')).text })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.locator('[name="' + name + '"]').first()
  const see = text => page.getByText(text, { exact: false }).first().waitFor()
  const screenshot = async name => {
    if (out) await page.screenshot({ path: join(out, name + '.png'), fullPage: true, animations: 'disabled' })
  }
  const fit = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth &&
    Array.from(document.querySelectorAll('button,textarea,select')).every(control => control.scrollWidth <= control.clientWidth + 1)), true)
  await see('已连接')
  await see('选择所有群也需 @机器人')
  await fit()
  await screenshot('01-渠道账号与应用配置')
  console.log('Q13 reception scope visible next to the DingTalk policy')
  const senders = field('allowFrom')
  for (const text of ['team-01，team-02', 'team-01,team-02', 'team-01\nteam-02', ' team-01，team-02,team-01\nteam-02 ']) {
    await senders.fill(text)
    await see('已识别 ID 数量 2')
    assert.deepEqual(await page.locator('section').first().locator('bdi').allTextContents(), ['team-01', 'team-02'])
    await button('保存连接设置').click()
    await page.waitForFunction(() => !window.controller.store.getSnapshot().saving)
    await page.waitForFunction(() => document.querySelector('[name="allowFrom"]').value === 'team-01\nteam-02')
    assert.deepEqual(calls.filter(c => c[0] === 'updateAccount').at(-1)[1].allowFrom, ['team-01', 'team-02'])
  }
  console.log('Z30 Chinese comma, ASCII comma, newline, mixed ID previews and saved arrays match')
  await senders.fill('未保存-甲，未保存-乙')
  account.state = 'session-created'
  await button('刷新连接状态').click()
  await see('已创建会话')
  assert.equal(await senders.inputValue(), '未保存-甲，未保存-乙')
  account.state = 'error'
  await button('刷新连接状态').click()
  await see('已连接')
  assert.equal(calls.filter(c => c[0] === 'retryAccount').length, 1)
  assert.equal(await senders.inputValue(), '未保存-甲，未保存-乙')
  console.log('Z34/Q08 drafts survive status changes, user refresh retries an exited account once')
  await field('allowSending').uncheck()
  assert.equal(await field('autoReply').isChecked(), false)
  assert.equal(await field('autoReply').isDisabled(), true)
  await see('请先允许回复')
  await button('保存连接设置').click()
  await see('自动回复已关闭')
  assert.equal(account.autoReply, false)
  console.log('Z32 reply switch clears auto-reply and saved state confirms it')
  await senders.fill('， , \n')
  await see('启用接收前')
  const before = calls.length
  await button('保存连接设置').click()
  assert.equal(await senders.evaluate(el => el === document.activeElement), true)
  assert.equal(calls.length, before)
  await screenshot('02-名单校验与回复设置')
  await senders.fill('team-01，team-02')
  await field('groupPolicy').selectOption('allowlist')
  await see('请至少填写一个允许的群 ID')
  await button('保存连接设置').click()
  assert.equal(await field('groupAllowFrom').evaluate(el => el === document.activeElement), true)
  await field('groupAllowFrom').fill('group-design，group-review')
  console.log('Z33 invalid lists focus the corresponding field without sending RPCs')
  failStop = true
  await button('保存连接设置').click()
  await see('旧连接停止失败')
  await see('设置已保存，尚未应用')
  await page.waitForFunction(() => !window.controller.store.getSnapshot().saving)
  assert.equal(await page.getByText('有未保存的修改').count(), 0)
  await screenshot('03-设置已保存但未应用')
  failStop = false
  await button('重新应用已保存的设置').click()
  await see('设置已保存并应用')
  assert.equal(account.applied, true)
  console.log('Q09 committed but unapplied warning and retry visible')
  await button('保存并保持断开').click()
  await see('请填写 AppKey')
  assert.equal(await field('clientId').evaluate(el => el === document.activeElement), true)
  await field('clientId').fill('synthetic')
  await button('保存并保持断开').click()
  await see('首次配置此账号需填写 AppSecret')
  await field('clientSecret').fill('synthetic-only')
  await button('保存并保持断开').click()
  await page.waitForFunction(() => window.controller.store.getSnapshot().saving)
  assert.equal(await button('取消登录').count(), 0)
  await page.evaluate(async () => {
    await window.controller.cancel()
    await window.controller.saveDingTalk({})
  })
  assert.equal(await button('保存并保持断开').isDisabled(), true)
  assert.equal(await field('clientSecret').inputValue(), '')
  assert.equal(calls.filter(c => c[0] === 'saveDingTalk').length, 1)
  assert.equal(await page.evaluate(() => JSON.stringify(window.controller.store.getSnapshot()).includes('synthetic-only')), false)
  resolveSave()
  await see('账号已保存并保持断开')
  console.log('Z31 delayed DingTalk save is independent of login and cannot be submitted twice')
  await button('生成微信二维码').click()
  await see('扫码状态查询中断')
  await screenshot('04-扫码查询中断与恢复')
  assert.equal(await button('生成微信二维码').isEnabled(), true)
  failPoll = false
  await button('继续查询').click()
  await see('登录已保存')
  const polls = calls.filter(c => c[0] === 'pollWeixinLogin')
  assert.equal(polls.length, 2)
  assert.equal(polls[0][1], polls[1][1])
  ttl = 350; failPoll = true
  await button('生成微信二维码').click()
  await see('扫码状态查询中断')
  await see('二维码已过期')
  assert.equal(await button('生成微信二维码').isEnabled(), true)
  ttl = 60000
  await button('生成微信二维码').click()
  await see('扫码状态查询中断')
  const last = calls.filter(c => c[0] === 'pollWeixinLogin').at(-1)[1]
  await button('生成微信二维码').click()
  await see('扫码状态查询中断')
  assert.notEqual(calls.filter(c => c[0] === 'pollWeixinLogin').at(-1)[1], last)
  failPoll = false
  await button('刷新连接状态').click()
  await see('登录已保存')
  console.log('Q12 interrupted poll can resume by same ID, refresh, expire or restart')
  account = { ...account, kind: 'weixin', id: 'weixin:demo', state: 'admission-failed',
    groupPolicy: 'disabled', allowFrom: ['local-demo'], failedDeliveries: ['message-B'] }
  await button('刷新连接状态').click()
  await see('待重试消息')
  await see('message-B')
  await screenshot('05-微信单条消息重试')
  await button('重试此条').click()
  await see('已创建本地会话，未发送回复')
  assert.equal(await button('重试此条').count(), 0)
  console.log('Q11 settings sends the selected delivery ID only, successful retry removes the row')
  await page.setViewportSize({ width: 360, height: 700 })
  await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
  await fit()
  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
  console.log('900px light / 360px dark fit; 0 page exceptions; 0 network requests')
} finally { await browser.close() }
