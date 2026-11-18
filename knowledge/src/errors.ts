/** Stable failure codes at the tool and RPC boundaries. */
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'workbench-knowledge/rejected': { readonly reason: string }
  }
}

/** A failure recognized by both the tool runtime and the Gateway. */
export class KnowledgeError extends HarnessError {
  /** Structural marker recognized by Typert Gateway. */
  readonly isDSHRemoteError = true
  /** Stable domain reason accompanying the common rejection code. */
  readonly details: { readonly reason: string }

  /**
   * Identify a rejected operation for both tools and Remote calls.
   * @param reason - stable rejection reason.
   * @param message - safe explanation.
   */
  constructor(reason: string, message: string) {
    super(message, 'workbench-knowledge/rejected')
    this.details = { reason }
  }
}
