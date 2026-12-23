/** Ordinary direct RPCs mirror the Host signature. Only the scoped import takes a SessionId on the wire. */
import type { RemoteResult, TypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type ProductPmKnowledge from './index.ts'
import type { CollectionId, KnowledgeImport } from './types.ts'

type Direct = 'list' | 'search' | 'documentGet' | 'beginUpload' | 'beginSourceReplacement'
  | 'appendUpload' | 'finishUpload' | 'uploadResult' | 'cancelUpload' | 'reindex' | 'createCollection'
  | 'renameCollection' | 'deleteCollection' | 'moveDocument' | 'deleteDocument'

type KnowledgeRemote = {
  [Name in Direct]: (...args: Parameters<ProductPmKnowledge[Name]>) => Promise<RemoteResult<Awaited<ReturnType<ProductPmKnowledge[Name]>>>>
} & {
  fillAction(agentId:SessionId,request:string):Promise<RemoteResult<string>>
  deliveryAction(agentId:SessionId,request:string):Promise<RemoteResult<string>>
  importWorkspaceFile(agentId: SessionId, path: string, collectionId?: CollectionId | null): Promise<RemoteResult<KnowledgeImport>>
}
type Endpoints = { [Name in keyof KnowledgeRemote as `productPmKnowledge/${Name}`]: KnowledgeRemote[Name] }

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteMap extends Endpoints {}
  interface TypertRemoteNamespaceMap {
    productPmKnowledge: KnowledgeRemote
  }
}

export declare const TYPERT_REMOTE: TypertRemoteInfo
export default TYPERT_REMOTE
