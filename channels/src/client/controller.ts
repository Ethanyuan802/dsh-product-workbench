/** Browser operation owner; only safe snapshots enter its observable store. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RemoteResult, TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type { AccountUpdate, AccountView, DingTalkSettings } from '../types.ts'
import type { LoginView } from '../types.ts'

type Api = TypertClientRemote['productPmChannels']
/** Safe state rendered by the settings section. */
export interface ChannelPageState { accounts: AccountView[]; login: LoginView | null; loading: boolean; busy: boolean; failed: boolean }
function value<T>(result: RemoteResult<T>): T { if (!result.ok) throw new Error('channel operation failed'); return result.value }

/** Owns RPC cancellation, refresh ordering and QR polling independently of React renders. */
export class ChannelSettingsController {
  readonly store = createSnapshotStore<ChannelPageState>({ accounts: [], login: null, loading: true, busy: false, failed: false })
  private readonly api: Api
  private lifetime = new AbortController()
  private loginLife: AbortController | undefined
  private pollIntervalMs = 1000
  private readRevision = 0
  private active(signal?: AbortSignal): boolean { return !this.lifetime.signal.aborted && !signal?.aborted }

  constructor(api: Api) { this.api = api }

  /** Refresh safe server state; an older response never replaces a later one. */
  async refresh(): Promise<void> {
    const revision = ++this.readRevision
    try {
      const result = value(await this.api.snapshot())
      if (!this.active() || revision !== this.readRevision) return
      this.pollIntervalMs = result.pollIntervalMs
      this.store.update((s) => { s.accounts = result.accounts; s.loading = false; s.failed = false })
    } catch {
      if (this.active() && revision === this.readRevision) {
        this.store.update((s) => { s.loading = false; s.failed = true })
      }
    }
  }

  private async write(work: () => Promise<unknown>): Promise<void> {
    if (this.store.getSnapshot().busy || !this.active()) return
    this.store.update((s) => { s.busy = true; s.failed = false })
    try { await work(); await this.refresh() }
    catch { if (this.active()) this.store.update((s) => { s.failed = true }) }
    finally { if (this.active()) this.store.update((s) => { s.busy = false }) }
  }

  /** @param settings - form values; secret is sent once and never retained in this store. */
  async saveDingTalk(settings: DingTalkSettings): Promise<void> {
    await this.write(async () => { value(await this.api.saveDingTalk(settings)) })
  }
  /** @param settings - explicit account activation and sender policy. */
  async update(settings: AccountUpdate): Promise<void> { await this.write(async () => { value(await this.api.updateAccount(settings)) }) }

  /** Start one QR operation; late results from a disposed page are ignored. */
  async start(): Promise<void> {
    if (this.store.getSnapshot().busy || !this.active()) return
    this.loginLife?.abort()
    const controller = new AbortController(); this.loginLife = controller
    this.store.update((s) => { s.busy = true; s.failed = false; s.login = null })
    try {
      const login = value(await this.api.startWeixinLogin(controller.signal))
      if (!this.active(controller.signal)) return
      this.store.update((s) => { s.login = login })
      void this.poll(login.id, '', controller)
    } catch { if (!controller.signal.aborted) this.store.update((s) => { s.failed = true }) }
    finally { if (this.active()) this.store.update((s) => { s.busy = false }) }
  }

  private async poll(id: string, code: string, controller: AbortController): Promise<void> {
    try {
      let first = code
      while (this.active(controller.signal)) {
        const login = value(await this.api.pollWeixinLogin(id, first, controller.signal)); first = ''
        if (!this.active(controller.signal)) return
        this.store.update((s) => { s.login = login })
        if (login.state === 'confirmed') { await this.refresh(); return }
        if (!['waiting', 'scanned'].includes(login.state)) return
        await new Promise<void>((resolve) => {
          const finish = () => { clearTimeout(timer); controller.signal.removeEventListener('abort', finish); resolve() }
          const timer = setTimeout(finish, this.pollIntervalMs)
          controller.signal.addEventListener('abort', finish, { once: true })
        })
      }
    } catch { if (this.active(controller.signal)) this.store.update((s) => { s.failed = true }) }
  }

  /** @param code - phone-provided numeric challenge; never retained or logged. */
  async verify(code: string): Promise<void> {
    const login = this.store.getSnapshot().login, controller = this.loginLife
    if (login?.state !== 'verification-required' || !controller || controller.signal.aborted) return
    if (this.store.getSnapshot().busy) return
    this.store.update((s) => { s.busy = true })
    try { await this.poll(login.id, code, controller) }
    finally { if (this.active()) this.store.update((s) => { s.busy = false }) }
  }

  /** Explicitly revoke the active QR and abort any pending poll. */
  async cancel(): Promise<void> {
    const login = this.store.getSnapshot().login
    if (!login) { this.loginLife?.abort(); this.store.update((s) => { s.busy = false }); return }
    if (login.state === 'saving') return
    this.loginLife?.abort()
    try {
      const result = value(await this.api.cancelWeixinLogin(login.id))
      if (this.active()) this.store.update((s) => { s.login = result })
    }
    catch { if (this.active()) this.store.update((s) => { s.failed = true }) }
  }

  /** Cancel page work and revoke the QR without storing browser-side login state. */
  dispose(): void {
    const login = this.store.getSnapshot().login
    this.lifetime.abort(); this.loginLife?.abort()
    if (login && login.state !== 'saving') void this.api.cancelWeixinLogin(login.id).catch(() => {})
  }
}
