/** Browser operation owner; only safe snapshots enter its observable store. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RemoteResult, TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type { AccountUpdate, AccountView, DingTalkSettings, LoginView } from '../types.ts'
import type { ChannelLocaleKey } from './locales.ts'

type Api = TypertClientRemote['productPmChannels']
export interface ChannelPageState {
  accounts: AccountView[]
  login: LoginView | null
  loading: boolean
  saving: boolean
  loginBusy: boolean
  interrupted: boolean
  readFailed: boolean
  loginError: ChannelLocaleKey | null
  notice: { target: string; key: ChannelLocaleKey; failed: boolean } | null
}

function value<T>(result: RemoteResult<T>): T {
  if (!result.ok) throw result.error
  return result.value
}

function writeError(error: unknown): ChannelLocaleKey {
  if (error && typeof error === 'object' && 'code' in error) {
    if (error.code === 'productPmChannels/cleanup-failed') return 'cleanupFailed'
    if (error.code === 'productPmChannels/not-saved') return 'notSaved'
    if (error.code === 'productPmChannels/not-applied') {
      const reason = 'details' in error && (error.details as { reason?: string })?.reason
      return reason === 'stop' ? 'stopFailed' : 'startFailed'
    }
  }
  return 'saveFailed'
}

export const liveLogin = (login: LoginView | null) =>
  !!login && ['waiting', 'scanned', 'verification-required', 'saving'].includes(login.state)

/** Owns RPC cancellation, refresh ordering and QR polling independently of React renders. */
export class ChannelSettingsController {
  readonly store = createSnapshotStore<ChannelPageState>({
    accounts: [], login: null, loading: true, saving: false, loginBusy: false,
    interrupted: false, readFailed: false, loginError: null, notice: null,
  })
  private readonly api: Api
  private lifetime = new AbortController()
  private loginLife?: AbortController
  private pollTimer?: ReturnType<typeof setTimeout>
  private expiryTimer?: ReturnType<typeof setTimeout>
  private pollIntervalMs = 1000
  private readRevision = 0
  private active(signal?: AbortSignal): boolean { return !this.lifetime.signal.aborted && !signal?.aborted }

  constructor(api: Api) { this.api = api }

  /** Only a user refresh retries exited transports. Reading a snapshot after a save is side-effect free. */
  async refresh(recover = false): Promise<void> {
    const revision = ++this.readRevision
    if (recover) this.resume()
    try {
      const result = value(await this.api.snapshot())
      if (!this.active() || revision !== this.readRevision) return
      this.pollIntervalMs = result.pollIntervalMs
      this.store.update(s => { s.accounts = result.accounts; s.loading = false; s.readFailed = false })
      if (recover) {
        for (const row of result.accounts) {
          if (row.enabled && row.applied && (row.state === 'error' || row.state === 'stopped')) await this.retryAccount(row.id)
        }
      }
    } catch {
      if (this.active() && revision === this.readRevision) this.store.update(s => { s.loading = false; s.readFailed = true })
    }
  }

  private async write(target: string, work: () => Promise<RemoteResult<void>>, success: ChannelLocaleKey): Promise<boolean> {
    if (this.store.getSnapshot().saving || !this.active()) return false
    this.store.update(s => { s.saving = true; s.notice = null })
    try {
      value(await work())
      if (this.active()) this.store.update(s => { s.notice = { target, key: success, failed: false } })
      return true
    } catch (error) {
      const key = success === 'retriedDelivery' ? 'retryFailed' : writeError(error)
      if (this.active()) this.store.update(s => { s.notice = { target, key, failed: true } })
      // Report the committed draft separately from whether the transport applied it.
      return key === 'stopFailed' || key === 'startFailed'
    } finally {
      if (this.active()) await this.refresh()
      if (this.active()) this.store.update(s => { s.saving = false })
    }
  }

  saveDingTalk(input: DingTalkSettings) {
    return this.write('ding', () => this.api.saveDingTalk(input), 'dingSaved')
  }
  update(input: AccountUpdate) {
    return this.write(input.id, () => this.api.updateAccount(input), 'applied')
  }
  retryAccount(id: string) {
    return this.write(id, () => this.api.retryAccount(id), 'applied')
  }
  retryDelivery(id: string, deliveryId: string) {
    return this.write(id, () => this.api.retryDelivery(id, deliveryId), 'retriedDelivery')
  }

  private stopPolling(): void {
    clearTimeout(this.pollTimer)
    clearTimeout(this.expiryTimer)
    this.loginLife?.abort()
  }

  private expire(login: LoginView, controller: AbortController): void {
    if (!this.active(controller.signal)) return
    this.stopPolling()
    this.store.update(s => {
      s.login = { ...login, state: 'expired', image: null }
      s.loginBusy = false; s.interrupted = false; s.loginError = null
    })
  }

  /** A fresh QR revokes the preceding attempt on the host. */
  async start(): Promise<void> {
    const state = this.store.getSnapshot()
    if (!this.active() || state.loginBusy || (liveLogin(state.login) && !state.interrupted)) return
    this.stopPolling()
    const controller = new AbortController()
    this.loginLife = controller
    this.store.update(s => { s.loginBusy = true; s.interrupted = false; s.loginError = null; s.login = null })
    try {
      const login = value(await this.api.startWeixinLogin(controller.signal))
      if (!this.active(controller.signal)) return
      this.store.update(s => { s.login = login; s.loginBusy = false })
      if (!liveLogin(login)) return
      if (login.expiresAt <= Date.now()) return this.expire(login, controller)
      this.expiryTimer = setTimeout(() => this.expire(login, controller), login.expiresAt - Date.now())
      void this.poll(login.id, '', controller)
    } catch {
      if (this.active(controller.signal)) this.store.update(s => { s.loginBusy = false; s.loginError = 'loginFailed' })
    }
  }

  private async poll(id: string, code: string, controller: AbortController): Promise<void> {
    try {
      const login = value(await this.api.pollWeixinLogin(id, code, controller.signal))
      if (!this.active(controller.signal)) return
      this.store.update(s => { s.login = login; s.loginBusy = false; s.interrupted = false })
      if (login.state === 'waiting' || login.state === 'scanned' || login.state === 'saving') {
        if (login.state === 'saving') clearTimeout(this.expiryTimer)
        this.pollTimer = setTimeout(() => {
          if (this.active(controller.signal)) void this.poll(id, '', controller)
        }, this.pollIntervalMs)
      } else if (login.state !== 'verification-required') {
        clearTimeout(this.expiryTimer)
        if (login.state === 'confirmed') await this.refresh()
      }
    } catch (error) {
      if (!this.active(controller.signal)) return
      const key = writeError(error)
      if (key !== 'saveFailed') {
        this.stopPolling()
        this.store.update(s => { s.loginBusy = false; s.login = null; s.loginError = key })
        await this.refresh()
      } else {
        this.store.update(s => { s.loginBusy = false; s.interrupted = true })
      }
    }
  }

  /** Resume a failed poll with the same attempt ID. Never replay verification digits. */
  resume(): void {
    const { login, interrupted } = this.store.getSnapshot(), controller = this.loginLife
    if (!interrupted || !login || !controller || !this.active(controller.signal)) return
    if (Date.now() >= login.expiresAt) return this.expire(login, controller)
    this.store.update(s => { s.interrupted = false; s.loginBusy = true })
    void this.poll(login.id, '', controller)
  }

  async verify(code: string): Promise<void> {
    const { login, loginBusy, interrupted } = this.store.getSnapshot(), controller = this.loginLife
    if (login?.state !== 'verification-required' || loginBusy || interrupted || !controller || !this.active(controller.signal)) return
    this.store.update(s => { s.loginBusy = true })
    await this.poll(login.id, code, controller)
  }

  async cancel(): Promise<void> {
    const { login, loginBusy } = this.store.getSnapshot(), controller = this.loginLife
    if (!controller || !this.active(controller.signal) || login?.state === 'saving' || (!loginBusy && !liveLogin(login))) return
    this.stopPolling()
    this.store.update(s => { s.login = null; s.loginBusy = false; s.interrupted = false; s.loginError = null })
    if (!login) return
    try {
      const result = value(await this.api.cancelWeixinLogin(login.id))
      if (!this.active() || this.loginLife !== controller) return
      this.store.update(s => { s.login = result })
      if (result.state === 'confirmed') await this.refresh()
    } catch {
      if (this.active() && this.loginLife === controller) this.store.update(s => { s.loginError = 'cancelFailed' })
    }
  }

  dispose(): void {
    const login = this.store.getSnapshot().login
    this.lifetime.abort()
    this.stopPolling()
    if (login && liveLogin(login) && login.state !== 'saving') void this.api.cancelWeixinLogin(login.id).catch(() => {})
  }
}
