/** Owner-only Web settings and opt-in enterprise chat ingress. */
import { Context, type Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { channelCredentialRef } from './credential-ref.ts'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { toDataURL } from 'qrcode'
import { ChannelAdapter, DeliveryHistory } from './adapter.ts'
import { admitChannelSession, validateSessionTarget } from './session.ts'
import { WeixinLogin, type LoginView } from './login.ts'
import type { AccountUpdate, AccountView, ChannelAccount, ChannelLimits, DingTalkSettings } from './types.ts'

/** Channel credentials stay in credentials-local; only account metadata is volatile. */
export interface Config extends ChannelLimits {
  /** Persisted account metadata exposed through Loader volatile updates; secrets remain in the credentials service. */
  accounts: Volatile<ChannelAccount[]>
  /** Absolute workspace path used for Sessions created from admitted channel messages. */
  workspacePath: string
  /** Registered agent preset mounted for each admitted channel Session. */
  agentPreset: string
  /** Registered permission preset applied to each admitted channel Session before its first message. */
  permissionPreset: string
  /** Lifetime in milliseconds of a settings-page Weixin QR login attempt. */
  loginTtlMs: number
  /** Maximum duration in milliseconds of each Weixin QR authentication request. */
  loginRequestTimeoutMs: number
  /** Exact HTTPS origins allowed for Weixin QR authentication and its returned credential destination. */
  weixinAllowedOrigins: string[]
}

interface RunningAccount {
  account: ChannelAccount
  state: AccountView['state']
  adapter: ChannelAdapter
  finished: boolean
  stop: () => Promise<void>
}

declare module '@deepseek-ai/cordis' { interface Context { productPmChannels: ProductPmChannels } }

/** Validate owner-editable sender policy before writing profile settings. */
function policy(input: { allowFrom: readonly string[]; groupPolicy: AccountUpdate['groupPolicy']; groupAllowFrom: readonly string[] }): void {
  if (!['disabled', 'allowlist', 'open'].includes(input.groupPolicy)) throw new Error('invalid group policy')
  for (const list of [input.allowFrom, input.groupAllowFrom]) {
    if (!Array.isArray(list) || list.length > 1000 || list.some(item => typeof item !== 'string' || !item.trim() || item.length > 256))
      throw new Error('invalid sender allowlist')
  }
}

/** Account configuration, QR login and transport lifetimes share one plugin owner. */
export class ProductPmChannels extends TypertRemoteService {
  static inject = [
    'credentials', 'typert', 'settings', 'agents', 'agentDefaultModel', 'agentPresets',
    'permissionPresets', 'sessionTitle', 'workspaceRegistry', 'tools', 'llm',
  ]
  static Config = z.object({
    accounts: z.array(z.object({
      id: z.string().required(), kind: z.union(['dingtalk', 'weixin']).required(),
      enabled: z.boolean().default(false), allowSending: z.boolean().default(false),
      autoReply: z.boolean().default(false),
      credentialRef: z.string().role('credential-ref').required(), clientId: z.string(), baseUrl: z.string(),
      allowFrom: z.array(z.string()).required(), groupPolicy: z.union(['disabled', 'allowlist', 'open']).required(),
      groupAllowFrom: z.array(z.string()).required(),
    })).default([]).volatile(),
    workspacePath: z.string().required(), agentPreset: z.string().required(), permissionPreset: z.string().required(),
    timeoutMs: z.number().step(1).min(1).required(), pollIntervalMs: z.number().step(1).min(1).required(),
    maxMessageBytes: z.number().step(1).min(1).required(), dedupeEntries: z.number().step(1).min(1).required(),
    replyTtlMs: z.number().step(1).min(1).required(), loginTtlMs: z.number().step(1).min(1).required(),
    loginRequestTimeoutMs: z.number().step(1).min(1).required(), weixinAllowedOrigins: z.array(z.string()).required(),
  })

  private readonly running = new Map<string, RunningAccount>()
  private readonly config: Config
  private readonly settingsEntryId: string | undefined
  private readonly login: WeixinLogin
  private readonly unapplied = new Set<string>()
  private readonly retiredRefs = new Map<string, Set<string>>()
  private writingSettings = false
  private writeQueue: Promise<void> = Promise.resolve()
  private closed = false
  private closing = false

  constructor(ctx: Context, config: Config) {
    super(ctx, 'productPmChannels', { namespace: 'productPmChannels' })
    this.config = config
    this.settingsEntryId = ctx.fiber.entry?.options.id
    if (!isAbsolute(config.workspacePath)) throw new Error('channel workspacePath must be absolute')
    ctx.effect(() => ctx.settings.configure({ auto: false }, ctx.fiber))
    this.login = new WeixinLogin({
      ttlMs: config.loginTtlMs,
      requestTimeoutMs: config.loginRequestTimeoutMs,
      allowedOrigins: config.weixinAllowedOrigins,
    }, {
      fetch: globalThis.fetch, now: Date.now, image: content => toDataURL(content, { width: 256, margin: 2, errorCorrectionLevel: 'M' }),
      save: async (result) => {
        const id = `weixin:${result.botId}`
        await this.enqueue(() => this.persist({ id, kind: 'weixin', baseUrl: result.baseUrl, enabled: false, allowSending: false,
          allowFrom: [result.userId], groupPolicy: 'disabled', groupAllowFrom: [] }, result.token))
      },
    })
    ctx.on('loader/volatile-update', () => {
      // Own writes reconcile inline so a loader callback cannot swallow their failure.
      if (!this.writingSettings) this.scheduleReconcile()
    })
    ctx.effect(() => () => {
      this.closing = true
      const stopping = Promise.allSettled([...this.running.values()].map(row => row.stop()))
      return (async () => {
        await this.login.dispose()
        await this.writeQueue
        await stopping
        this.closed = true
        this.running.clear()
      })()
    }, 'product-pm channels lifecycle')
    this.scheduleReconcile()
  }

  private owner(): void {
    if (this.closing || this.ctx.invocation?.peer.principal.kind !== 'owner') throw new RemoteError('productPmChannels/forbidden', 'Channel settings are owner-only', {})
  }

  private async safe<T>(work: () => T | Promise<T>): Promise<T> {
    try { return await work() }
    catch (error) {
      if (error instanceof RemoteError && (error.code === 'productPmChannels/not-applied' ||
          error.code === 'productPmChannels/not-saved' || error.code === 'productPmChannels/cleanup-failed')) throw error
      throw new RemoteError('productPmChannels/failed', 'Channel operation failed; check settings or retry', {})
    }
  }

  /** Return each original rejection to its caller while keeping the next operation runnable. */
  private enqueue(work: () => Promise<void>): Promise<void> {
    const pending = this.writeQueue.then(async () => {
      if (this.stopping()) throw new Error('channel service closed')
      await work()
    })
    this.writeQueue = pending.catch(() => {})
    return pending
  }

  private scheduleReconcile(): void {
    void this.enqueue(() => this.reconcile()).catch(() => {
      if (!this.stopping()) this.ctx.logger.warn('product-pm channel configuration could not be applied')
    })
  }

  private stopping(): boolean { return this.closed || this.closing }

  private async reconcile(only?: string): Promise<void> {
    const accounts = this.config.accounts.get()
    const desired = new Map<string, ChannelAccount>()
    for (const account of accounts) {
      if (!account.id || desired.has(account.id)) throw new Error('duplicate or empty channel identity')
      policy(account)
      desired.set(account.id, { ...account, allowFrom: [...account.allowFrom], groupAllowFrom: [...account.groupAllowFrom] })
    }
    let failure: 'stop' | 'start' | undefined
    for (const id of new Set([...this.running.keys(), ...desired.keys()])) {
      if (only !== undefined && id !== only) continue
      const account = desired.get(id), run = this.running.get(id)
      const unchanged = run && JSON.stringify(account) === JSON.stringify(run.account)
      if (run && (!account?.enabled || !unchanged || run.finished || this.unapplied.has(id))) {
        try { await run.stop(); this.running.delete(id) }
        catch {
          this.unapplied.add(id)
          failure ??= 'stop'
          continue
        }
      }
      if (account?.enabled && !this.running.has(id) && !this.stopping()) {
        try { this.startAccount(account, unchanged ? run.adapter.history : undefined) }
        catch { this.unapplied.add(id); failure ??= 'start'; continue }
      }
      this.unapplied.delete(id)
      const retired = this.retiredRefs.get(id)
      if (retired) {
        for (const ref of retired) { await this.cleanup(ref); retired.delete(ref) }
        this.retiredRefs.delete(id)
      }
    }
    if (failure) throw new RemoteError('productPmChannels/not-applied', 'Saved channel settings could not be applied', { reason: failure })
  }

  private startAccount(account: ChannelAccount, history?: DeliveryHistory): void {
    const ctx = this.ctx, config = this.config, controller = new AbortController()
    const adapter = new ChannelAdapter(account, config, {
      fetch: globalThis.fetch, now: Date.now,
      credential: async ref => (await ctx.credentials.resolve(channelCredentialRef(ref)))?.value,
      connected: () => { if (run.state === 'connecting') run.state = 'connected' },
      receive: async (message, autoReply) => {
        controller.signal.throwIfAborted()
        run.state = 'received'
        try {
          const admitted = await admitChannelSession(ctx, config, message, controller.signal, autoReply)
          run.state = 'session-created'
          return admitted
        } catch (error) { run.state = 'admission-failed'; throw error }
      },
      canAutoReply: () => {
        const current = this.config.accounts.get().find(item => item.id === account.id)
        return !this.closing && current !== undefined && JSON.stringify(current) === JSON.stringify(account)
      },
      replyStatus: (status) => { run.state = status },
    }, history)
    const run: RunningAccount = { account, adapter, finished: false, state: 'connecting', stop: async () => {} }
    let shutdownFailure = false
    const task = (async () => {
      try { await (account.kind === 'weixin' ? adapter.pollWeixin(controller.signal) : adapter.connectDingTalk(controller.signal)) }
      catch (error) {
        shutdownFailure = controller.signal.aborted && error !== controller.signal.reason &&
          !(error instanceof Error && error.name === 'AbortError')
      } finally {
        run.finished = true
        if (!controller.signal.aborted) {
          run.state = 'error'
          ctx.logger.warn('product-pm channel stopped; check credentials, dependencies and network')
        }
        adapter.close()
        await adapter.waitForReplies()
      }
    })()
    run.stop = async () => {
      controller.abort()
      adapter.close()
      await task
      if (shutdownFailure) {
        shutdownFailure = false
        throw new Error('channel shutdown failed')
      }
      await adapter.finishShutdown()
      run.state = 'stopped'
    }
    this.running.set(account.id, run)
  }

  /** Only remove credentials we generated and that no configured account references. */
  private async cleanup(ref: string): Promise<void> {
    if (!/^PRODUCT_PM_CHANNEL_V2_[a-f0-9]{32}$/.test(ref) ||
        this.config.accounts.get().some(account => account.credentialRef === ref)) return
    try { await this.ctx.credentials.unset(channelCredentialRef(ref)) }
    catch {
      this.ctx.logger.warn('product-pm channel credential cleanup failed')
      throw new RemoteError('productPmChannels/cleanup-failed', 'Channel credential cleanup needs attention', {})
    }
  }

  /** Called inside the write queue. A replacement secret never overwrites a live reference. */
  private async persist(account: Omit<ChannelAccount, 'credentialRef'>, secret?: string): Promise<void> {
    if (!this.settingsEntryId) throw new Error('channel settings require a profile entry id')
    const before = this.config.accounts.get().map(row => ({
      ...row, allowFrom: [...row.allowFrom], groupAllowFrom: [...row.groupAllowFrom],
    }))
    const existing = before.find(item => item.id === account.id)
    const staged = secret ? `PRODUCT_PM_CHANNEL_V2_${randomUUID().replaceAll('-', '')}` : undefined
    const ref = staged ?? existing?.credentialRef
    if (!ref) throw new Error('channel credential required')
    const accounts = before.filter(item => item.id !== account.id)
    accounts.push({ ...account, credentialRef: ref })
    try {
      if (staged && secret) await this.ctx.credentials.set(channelCredentialRef(staged), secret)
      if ((staged || account.enabled || !('credentialRef' in account)) &&
          !(await this.ctx.credentials.describe(channelCredentialRef(ref))).configured) throw new Error('channel credential unavailable')
      this.writingSettings = true
      await this.ctx.settings.update(this.settingsEntryId, { accounts })
    } catch {
      // Some providers update the live value before a failed durable write.
      if (this.writingSettings && JSON.stringify(this.config.accounts.get()) !== JSON.stringify(before)) {
        try { await this.ctx.settings.update(this.settingsEntryId, { accounts: before }) }
        catch {
          this.unapplied.add(account.id)
          throw new RemoteError('productPmChannels/cleanup-failed', 'Channel rollback needs attention', {})
        }
      }
      if (staged) await this.cleanup(staged)
      throw new RemoteError('productPmChannels/not-saved', 'Channel settings retained their previous values', {})
    } finally { this.writingSettings = false }
    // This point is committed. Do not roll back a persisted credential on a failed restart.
    if (staged && existing) {
      const retired = this.retiredRefs.get(account.id) ?? new Set<string>()
      retired.add(existing.credentialRef)
      this.retiredRefs.set(account.id, retired)
    }
    await this.reconcile(account.id)
  }

  /** Retry the saved settings for one account without rewriting them or dropping drafts. */
  @Remote
  async retryAccount(id: string): Promise<void> {
    this.owner()
    return this.safe(() => this.enqueue(async () => {
      if (!this.config.accounts.get().some(account => account.id === id)) throw new Error('account does not exist')
      await this.reconcile(id)
    }))
  }

  /** Retry a failed delivery locally under the still-current sender policy. */
  @Remote
  async retryDelivery(id: string, deliveryId: string): Promise<void> {
    this.owner()
    return this.safe(() => this.enqueue(async () => {
      const run = this.running.get(id)
      if (!run || run.finished || this.unapplied.has(id) ||
          JSON.stringify(this.config.accounts.get().find(account => account.id === id)) !== JSON.stringify(run.account))
        throw new Error('channel is not active')
      await run.adapter.retryDelivery(deliveryId)
    }))
  }

  /**
   * Read the current channel configuration and connection state.
   * @returns Account metadata and configured-state flags.
   */
  @Remote
  async snapshot(): Promise<{ accounts: AccountView[]; pollIntervalMs: number }> {
    this.owner()
    return this.safe(async () => ({
      pollIntervalMs: this.config.pollIntervalMs,
      accounts: await Promise.all(this.config.accounts.get().map(async account => ({
        id: account.id, kind: account.kind, enabled: account.enabled, allowSending: account.allowSending,
        autoReply: account.autoReply === true,
        clientId: account.clientId ?? '', allowFrom: [...account.allowFrom], groupPolicy: account.groupPolicy,
        groupAllowFrom: [...account.groupAllowFrom],
        configured: (await this.ctx.credentials.describe(channelCredentialRef(account.credentialRef))).configured,
        state: this.running.get(account.id)?.state ?? (account.enabled ? 'stopped' : 'disabled'),
        applied: !this.unapplied.has(account.id),
        failedDeliveries: [...(this.running.get(account.id)?.adapter.history.failed.keys() ?? [])],
      }))) }))
  }

  /**
   * Save a disabled DingTalk account and its credential.
   * @param input - Reviewed settings. An empty secret retains the stored credential.
   */
  @Remote
  async saveDingTalk(input: DingTalkSettings): Promise<void> {
    this.owner()
    return this.safe(async () => {
      if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(input.id) || !input.clientId.trim() || input.clientId.length > 256) throw new Error('invalid DingTalk application identity')
      policy(input)
      const id = input.id.startsWith('dingtalk:') ? input.id : `dingtalk:${input.id}`
      await this.enqueue(() => this.persist({ id, kind: 'dingtalk', clientId: input.clientId.trim(), enabled: false, allowSending: false,
        allowFrom: [...input.allowFrom], groupPolicy: input.groupPolicy, groupAllowFrom: [...input.groupAllowFrom] }, input.clientSecret))
    })
  }

  /**
   * Update account policy and reconcile its connection.
   * @param input - Explicit account policy and activation choice.
   */
  @Remote
  async updateAccount(input: AccountUpdate): Promise<void> {
    this.owner()
    return this.safe(() => this.enqueue(async () => {
      policy(input)
      const account = this.config.accounts.get().find(item => item.id === input.id)
      if (!account) throw new Error('account does not exist')
      if (input.enabled && (!input.allowFrom.length || (input.groupPolicy === 'allowlist' && !input.groupAllowFrom.length))) throw new Error('activation requires credentials and a sender allowlist')
      if (input.enabled) await validateSessionTarget(this.ctx, this.config)
      await this.persist({ ...account, enabled: input.enabled, allowSending: input.allowSending,
        autoReply: input.allowSending && input.autoReply === true,
        allowFrom: [...input.allowFrom], groupPolicy: input.groupPolicy, groupAllowFrom: [...input.groupAllowFrom] })
    }))
  }

  /**
   * Start an owner-authorized Weixin login attempt.
   * @param signal - Request cancellation signal.
   * @returns A locally generated QR image and safe attempt metadata.
   */
  @Remote
  async startWeixinLogin(signal: AbortSignal): Promise<LoginView> { this.owner(); return this.safe(() => this.login.start(signal)) }

  /**
   * Check the status of a Weixin login attempt.
   * @param id - Active login attempt.
   * @param verifyCode - Phone challenge digits, or an empty string.
   * @param signal - Request cancellation signal.
   * @returns Safe login progress after any credential commit.
   */
  @Remote
  async pollWeixinLogin(id: string, verifyCode: string, signal: AbortSignal): Promise<LoginView> {
    this.owner()
    return this.safe(() => this.login.poll(id, verifyCode, signal))
  }

  /**
   * Cancel an outstanding Weixin login attempt.
   * @param id - Active login attempt.
   * @returns The final safe state of the attempt.
   */
  @Remote
  async cancelWeixinLogin(id: string): Promise<LoginView> { this.owner(); return this.safe(() => this.login.cancel(id)) }

  /**
   * Send text to the recipient of an admitted channel delivery.
   * @param accountId - Account with explicit sending permission.
   * @param deliveryId - Admitted message with an active reply receipt.
   * @param text - Reviewed reply text.
   * @param signal - Request cancellation signal.
   */
  async reply(accountId: string, deliveryId: string, text: string, signal: AbortSignal): Promise<void> {
    const run = this.running.get(accountId)
    if (!run) throw new Error('channel is not active')
    await run.adapter.reply(deliveryId, text, signal)
  }
}

export default ProductPmChannels
