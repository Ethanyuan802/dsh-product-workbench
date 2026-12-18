import * as presentedFileLabel from './PresentedFileLabel.jsx'
import * as sessionTitle from './session-title.jsx'
import * as conversationSupport from './conversation-support.jsx'
import * as branding from './branding.jsx'
import * as diagnostics from './diagnostics.jsx'
import { createChannelsClient } from '../channels/lib/client-factory.js'
import { createKnowledgeClient } from '../knowledge/lib/client.js'
import { name } from '../package.json'

const integrations = [createKnowledgeClient(require), createChannelsClient(require)]
const features = [branding, conversationSupport, presentedFileLabel, sessionTitle, diagnostics, ...integrations]
// The knowledge namespace is installed by $mount below. Only child plugins can wait for it.
export const inject = [...new Set(features.flatMap(feature => feature.inject ?? []))]
  .filter(service => service !== 'remote.productPmKnowledge')

export async function apply(ctx) {
  await ctx.remote.$mount({
    package: name,
    descriptors: integrations.flatMap(feature => feature.remote.descriptors),
  })
  for (const feature of features) {
    ctx.plugin({ inject: feature.inject, apply: scope => feature.apply(scope, false) })
  }
}
