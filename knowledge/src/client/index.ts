/** Add the knowledge library to the existing Web sidebar and main panel. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import remote from '../typert.remote-client.js'
export { remote }
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { citationDefinition } from './citation-definition.ts'
import { CitationCards, type CitationCardsInjected } from './CitationCards.tsx'
import { KnowledgeIcon, KnowledgePage } from './KnowledgePage.tsx'
import { de, en, es, fr, ja, pt, ru, zh, type KnowledgeLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    productPmKnowledge: KnowledgeLocaleKey
  }
}

const panelId = 'product-pm-knowledge' as MainPanelId
const locale = 'productPmKnowledge'

/** Existing Client services used by the panel. */
export const inject = ['remote', 'remoteAccess', 'locale', 'slots', 'uiConversation', 'sessions']

/**
 * Mount the generated Remote and register an owner-visible library panel.
 * @param ctx - browser context that owns the Remote contribution and slot effects.
 * @returns a disposer for the panel and its Remote contribution.
 */
export async function apply(ctx: Context, mountRemote = true): Promise<() => Promise<void>> {
  const disposeRemote = mountRemote ? await ctx.remote.$mount(remote) : async () => {}
  const ui = ctx.inject(['remote.productPmKnowledge'], (scope) => {
    scope.effect(() => scope.locale.register(locale, { de, en, es, fr, ja, pt, ru, zh }))
    const t = scope.locale.bind(locale)
    scope.remoteAccess.whenAccess('productPmKnowledge/documentGet', function* () {
      yield scope.uiConversation.events.register(citationDefinition)
      yield scope.slots.inject('conversation.chat.turnTail', () => scope.slots.register({
        name: 'conversation.chat.turnTail', id: panelId, locale,
        inject: (sessionId: SessionId): CitationCardsInjected => {
          const binding = scope.sessions.binding(sessionId)
          if (binding === undefined) throw new Error('Knowledge citation session is unavailable')
          const chat = scope.uiConversation.binding(binding).target('chat')
          return { api: scope.remote.productPmKnowledge, keyedHooks: {
            sources: (turn) => {
              const snapshot = chat.getSnapshot()
              if (snapshot === undefined) throw new Error('Knowledge citation history is unavailable')
              return snapshot.nodes.turnDataSource(Number(turn), 'workbench-knowledge-source')
            },
          } }
        },
      }, CitationCards))
    })
    scope.remoteAccess.whenAccess('productPmKnowledge/list', function* () {
      yield scope.slots.inject('main', () => scope.slots.register({
        name: 'main', key: panelId, locale, inject: () => ({ api: scope.remote.productPmKnowledge }),
      }, KnowledgePage))
      yield scope.slots.inject('sidebar.panellist', () => scope.slots.register({
        name: 'sidebar.panellist', id: panelId, locale, label: () => t('title'),
      }, KnowledgeIcon))
    })
  })
  try {
    await ui
  } catch (error) {
    await ui.dispose()
    await disposeRemote()
    throw error
  }
  return async () => {
    await ui.dispose()
    await disposeRemote()
  }
}
