/** The channel RPCs are direct. Their abort signals are the last client argument. */
import type { RemoteResult, TypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol'
import type ProductPmChannels from './index.ts'

type Direct = 'snapshot' | 'saveDingTalk' | 'updateAccount' | 'retryAccount' | 'retryDelivery'
  | 'startWeixinLogin' | 'pollWeixinLogin' | 'cancelWeixinLogin'
type ChannelRemote = {
  [Name in Direct]: (...args: Parameters<ProductPmChannels[Name]>) => Promise<RemoteResult<Awaited<ReturnType<ProductPmChannels[Name]>>>>
}
type Endpoints = { [Name in keyof ChannelRemote as `productPmChannels/${Name}`]: ChannelRemote[Name] }

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteMap extends Endpoints {}
  interface TypertRemoteNamespaceMap {
    productPmChannels: ChannelRemote
  }
}

export declare const TYPERT_REMOTE: TypertRemoteInfo
export default TYPERT_REMOTE
