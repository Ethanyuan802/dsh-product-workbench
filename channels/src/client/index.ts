/** Dynamic browser plugin for the existing Settings section slot. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import remote from '../typert.remote-client.js'
import { ChannelsSection } from './ChannelsSection.tsx'
import { ChannelSettingsController } from './controller.ts'
import { NS, en, zh, ja, es, fr, de, ru, pt, type ChannelLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' { interface LocaleNamespaceMap { productPmChannels: ChannelLocaleKey } }
/** Services already supplied by the ordinary Web composition. */
export const inject = ['remote', 'slots', 'locale']
export { remote }

/** @param ctx - browser plugin lifetime. @returns disposer withdrawing UI before its generated Remote contribution. */
export async function apply(ctx: Context, mountRemote = true): Promise<() => Promise<void>> {
  const unmountRemote = mountRemote ? await ctx.remote.$mount(remote) : async () => {}
  const ui = ctx.inject(['remote.productPmChannels', 'slots', 'locale'], (child) => {
    child.effect(() => child.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }))
    const controller = new ChannelSettingsController(child.remote.productPmChannels)
    child.effect(() => () => { controller.dispose() })
    child.on('connection/reset', () => { void controller.refresh() })
    const t = child.locale.bind(NS)
    child.slots.inject('settings.section', () => child.slots.register({ name: 'settings.section', id: 'product-pm-channels', order: 25,
      label: () => t('title'), locale: NS, inject: () => ({ hooks: { page: controller.store }, controller, t }) }, ChannelsSection))
  })
  try { await ui } catch (error) { await ui.dispose(); await unmountRemote(); throw error }
  return async () => { await ui.dispose(); await unmountRemote() }
}
