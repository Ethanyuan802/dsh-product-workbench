/** Text-only protocol adapters. No network starts until an enabled account runs. */
import { randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createDingTalkStream } from './stream.ts'
import { normalizeMessage, record } from './normalize.ts'
import type { ChannelAccount, ChannelAdmission, ChannelIO, ChannelLimits, ChannelMessage, InboundMessage } from './types.ts'

/** Maintained DingTalk SDK surface, injectable in tests. */
export interface DingTalkStream {
  registerCallbackListener(topic: string, callback: (event: { data: string; headers: { messageId: string } }) => Promise<void>): void
  socketCallBackResponse(id: string, result: { status: string }): void
  connect(): Promise<unknown>
  /** Resolves on an unexpected socket close as well as owner shutdown. */
  closed?: Promise<void>
  disconnect(): void | Promise<void>
}

/** @param options - SDK authentication. @returns the SDK client. */
export type StreamFactory = (
  options: { clientId: string; clientSecret: string; debug: boolean; keepAlive: boolean },
  signal: AbortSignal, timeoutMs: number, request: typeof fetch,
) => Promise<DingTalkStream>

/** Maintained SDK with instance-local HTTP cancellation and joined shutdown. */
export const defaultStreamFactory: StreamFactory = createDingTalkStream

function requireText(value: string | undefined): string {
  if (!value?.trim()) throw new Error('channel credential or required field is not configured')
  return value
}

function safeEndpoint(raw: string, host: string, path?: string): URL {
  const url = new URL(raw)
  if (url.protocol !== 'https:' || url.hostname !== host || url.port || url.username || url.password || url.hash)
    throw new Error('channel endpoint is not an approved HTTPS origin')
  if (path !== undefined && url.pathname !== path) throw new Error('channel endpoint path is not supported')
  return url
}

/** Memory only, scoped to one unchanged account. Never retain a failed reply token. */
export class DeliveryHistory {
  readonly failed = new Map<string, ChannelMessage>()
  readonly admitted = new Set<string>()
  cursor = ''
}

/** Account-owned receive deduplication and private, bounded reply receipts. */
export class ChannelAdapter {
  private readonly receipts = new Map<string, { inbound: InboundMessage; receivedAt: number }>()
  private readonly pending = new Map<string, Promise<void | ChannelAdmission>>()
  private readonly replyJobs = new Map<string, Promise<void>>()
  private readonly replyLifetime = new AbortController()
  private closed = false
  private isClosed(): boolean { return this.closed }
  private polling(signal: AbortSignal): boolean { return !signal.aborted && !this.closed }

  readonly account: ChannelAccount
  private readonly limits: ChannelLimits
  private readonly io: ChannelIO

  private retryDisconnect?: () => Promise<void>
  constructor(account: ChannelAccount, limits: ChannelLimits, io: ChannelIO, readonly history = new DeliveryHistory()) {
    this.account = account
    this.limits = limits
    this.io = io
    for (const limit of [limits.timeoutMs, limits.pollIntervalMs, limits.maxMessageBytes, limits.dedupeEntries, limits.replyTtlMs]) {
      if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('channel limits must be positive integers')
    }
    if (!account.id || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(account.credentialRef)) throw new Error('invalid channel identity or credential reference')
    if (!['dingtalk', 'weixin'].includes(account.kind)) throw new Error('unsupported channel kind')
  }

  /**
   * @param payload - authenticated message from the transport.
   * @returns true only after delivery admission; duplicates do not create Sessions.
   */
  async accept(payload: unknown): Promise<boolean> {
    if (!this.account.enabled || this.isClosed()) return false
    const inbound = normalizeMessage(this.account, payload, this.limits.maxMessageBytes)
    if (!inbound || this.history.failed.has(inbound.message.id)) return false
    return this.admit(inbound)
  }

  private async admit(inbound: InboundMessage, retry = false): Promise<boolean> {
    if (this.isClosed() || this.history.admitted.has(inbound.message.id) || this.receipts.has(inbound.message.id)) return false
    const existing = this.pending.get(inbound.message.id)
    if (existing) { await existing; return false }
    const autoReply = !retry && this.account.autoReply === true && this.account.allowSending
      && this.replyJobs.size + this.pending.size < this.limits.dedupeEntries
    const admission = Promise.resolve().then(() => this.io.receive(inbound.message, autoReply))
    this.pending.set(inbound.message.id, admission)
    try {
      const result = await admission
      this.history.failed.delete(inbound.message.id)
      this.history.admitted.add(inbound.message.id)
      if (this.history.admitted.size > this.limits.dedupeEntries) {
        const oldest = this.history.admitted.values().next()
        if (!oldest.done) this.history.admitted.delete(oldest.value)
      }
      if (this.isClosed() || retry) return true
      this.receipts.set(inbound.message.id, { inbound, receivedAt: this.io.now() })
      while (this.receipts.size > this.limits.dedupeEntries) {
        const evictable = [...this.receipts.keys()].find(id => !this.replyJobs.has(id))
        if (evictable === undefined) break
        this.receipts.delete(evictable)
      }
      if (autoReply && result?.answer) this.queueReply(inbound.message.id, result.answer)
      return true
    } finally { this.pending.delete(inbound.message.id) }
  }

  /** A manual retry only creates a local session, never a delayed automatic reply. */
  async retryDelivery(id: string): Promise<void> {
    const message = this.history.failed.get(id)
    if (this.isClosed() || !message) throw new Error('delivery is no longer available')
    await this.admit({ message, reply: {} }, true)
  }

  /** A failed SDK shutdown must be retried before another listener can start. */
  async finishShutdown(): Promise<void> {
    if (!this.retryDisconnect) return
    await this.retryDisconnect()
    this.retryDisconnect = undefined
  }

  /** Release every reply capability; no further admission or sending is allowed. */
  close(): void {
    this.closed = true
    this.replyLifetime.abort()
    this.receipts.clear()
  }

  /** Wait for reply jobs after closing the account. */
  async waitForReplies(): Promise<void> {
    await Promise.allSettled(this.replyJobs.values())
  }

  private queueReply(deliveryId: string, answer: NonNullable<ChannelAdmission['answer']>): void {
    const signal = AbortSignal.any([this.replyLifetime.signal, AbortSignal.timeout(this.limits.replyTtlMs)])
    const job = (async () => {
      try {
        const text = await answer(signal)
        if (!text) {
          if (!this.isClosed()) this.io.replyStatus?.('reply-failed')
          return
        }
        await this.sendReply(deliveryId, text, signal, true)
        if (!this.isClosed()) this.io.replyStatus?.('reply-sent')
      } catch {
        if (!this.isClosed()) this.io.replyStatus?.('reply-failed')
      }
    })().finally(() => this.replyJobs.delete(deliveryId))
    this.replyJobs.set(deliveryId, job)
  }

  private async weixin(
    endpoint: string, body: Record<string, unknown>, signal: AbortSignal, beforeRequest?: () => void,
  ): Promise<Record<string, unknown>> {
    const base = safeEndpoint(this.account.baseUrl ?? 'https://ilinkai.weixin.qq.com', 'ilinkai.weixin.qq.com')
    if (base.pathname !== '/' || base.search) throw new Error('Weixin base URL must be the service origin')
    const token = requireText(await this.io.credential(this.account.credentialRef))
    signal.throwIfAborted()
    beforeRequest?.()
    const response = await this.io.fetch(new URL(endpoint, base), {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(this.limits.timeoutMs)]),
      headers: { 'Content-Type': 'application/json', AuthorizationType: 'ilink_bot_token', Authorization: `Bearer ${token}`,
        'X-WECHAT-UIN': Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64'),
        'iLink-App-Id': 'bot', 'iLink-App-ClientVersion': String((2 << 16) | (4 << 8) | 6) },
      body: JSON.stringify({ ...body, base_info: { channel_version: '2.4.6', bot_agent: 'ProductPMWorkbench/0.1.0' } }),
    })
    if (!response.ok) throw new Error(`Weixin request failed (${response.status})`)
    const result = record(await response.json())
    if ((result.ret !== undefined && result.ret !== 0) || (result.errcode !== undefined && result.errcode !== 0))
      throw new Error('Weixin rejected request; authentication may require a new login')
    return result
  }

  /** @param signal - owner lifetime. @returns after disposal; errors stop the account rather than retrying authentication indefinitely. */
  async pollWeixin(signal: AbortSignal): Promise<void> {
    if (!this.account.enabled) return
    if (this.account.kind !== 'weixin') throw new Error('account is not Weixin')
    let connected = false
    while (this.polling(signal)) {
      let response: Record<string, unknown>
      try { response = await this.weixin('ilink/bot/getupdates', { get_updates_buf: this.history.cursor }, signal) }
      catch (error) {
        if (!signal.aborted && error instanceof Error && error.name === 'TimeoutError') {
          await delay(this.limits.pollIntervalMs, undefined, { signal })
          continue
        }
        throw error
      }
      signal.throwIfAborted()
      if (!Array.isArray(response.msgs) && response.msgs !== undefined) throw new Error('invalid Weixin messages response')
      if (!connected) { this.io.connected?.(); connected = true }
      const retry = new Map<string, InboundMessage>()
      let full = false
      for (const item of (response.msgs as unknown[] | undefined) ?? []) {
        signal.throwIfAborted()
        const inbound = normalizeMessage(this.account, item, this.limits.maxMessageBytes)
        if (!inbound || this.history.failed.has(inbound.message.id) || retry.has(inbound.message.id)) continue
        try { await this.admit(inbound) } catch {
          signal.throwIfAborted()
          // Try the remaining messages first. Keep the previous cursor if
          // capacity is exhausted so no failed delivery is silently discarded.
          if (this.history.failed.size + retry.size < this.limits.dedupeEntries) retry.set(inbound.message.id, inbound)
          else full = true
        }
      }
      for (const [id, inbound] of retry) {
        signal.throwIfAborted()
        try { await this.admit(inbound) } catch {
          signal.throwIfAborted()
          this.history.failed.set(id, inbound.message)
        }
      }
      if (!full && typeof response.get_updates_buf === 'string') this.history.cursor = response.get_updates_buf
      await delay(this.limits.pollIntervalMs, undefined, { signal })
    }
  }

  /**
   * @param signal - owner lifetime.
   * @param factory - maintained SDK constructor, replaceable by a test adapter.
   * @returns after shutdown; no old Gateway is involved.
   */
  async connectDingTalk(signal: AbortSignal, factory: StreamFactory = defaultStreamFactory): Promise<void> {
    if (!this.account.enabled) return
    if (this.account.kind !== 'dingtalk') throw new Error('account is not DingTalk')
    const client = await factory({
      clientId: requireText(this.account.clientId),
      clientSecret: requireText(await this.io.credential(this.account.credentialRef)),
      debug: false,
      keepAlive: true,
    }, signal, this.limits.timeoutMs, this.io.fetch)
    const active = new Set<Promise<void>>()
    let finishAbort!: () => void
    const aborted = new Promise<void>((resolve) => { finishAbort = resolve })
    let stopping: Promise<void> | undefined
    const disconnect = async () => { await client.disconnect() }
    const stop = () => {
      this.close()
      finishAbort()
      stopping ??= disconnect()
      void stopping.catch(() => { this.retryDisconnect = disconnect })
    }
    signal.addEventListener('abort', stop, { once: true })
    try {
      signal.throwIfAborted()
      client.registerCallbackListener('/v1.0/im/bot/messages/get', (event) => {
        const task = (async () => {
          try {
            signal.throwIfAborted()
            await this.accept(JSON.parse(event.data))
            if (!signal.aborted) client.socketCallBackResponse(event.headers.messageId, { status: 'SUCCESS' })
          } catch {
            if (!signal.aborted) client.socketCallBackResponse(event.headers.messageId, { status: 'FAILURE' })
          }
        })().finally(() => active.delete(task))
        active.add(task)
        return task
      })
      await client.connect()
      if (!signal.aborted) {
        this.io.connected?.()
        await (client.closed ? Promise.race([aborted, client.closed]) : aborted)
        if (!signal.aborted) throw new Error('DingTalk stream closed')
      }
    } finally {
      signal.removeEventListener('abort', stop)
      stop()
      try { await stopping } finally { await Promise.allSettled([...active]) }
    }
  }

  /**
   * @param deliveryId - a message actually received by this account.
   * @param text - explicit reply text.
   * @param signal - caller cancellation.
   * @returns after provider acceptance; sending must be enabled separately.
   */
  async reply(deliveryId: string, text: string, signal: AbortSignal): Promise<void> {
    await this.sendReply(deliveryId, text, signal, false)
  }

  private async sendReply(deliveryId: string, text: string, callerSignal: AbortSignal, automatic: boolean): Promise<void> {
    if (this.closed || !this.account.enabled || !this.account.allowSending) throw new Error('channel sending is disabled')
    if (!text.trim() || Buffer.byteLength(text) > this.limits.maxMessageBytes) throw new Error('reply text is empty or too large')
    const receipt = this.receipts.get(deliveryId)
    if (!receipt) throw new Error('reply requires a fresh received message')
    const signal = AbortSignal.any([callerSignal, this.replyLifetime.signal])
    const check = () => {
      signal.throwIfAborted()
      if (automatic && this.io.canAutoReply?.() === false) throw new Error('automatic reply configuration changed')
      if (this.receipts.get(deliveryId) !== receipt || this.io.now() - receipt.receivedAt > this.limits.replyTtlMs) {
        throw new Error('reply requires a fresh received message')
      }
    }
    check()
    if (this.account.kind === 'weixin') {
      const context = requireText(receipt.inbound.reply.contextToken)
      await this.weixin('ilink/bot/sendmessage', { msg: { from_user_id: '', to_user_id: receipt.inbound.message.sender,
        client_id: `product-pm-${randomUUID()}`, message_type: 2, message_state: 2, context_token: context,
        item_list: [{ type: 1, text_item: { text } }] } }, signal, check)
    } else {
      if (!receipt.inbound.reply.expiresAt || receipt.inbound.reply.expiresAt <= this.io.now()) throw new Error('DingTalk reply capability expired')
      const url = safeEndpoint(requireText(receipt.inbound.reply.webhook), 'oapi.dingtalk.com', '/robot/send')
      const response = await this.io.fetch(url, { method: 'POST', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(this.limits.timeoutMs)]),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ msgtype: 'text', text: { content: text } }) })
      if (!response.ok || record(await response.json()).errcode !== 0) throw new Error('DingTalk reply was not accepted')
    }
  }
}
