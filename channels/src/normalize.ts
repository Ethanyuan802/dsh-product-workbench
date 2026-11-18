/** Validate provider payloads before admitting them to a DSH Session. */
import type { ChannelAccount, InboundMessage } from './types.ts'

/** @param value - unknown provider value. @returns a safe object view. */
export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {}
}

function text(value: unknown): string { return typeof value === 'string' ? value : '' }

/**
 * @param account - explicit account policy.
 * @param sender - sender identity.
 * @param group - group identity, absent for direct messages.
 * @returns whether input is permitted.
 */
export function allowed(account: ChannelAccount, sender: string, group?: string): boolean {
  if (!sender || !account.allowFrom.some(id => id === '*' || id === sender)) return false
  if (group === undefined) return true
  return account.groupPolicy === 'open'
    || (account.groupPolicy === 'allowlist' && account.groupAllowFrom.includes(group))
}

/**
 * @param account - configured adapter.
 * @param payload - authenticated provider message.
 * @param maxBytes - UTF-8 text ceiling.
 * @returns permitted text and a separate private reply capability.
 */
export function normalizeMessage(account: ChannelAccount, payload: unknown, maxBytes: number): InboundMessage | null {
  const row = record(payload)
  let id: string, sender: string, conversation: string, content: string, group: boolean
  const reply: InboundMessage['reply'] = {}
  if (account.kind === 'dingtalk') {
    if (row.msgtype !== 'text' || !['1', '2'].includes(text(row.conversationType))) return null
    id = text(row.msgId)
    sender = text(row.senderStaffId)
    conversation = text(row.conversationId)
    group = row.conversationType === '2'
    if (group && row.isInAtList !== true) return null
    content = text(record(row.text).content).trim()
    if (typeof row.sessionWebhook === 'string') reply.webhook = row.sessionWebhook
    const expiry = Number(row.sessionWebhookExpiredTime)
    if (Number.isFinite(expiry) && expiry > 0) reply.expiresAt = expiry
  } else {
    if (row.message_type !== 1 || (row.message_state !== undefined && row.message_state !== 2)) return null
    id = typeof row.message_id === 'number' && Number.isSafeInteger(row.message_id) ? String(row.message_id) : text(row.message_id)
    sender = text(row.from_user_id)
    const groupId = text(row.group_id)
    group = groupId !== ''
    conversation = groupId || sender
    const items = Array.isArray(row.item_list) ? row.item_list : []
    content = items.filter(item => record(item).type === 1)
      .map(item => text(record(record(item).text_item).text)).join('\n').trim()
    if (typeof row.context_token === 'string') reply.contextToken = row.context_token
  }
  if (!id || !sender || !conversation || !content || Buffer.byteLength(content) > maxBytes) return null
  if (!allowed(account, sender, group ? conversation : undefined)) return null
  return { message: { id, accountId: account.id, kind: account.kind, sender, conversation, group, text: content }, reply }
}
