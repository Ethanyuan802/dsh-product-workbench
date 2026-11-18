/** Commit-only citation projection using the official Chat event extension. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { committedSource, type KnowledgeSourceReceipt } from '../citation.ts'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap { 'workbench-knowledge-source': KnowledgeSourceReceipt }
}

/** A known reader call must precede its validated successful receipt. */
export const citationDefinition: ConversationNodeDefinition<KnowledgeSourceReceipt | null> = {
  kind: 'workbench-knowledge-source', target: 'chat',
  match(event) {
    if (event.type === 'tool/call' && event.data.name === 'knowledge_document_get') return { id: event.data.callId, role: 'start' }
    const source = committedSource(event)
    return source === undefined ? null : { id: source.callId, role: 'update' }
  },
  start: () => null,
  update: (_context, match) => committedSource(match.event)?.citation ?? null,
  buildViewNode(context) {
    if (context.start === undefined || context.state == null) return null
    return { key: context.key, kind: 'workbench-knowledge-source', id: context.id, target: 'chat',
      anchorSeq: context.start.event.seq, location: context.start.location, visibility: 'hidden', data: context.state } satisfies ChatNode<'workbench-knowledge-source'>
  },
}
