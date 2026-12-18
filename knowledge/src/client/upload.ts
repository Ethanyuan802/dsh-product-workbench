/** The reservation key is available even when the first RPC reply is lost. */
export function requestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

/** Leave an unresponsive transport immediately on cancel. Always consume late replies. */
export function waitForUpload<T>(reply: Promise<T>, signal?: AbortSignal, timeout = 30_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    const abort = () => { stop(); reject(signal?.reason) }
    const timer = setTimeout(() => { stop(); reject(new Error('Upload request timed out')) }, timeout)
    reply.then(value => { stop(); resolve(value) }, error => { stop(); reject(error) })
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
}

/** Cleanup and receipt reads use their own deadline independent of the cancelled batch. */
export async function reconcile<T>(read: () => Promise<T>): Promise<T | undefined> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await waitForUpload(read(), undefined, 1200) } catch { /* retry only idempotent requests */ }
  }
  return undefined
}
