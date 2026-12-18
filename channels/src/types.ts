import type {} from '@deepseek-ai/dsh-typert-protocol'
/** Channel data separates model-visible text from private reply capabilities. */
export interface ChannelAccount {
  /** Nonempty account identity, unique within the configured account list. */
  id: string
  /** Provider transport used by this account: DingTalk Stream or Weixin iLink. */
  kind: 'dingtalk' | 'weixin'
  /** Start the account transport when true; disabling it stops ingress and revokes pending replies. */
  enabled: boolean
  /** Permit replies through this account; automatic replies also require autoReply. */
  allowSending: boolean
  /** Opt into replies from the completed inbound turn with tools disabled; defaults to false. */
  autoReply?: boolean
  /** Credentials-service reference name for the provider secret; never the secret value itself. */
  credentialRef: string
  /** DingTalk application client ID; unused by Weixin accounts. */
  clientId?: string
  /** Weixin iLink HTTPS endpoint, restricted to ilinkai.weixin.qq.com; omitted uses the official endpoint. */
  baseUrl?: string
  /** Allowed provider sender IDs; * permits any sender, and an empty list denies every sender. */
  allowFrom: string[]
  /** Reject groups, require groupAllowFrom membership, or allow groups; sender allowFrom still applies. */
  groupPolicy: 'disabled' | 'allowlist' | 'open'
  /** Provider group IDs admitted when groupPolicy is allowlist; ignored for other policies. */
  groupAllowFrom: string[]
}

/** Explicit operational limits; deployment config owns every value. */
export interface ChannelLimits {
  /** Maximum duration in milliseconds of each adapter HTTP request. */
  timeoutMs: number
  /** Delay in milliseconds between Weixin update polls and retries after timeouts or failed admission. */
  pollIntervalMs: number
  /** Maximum UTF-8 byte length of one normalized incoming text or outgoing reply. */
  maxMessageBytes: number
  /** Per-account receipt retention target and automatic-reply admission cap; in-flight reply receipts remain protected. */
  dedupeEntries: number
  /** Maximum age in milliseconds of an inbound reply receipt and maximum wait for an automatic reply. */
  replyTtlMs: number
}

/** Authenticated inbound text, safe to persist in a DSH Session. */
export interface ChannelMessage {
  id: string
  accountId: string
  kind: 'dingtalk' | 'weixin'
  sender: string
  conversation: string
  group: boolean
  text: string
}

/** Short-lived provider capability; never passed to a model or persisted. */
export interface ReplyCapability {
  webhook?: string
  expiresAt?: number
  contextToken?: string
}

/** Normalization result; unsupported or unauthorized messages return null. */
export interface InboundMessage {
  message: ChannelMessage
  reply: ReplyCapability
}

/** Injected I/O makes protocol tests independent of accounts and network. */
export interface ChannelIO {
  fetch: typeof fetch
  credential: (ref: string) => Promise<string | undefined>
  receive: (message: ChannelMessage, autoReply: boolean) => void | ChannelAdmission | Promise<void | ChannelAdmission>
  now: () => number
  canAutoReply?: () => boolean
  connected?: () => void
  replyStatus?: (status: 'reply-sent' | 'reply-failed') => void
}

/** Read the final answer of the admitted turn after its reply receipt is committed. */
export interface ChannelAdmission {
  answer?: (signal: AbortSignal) => Promise<string | undefined>
}

/** Owner-visible account settings; secrets and credential reference names are omitted. */
export interface AccountView {
  id: string
  kind: 'dingtalk' | 'weixin'
  enabled: boolean
  allowSending: boolean
  autoReply?: boolean
  clientId: string
  allowFrom: string[]
  groupPolicy: 'disabled' | 'allowlist' | 'open'
  groupAllowFrom: string[]
  configured: boolean
  /** Never send message content, credentials or reply capabilities to the settings page. */
  failedDeliveries: string[]
  applied: boolean
  state: 'disabled' | 'connected' | 'admission-failed' | 'connecting' | 'received' | 'session-created' | 'reply-sent' | 'reply-failed' | 'stopped' | 'error'
}

/** Settings-page DingTalk editor input; a blank secret retains the saved value. */
export interface DingTalkSettings {
  id: string
  clientId: string
  clientSecret: string
  allowFrom: string[]
  groupPolicy: 'disabled' | 'allowlist' | 'open'
  groupAllowFrom: string[]
}

/** Explicit connection and reply permission updates from the owner. */
export interface AccountUpdate {
  id: string
  enabled: boolean
  allowSending: boolean
  autoReply?: boolean
  allowFrom: string[]
  groupPolicy: 'disabled' | 'allowlist' | 'open'
  groupAllowFrom: string[]
}

/** Client-safe login progress. The provider token and polling QR identifier never cross this surface. */
export interface LoginView {
  id: string
  state: 'waiting' | 'scanned' | 'verification-required' | 'saving' | 'confirmed' | 'expired' | 'blocked' | 'cancelled' | 'error'
  image: string | null
  expiresAt: number
}


declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'productPmChannels/forbidden': Record<string, never>
    'productPmChannels/failed': Record<string, never>
    'productPmChannels/not-saved': Record<string, never>
    'productPmChannels/not-applied': { reason: 'stop' | 'start' }
    'productPmChannels/cleanup-failed': Record<string, never>
  }
}
