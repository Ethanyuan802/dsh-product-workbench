import { TYPERT as channels } from './channels/lib/typert.host.js'
import { TYPERT as knowledge } from './knowledge/lib/typert.host.js'

export const TYPERT = {
  package: 'dsh-product-workbench',
  face: 'host',
  schemas: [...channels.schemas, ...knowledge.schemas],
  get invocations() { return [...channels.invocations, ...knowledge.invocations] },
  model: {
    services: [...channels.model.services, ...knowledge.model.services],
    events: [...channels.model.events, ...knowledge.model.events],
    objects: [...channels.model.objects, ...knowledge.model.objects],
  },
}
