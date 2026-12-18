/** A separate, text-only review through the host's own registered model route. */
import type { Context } from '@deepseek-ai/cordis'
import { BlockAssembler, isQuotaExceededError } from '@deepseek-ai/dsh-llm'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    'product-workbench-editor': true
  }
}

export type EditorModelInput = {
  /** Fixed editorial instructions from the plugin, never user-supplied instructions. */
  system: string
  /** Only the permitted material and evidence required for this review. */
  text: string
  timeoutMs?: number
  maxTokens?: number
}
type StreamIssue = 'missing-finish' | 'after-finish' | 'max-tokens' | 'tool-calls' | 'unknown-finish' | 'unexpected-block' | 'empty' | 'reasoning-only'
export type EditorModelResult =
  | { ok: true; text: string; model: string }
  | { ok: false; reason: 'unavailable' | 'cancelled' | 'timeout' | 'incomplete' | 'failed' | 'quota' | 'invalid'; detail?: StreamIssue }

/** Both adapter finish chunks and middleware throws can carry a terminal billing rejection. */
function failureReason(error: unknown): 'quota' | 'failed' {
  const own = (value: unknown, key: string): unknown =>
    value == null ? undefined : Object.getOwnPropertyDescriptor(value, key)?.value
  try {
    for (const value of [error, own(error, 'failure')]) {
      const code = own(value, 'code')
      if (code === 'ACCOUNT_QUOTA' || code === 'QUOTA' || own(value, 'status') === 402) return 'quota'
      const message = typeof value === 'string' ? value : own(value, 'message')
      if (typeof message === 'string' && (/\b(?:ACCOUNT_QUOTA|HTTP\s+402)\b/i.test(message)
        || isQuotaExceededError(message))) return 'quota'
    }
  } catch {
    // An opaque SDK error must not escape the sanitized receipt.
  }
  return 'failed'
}

/** Success means a complete model response, not approval of the material. */
export async function runEditorModel(
  ctx: Context,
  exec: Pick<ToolRunContext, 'agent' | 'signal'>,
  input: EditorModelInput,
): Promise<EditorModelResult> {
  const { agent, signal } = exec
  if (signal.aborted) return { ok: false, reason: 'cancelled' }
  if (!agent?.session?.id) return { ok: false, reason: 'unavailable' }
  // Reasoning and final text share the provider's output budget.
  const { system, text, timeoutMs = 90_000, maxTokens = 24_576 } = input
  if (typeof system !== 'string' || !system.trim() || typeof text !== 'string' || !text.trim()
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000
    || !Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 32_768) {
    return { ok: false, reason: 'invalid' }
  }

  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), timeoutMs)
  const combined = AbortSignal.any([signal, deadline.signal])
  try {
    // A selection queued for the next step must not move this draft to a new provider.
    const route = agent.session.requestHeader?.()?.config ?? agent.model?.current?.()
    const llm = (agent.ctx ?? ctx).get('llm')
    if (!route?.provider || !route.model || !llm?.stream) return { ok: false, reason: 'unavailable' }
    const output = new BlockAssembler()
    const stream = llm.stream({
      provider: route.provider, model: route.model,
      ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
      purpose: 'product-workbench-editor', sessionId: agent.session.id,
      system, messages: [{ role: 'user', content: [{ type: 'text', text }] }],
      tools: [], maxTokens, signal: combined,
    })
    // BlockAssembler defaults to stop on a missing finish. Never accept a broken stream.
    let finished = false
    for await (const chunk of stream) {
      combined.throwIfAborted()
      if (finished) {
        if (chunk.type === 'usage') continue
        return { ok: false, reason: 'incomplete', detail: 'after-finish' }
      }
      finished = chunk.type === 'finish'
      output.push(chunk)
    }
    combined.throwIfAborted()
    if (!finished) return { ok: false, reason: 'incomplete', detail: 'missing-finish' }
    if (output.finish?.kind === 'aborted') return { ok: false, reason: 'cancelled' }
    if (output.finish?.kind === 'error') return { ok: false, reason: failureReason(output.finish.failure) }
    if (output.finish?.kind !== 'stop') {
      const kind = output.finish?.kind
      return { ok: false, reason: 'incomplete', detail: kind === 'max-tokens' || kind === 'tool-calls' ? kind : 'unknown-finish' }
    }
    const blocks = output.blocks()
    if (blocks.some(b => b.type !== 'text' && b.type !== 'reasoning')) return { ok: false, reason: 'incomplete', detail: 'unexpected-block' }
    const answer = blocks.flatMap(b => b.type === 'text' ? [b.text] : []).join('').trim()
    return answer ? { ok: true, text: answer, model: route.model }
      : { ok: false, reason: 'incomplete', detail: blocks.some(b => b.type === 'reasoning') ? 'reasoning-only' : 'empty' }
  } catch (error) {
    // Never put provider diagnostics, partial output or private reasoning into a tool receipt.
    return { ok: false, reason: signal.aborted ? 'cancelled' : deadline.signal.aborted ? 'timeout' : failureReason(error) }
  } finally {
    clearTimeout(timer)
  }
}
