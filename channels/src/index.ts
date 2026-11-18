/** Owner-only Web settings and opt-in enterprise chat ingress. */
import { Context, type Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { channelCredentialRef } from './credential-ref.ts'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { isAbsolute } from 'node:path'
import { createHash } from 'node:crypto'
import { toDataURL } from 'qrcode'
import { ChannelAdapter } from './adapter.ts'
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
  stop: () => Promise<void>
}

declare module '@deepseek-ai/cordis' { interface Context { productPmChannels: ProductPmChannels } }

/** Validate owner-editable sender policy before writing profile settings. */
function policy(input: Pick<AccountUpdate, 'allowFrom' | 'groupPolicy' | 'groupAllowFrom'>): void {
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
  private reconcileQueue: Promise<void> = Promise.resolve()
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
        const ref = `PRODUCT_PM_CHANNEL_${createHash('sha256').update(id).digest('hex').slice(0, 16).toUpperCase()}`
        await ctx.credentials.set(channelCredentialRef(ref), result.token)
        await this.persist({ id, kind: 'weixin', credentialRef: ref, baseUrl: result.baseUrl, enabled: false, allowSending: false,
          allowFrom: [result.userId], groupPolicy: 'disabled', groupAllowFrom: [] })
      },
    })
    ctx.on('loader/volatile-update', () => { void this.scheduleReconcile() })
    ctx.effect(() => () => {
      this.closing = true
      const stopping = Promise.allSettled([...this.running.values()].map(row => row.stop()))
      return (async () => {
        await this.login.dispose()
        await this.writeQueue
        await this.reconcileQueue
        await stopping
        this.closed = true
        this.running.clear()
      })()
    }, 'product-pm channels lifecycle')
    void this.scheduleReconcile()
  }

  private owner(): void {
    if (this.closing || this.ctx.invocation?.peer.principal.kind !== 'owner') throw new RemoteError('productPmChannels/forbidden', 'Channel settings are owner-only', {})
  }

  private async safe<T>(work: () => T | Promise<T>): Promise<T> {
    try { return await work() }
    catch { throw new RemoteError('productPmChannels/failed', 'Channel operation failed; check settings or retry', {}) }
  }

  private scheduleReconcile(): Promise<void> {
    const next = this.reconcileQueue.then(() => this.reconcile())
    this.reconcileQueue = next.catch(() => { this.ctx.logger.warn('product-pm channel configuration could not be applied') })
    return this.reconcileQueue
  }

  private stopping(): boolean { return this.closed || this.closing }

  private async reconcile(): Promise<void> {
    if (this.stopping()) return
    const accounts: ChannelAccount[] = this.config.accounts.get().map(account => ({
      ...account, allowFrom: [...account.allowFrom], groupAllowFrom: [...account.groupAllowFrom],
    }))
    const identities = new Set<string>()
    for (const account of accounts) {
      if (!account.id || identities.has(account.id)) throw new Error('duplicate or empty channel identity')
      identities.add(account.id); policy(account)
    }
    for (const [id, run] of this.running) {
      const desired = accounts.find(account => account.id === id)
      if (!desired?.enabled || JSON.stringify(desired) !== JSON.stringify(run.account)) { await run.stop(); this.running.delete(id) }
    }
    if (this.stopping()) return
    for (const account of accounts) if (account.enabled && !this.running.has(account.id)) this.startAccount(account)
  }

  private startAccount(account: ChannelAccount): void {
    const ctx = this.ctx, config = this.config, controller = new AbortController()
    const adapter = new ChannelAdapter(account, config, {
      fetch: globalThis.fetch, now: Date.now,
      credential: async ref => (await ctx.credentials.resolve(channelCredentialRef(ref)))?.value,
      receive: async (message, autoReply) => {
        controller.signal.throwIfAborted()
        run.state = 'received'
        try {
          const admitted = await admitChannelSession(ctx, config, message, controller.signal, autoReply)
          run.state = 'session-created'
          return admitted
        } catch (error) { run.state = 'error'; throw error }
      },
      canAutoReply: () => {
        const current = this.config.accounts.get().find(item => item.id === account.id)
        return !this.closing && current !== undefined && JSON.stringify(current) === JSON.stringify(account)
      },
      replyStatus: (status) => { run.state = status },
    })
    const run: RunningAccount = { account, adapter, state: 'connecting', stop: async () => {} }
    const task = (async () => {
      try { await (account.kind === 'weixin' ? adapter.pollWeixin(controller.signal) : adapter.connectDingTalk(controller.signal)) }
      catch { if (!controller.signal.aborted) { run.state = 'error'; ctx.logger.warn('product-pm channel stopped; check credentials, dependencies and network') } }
      finally { adapter.close(); await adapter.waitForReplies() }
    })()
    let stopped: Promise<void> | undefined
    run.stop = () => stopped ??= (async () => {
      controller.abort()
      adapter.close()
      await task
      run.state = 'stopped'
    })()
    this.running.set(account.id, run)
  }

  private persist(account: ChannelAccount): Promise<void> {
    const pending = this.writeQueue.then(async () => {
      if (this.closed) throw new Error('channel service closed')
      const accounts: ChannelAccount[] = this.config.accounts.get().filter(item => item.id !== account.id).map(item => ({
        ...item, allowFrom: [...item.allowFrom], groupAllowFrom: [...item.groupAllowFrom],
      }))
      accounts.push(account)
      if (!this.settingsEntryId) throw new Error('channel settings require a profile entry id')
      await this.ctx.settings.update(this.settingsEntryId, { accounts })
      await this.scheduleReconcile()
    })
    this.writeQueue = pending.catch(() => {})
    return pending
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
        state: this.running.get(account.id)?.state ?? 'disabled',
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
      const ref = `PRODUCT_PM_CHANNEL_${createHash('sha256').update(id).digest('hex').slice(0, 16).toUpperCase()}`
      if (input.clientSecret) await this.ctx.credentials.set(channelCredentialRef(ref), input.clientSecret)
      if (!(await this.ctx.credentials.describe(channelCredentialRef(ref))).configured) throw new Error('DingTalk secret is required')
      await this.persist({ id, kind: 'dingtalk', credentialRef: ref, clientId: input.clientId.trim(), enabled: false, allowSending: false,
        allowFrom: [...input.allowFrom], groupPolicy: input.groupPolicy, groupAllowFrom: [...input.groupAllowFrom] })
    })
  }

  /**
   * Update account policy and reconcile its connection.
   * @param input - Explicit account policy and activation choice.
   */
  @Remote
  async updateAccount(input: AccountUpdate): Promise<void> {
    this.owner()
    return this.safe(async () => {
      policy(input)
      const account = this.config.accounts.get().find(item => item.id === input.id)
      if (!account) throw new Error('account does not exist')
      if (input.enabled && (!input.allowFrom.length || !(await this.ctx.credentials.describe(channelCredentialRef(account.credentialRef))).configured)) throw new Error('activation requires credentials and a sender allowlist')
      if (input.enabled) await validateSessionTarget(this.ctx, this.config)
      await this.persist({ ...account, enabled: input.enabled, allowSending: input.allowSending,
        autoReply: input.allowSending && input.autoReply === true,
        allowFrom: [...input.allowFrom], groupPolicy: input.groupPolicy, groupAllowFrom: [...input.groupAllowFrom] })
    })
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
