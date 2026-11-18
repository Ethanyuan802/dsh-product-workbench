import * as branding from './branding.jsx'
import * as diagnostics from './diagnostics.jsx'
import { createChannelsClient } from '../channels/lib/client-factory.js'
import { createKnowledgeClient } from '../knowledge/lib/client.js'
import { name } from '../package.json'

const integrations = [createKnowledgeClient(require), createChannelsClient(require)]
const features = [branding, diagnostics, ...integrations]
export const inject = [...new Set(features.flatMap(feature => feature.inject ?? []))]

export async function apply(ctx) {
  await ctx.remote.$mount({
    package: name,
    descriptors: integrations.flatMap(feature => feature.remote.descriptors),
  })
  for (const feature of features) {
    ctx.plugin({ inject: feature.inject, apply: scope => feature.apply(scope, false) })
  }
}
