/** Weixin QR authentication with private provider tokens and explicit cancellation. */
import { randomUUID } from 'node:crypto'
import { record } from './normalize.ts'

import type { LoginView } from './types.ts'
export type { LoginView } from './types.ts'

/** Deployment-owned limits and permitted credential destinations. */
export interface LoginOptions {
  ttlMs: number
  requestTimeoutMs: number
  allowedOrigins: string[]
}

/** Authentication dependencies; fixtures replace all external operations. */
export interface LoginIO {
  fetch: typeof fetch
  now: () => number
  image: (content: string) => Promise<string>
  save: (result: { token: string; botId: string; userId: string; baseUrl: string }) => Promise<void>
}

interface Login {
  view: LoginView
  qr: string
  origin: string
  controller: AbortController
  polling?: Promise<LoginView>
}

/** Owns a single settings-page login; new attempts revoke the preceding QR. */
export class WeixinLogin {
  private current?: Login
  private closed = false
  private isClosed(): boolean { return this.closed }
  private readonly options: LoginOptions
  private readonly io: LoginIO

  constructor(options: LoginOptions, io: LoginIO) {
    this.options = options; this.io = io
    if (![options.ttlMs, options.requestTimeoutMs].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error('invalid login limits')
    for (const origin of options.allowedOrigins) this.origin(origin)
  }

  private origin(raw: string): string {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash
      || !this.options.allowedOrigins.includes(url.origin)) throw new Error('login service origin is not allowed')
    return url.origin
  }

  private view(login: Login): LoginView { return { ...login.view } }

  private resolve(id: string): Login {
    if (!this.current || this.current.view.id !== id) throw new Error('login attempt is no longer current')
    const login = this.current
    if (this.io.now() >= login.view.expiresAt && ['waiting', 'scanned', 'verification-required'].includes(login.view.state)) {
      login.controller.abort(); login.view.state = 'expired'; login.view.image = null
    }
    return login
  }

  private async request(login: Login, path: string, signal: AbortSignal, body?: object): Promise<Record<string, unknown>> {
    const response = await this.io.fetch(new URL(path, login.origin), {
      method: body ? 'POST' : 'GET', redirect: 'error',
      signal: AbortSignal.any([signal, login.controller.signal, AbortSignal.timeout(this.options.requestTimeoutMs)]),
      headers: { 'Content-Type': 'application/json', 'iLink-App-Id': 'bot', 'iLink-App-ClientVersion': String((2 << 16) | (4 << 8) | 6) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (!response.ok) throw new Error('Weixin login request failed')
    const result = record(await response.json())
    if ((result.ret !== undefined && result.ret !== 0) || (result.errcode !== undefined && result.errcode !== 0)) throw new Error('Weixin login request was rejected')
    return result
  }

  /** @param signal - browser cancellation during QR creation. @returns the QR image and safe progress only. */
  async start(signal: AbortSignal): Promise<LoginView> {
    if (this.closed) throw new Error('login service is closed')
    if (this.current?.view.state === 'saving') throw new Error('login is being saved')
    if (this.current) this.cancel(this.current.view.id)
    const login: Login = { view: { id: randomUUID(), state: 'waiting', image: null, expiresAt: this.io.now() + this.options.ttlMs },
      qr: '', origin: this.origin('https://ilinkai.weixin.qq.com'), controller: new AbortController() }
    this.current = login
    try {
      const result = await this.request(login, '/ilink/bot/get_bot_qrcode?bot_type=3', signal, { local_token_list: [] })
      if (typeof result.qrcode !== 'string' || !result.qrcode || typeof result.qrcode_img_content !== 'string' || !result.qrcode_img_content || result.qrcode_img_content.length > 8192) throw new Error('invalid Weixin QR response')
      signal.throwIfAborted(); login.controller.signal.throwIfAborted()
      const image = await this.io.image(result.qrcode_img_content)
      signal.throwIfAborted(); login.controller.signal.throwIfAborted()
      if (this.isClosed() || this.current !== login) throw new Error('login cancelled')
      login.qr = result.qrcode; login.view.image = image
      return this.view(login)
    } catch {
      login.view.state = signal.aborted || login.controller.signal.aborted ? 'cancelled' : 'error'
      login.view.image = null; login.qr = ''
      return this.view(login)
    }
  }

  /**
   * @param id - current browser attempt.
   * @param verifyCode - digits requested on the phone, or empty when absent.
   * @param signal - one poll lifetime.
   * @returns safe state; successful login stores its token before reporting confirmation.
   */
  async poll(id: string, verifyCode: string, signal: AbortSignal): Promise<LoginView> {
    const login = this.resolve(id)
    if (!['waiting', 'scanned', 'verification-required'].includes(login.view.state)) return this.view(login)
    if (verifyCode && !/^\d{1,12}$/.test(verifyCode)) throw new Error('verification code must contain digits')
    if (login.polling) return this.view(login)
    login.polling = this.performPoll(login, verifyCode, signal)
    try { return await login.polling } finally { delete login.polling }
  }

  private async performPoll(login: Login, verifyCode: string, signal: AbortSignal): Promise<LoginView> {
    try {
      const query = new URLSearchParams({ qrcode: login.qr })
      if (verifyCode) query.set('verify_code', verifyCode)
      const result = await this.request(login, `/ilink/bot/get_qrcode_status?${query}`, signal)
      signal.throwIfAborted(); login.controller.signal.throwIfAborted()
      if (this.closed || this.current !== login || this.io.now() >= login.view.expiresAt) {
        login.view.state = 'expired'; login.view.image = null; return this.view(login)
      }
      switch (result.status) {
        case 'wait': login.view.state = 'waiting'; break
        case 'scaned': login.view.state = 'scanned'; break
        case 'need_verifycode': login.view.state = 'verification-required'; break
        case 'expired': login.view.state = 'expired'; break
        case 'verify_code_blocked': login.view.state = 'blocked'; break
        case 'scaned_but_redirect': {
          if (typeof result.redirect_host !== 'string') throw new Error('invalid login redirect')
          login.origin = this.origin(`https://${result.redirect_host}`)
          login.view.state = 'scanned'; break
        }
        case 'confirmed': {
          if (typeof result.bot_token !== 'string' || !result.bot_token || typeof result.ilink_bot_id !== 'string' || !result.ilink_bot_id
            || typeof result.ilink_user_id !== 'string' || !result.ilink_user_id) throw new Error('incomplete login confirmation')
          const baseUrl = typeof result.baseurl === 'string' ? this.origin(result.baseurl) : login.origin
          login.view.state = 'saving'; login.view.image = null; login.qr = ''
          await this.io.save({ token: result.bot_token, botId: result.ilink_bot_id, userId: result.ilink_user_id, baseUrl })
          login.view.state = 'confirmed'; break
        }
        default: throw new Error('unsupported Weixin login status')
      }
    } catch (error) {
      // A transient status request failure must not revoke the QR. Keep its private
      // identifier on the host and report an interrupt to the owning page.
      if (login.view.state === 'saving') {
        login.view.state = 'error'
        throw error
      }
      if (login.controller.signal.aborted || signal.aborted) {
        if (login.view.state !== 'expired') login.view.state = 'cancelled'
      } else if (this.io.now() >= login.view.expiresAt) {
        login.view.state = 'expired'
      } else {
        throw error
      }
    }
    if (!['waiting', 'scanned', 'verification-required'].includes(login.view.state)) { login.view.image = null; login.qr = '' }
    return this.view(login)
  }

  /** @param id - current attempt. @returns cancelled state; a committed token write must settle instead of being falsely cancelled. */
  cancel(id: string): LoginView {
    const login = this.resolve(id)
    if (login.view.state === 'saving') throw new Error('login is being saved')
    if (login.view.state === 'confirmed') return this.view(login)
    login.controller.abort(); login.view.state = 'cancelled'; login.view.image = null; login.qr = ''
    return this.view(login)
  }

  /** Abort pending network operations and await any credential commit already started. */
  async dispose(): Promise<void> {
    this.closed = true
    const login = this.current
    if (!login) return
    if (login.view.state !== 'saving') this.cancel(login.view.id)
    await login.polling
  }
}
