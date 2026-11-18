/** Validate channel-owned references before crossing the credential service boundary. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'

const REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * Admit a channel reference using the credential service's POSIX name grammar.
 * @param value - raw account reference, never the secret value.
 * @returns the same name with the credential service's compile-time brand.
 * @throws TypeError with the credential constructor's diagnostic when the name is invalid.
 */
export function channelCredentialRef(value: string): CredentialRef {
  if (!REF_PATTERN.test(value)) {
    throw new TypeError(`credential ref "${value}" must match ${String(REF_PATTERN)}`)
  }
  return brandString<CredentialRef>(value)
}
