/** Instance-local cancellation adapter for pinned dingtalk-stream 2.1.4. */
import type { StreamFactory } from './adapter.ts'
import { record } from './normalize.ts'

interface SdkSocket {
  readyState: number
  once(event: 'open' | 'close', listener: () => void): unknown
  terminate(): void
}

/**
 * @param options - explicit credentials.
 * @param signal - connection lifetime.
 * @param timeoutMs - HTTP setup budget.
 * @param request - injected HTTP implementation.
 * @returns maintained SDK with bounded HTTP and joined socket shutdown.
 */
export const createDingTalkStream: StreamFactory = async (options, signal, timeoutMs, request) => {
  const { DWClient } = await import('dingtalk-stream')
  let finish!: () => void
  const closed = new Promise<void>(resolve => { finish = resolve })
  class OwnedClient extends DWClient {
    constructor() { super(options); this.config.autoReconnect = false }

    override async getEndpoint(): Promise<this> {
      signal.throwIfAborted()
      const response = await request('https://api.dingtalk.com/v1.0/gateway/connections/open', {
        method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ clientId: options.clientId, clientSecret: options.clientSecret, ua: 'ProductPMWorkbench/0.1.0', subscriptions: this.config.subscriptions }),
      })
      if (!response.ok) throw new Error('DingTalk connection setup failed')
      const data = record(await response.json())
      signal.throwIfAborted()
      if (typeof data.endpoint !== 'string' || typeof data.ticket !== 'string' || !data.ticket) throw new Error('invalid DingTalk connection response')
      const endpoint = new URL(data.endpoint)
      if (endpoint.protocol !== 'wss:' || endpoint.username || endpoint.password || endpoint.hash || endpoint.port
        || !(endpoint.hostname === 'dingtalk.com' || endpoint.hostname.endsWith('.dingtalk.com'))) throw new Error('DingTalk stream endpoint is not approved')
      endpoint.searchParams.set('ticket', data.ticket)
      // The pinned SDK exposes getEndpoint/_connect, but its wire URL slot is private in declarations.
      // Only this compatibility adapter touches that slot; no shared axios/global defaults change.
      Reflect.set(this, 'dw_url', endpoint.toString())
      return this
    }

    override async _connect(): Promise<void> {
      signal.throwIfAborted()
      await super._connect()
      signal.throwIfAborted()
      // SDK 2.1.4 resolves _connect as soon as the WebSocket is allocated.
      const socket = Reflect.get(this, 'socket') as SdkSocket | undefined
      if (!socket || socket.readyState >= 2) throw new Error('DingTalk socket unavailable')
      socket.once('close', finish)
      if (socket.readyState === 1) return
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('DingTalk socket timed out')), timeoutMs)
        socket.once('open', () => { clearTimeout(timer); resolve() })
        socket.once('close', () => { clearTimeout(timer); reject(new Error('DingTalk socket closed before opening')) })
      })
      signal.throwIfAborted()
    }

    async close(): Promise<void> {
      const socket = Reflect.get(this, 'socket') as SdkSocket | undefined
      const closed = socket && socket.readyState !== 3 ? new Promise<void>((resolve) => { socket.once('close', resolve) }) : Promise.resolve()
      super.disconnect()
      if (socket && socket.readyState !== 3) socket.terminate()
      await closed
      // A queued open event may have created the SDK timer while the socket was closing.
      const timer = Reflect.get(this, 'heartbeatIntervallId') as ReturnType<typeof setInterval> | undefined
      if (timer !== undefined) { clearInterval(timer); Reflect.set(this, 'heartbeatIntervallId', undefined) }
    }
  }
  const client = new OwnedClient()
  return {
    registerCallbackListener: (topic, callback) => { client.registerCallbackListener(topic, (event) => { void callback(event) }) },
    socketCallBackResponse: (id, result) => { client.socketCallBackResponse(id, result) },
    connect: () => client.connect(),
    closed,
    disconnect: () => client.close(),
  }
}
