/** Shared RC5 channel contract. The host build copies this source as a standalone module. */
import { z } from 'zod'

import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'

let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0$schema$value ??= z.string())
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_result$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_result$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_result$schema$value ??= z.object({
  'id': z.string(),
  'state': z.union([z.literal("cancelled"), z.literal("expired"), z.literal("blocked"), z.literal("error"), z.literal("waiting"), z.literal("scanned"), z.literal("verification-required"), z.literal("saving"), z.literal("confirmed")]),
  'image': z.union([z.literal(null), z.string()]),
  'expiresAt': z.number(),
}))
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0$schema$value ??= z.string())
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1$schema$value ??= z.string())
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_result$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_result$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_result$schema$value ??= z.object({
  'id': z.string(),
  'state': z.union([z.literal("cancelled"), z.literal("expired"), z.literal("blocked"), z.literal("error"), z.literal("waiting"), z.literal("scanned"), z.literal("verification-required"), z.literal("saving"), z.literal("confirmed")]),
  'image': z.union([z.literal(null), z.string()]),
  'expiresAt': z.number(),
}))
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0$schema$value ??= z.object({
  'id': z.string(),
  'clientId': z.string(),
  'clientSecret': z.string(),
  'allowFrom': z.array(z.string()),
  'groupPolicy': z.union([z.literal("open"), z.literal("disabled"), z.literal("allowlist")]),
  'groupAllowFrom': z.array(z.string()),
}))
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_result$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_result$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_result$schema$value ??= z.void())
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_snapshot_result$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_snapshot_result$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_snapshot_result$schema$value ??= z.object({
  'accounts': z.array(z.object({
  'id': z.string(),
  'kind': z.union([z.literal("dingtalk"), z.literal("weixin")]),
  'enabled': z.boolean(),
  'allowSending': z.boolean(),
  'autoReply': z.boolean().optional(),
  'clientId': z.string(),
  'allowFrom': z.array(z.string()),
  'groupPolicy': z.union([z.literal("open"), z.literal("disabled"), z.literal("allowlist")]),
  'groupAllowFrom': z.array(z.string()),
  'configured': z.boolean(),
  'applied': z.boolean(),
  'failedDeliveries': z.array(z.string()),
  'state': z.union([z.literal("connected"), z.literal("admission-failed"), z.literal("error"), z.literal("stopped"), z.literal("connecting"), z.literal("disabled"), z.literal("received"), z.literal("session-created"), z.literal("reply-sent"), z.literal("reply-failed")]),
})),
  'pollIntervalMs': z.number(),
}))
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_startWeixinLogin_result$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_startWeixinLogin_result$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_startWeixinLogin_result$schema$value ??= z.object({
  'id': z.string(),
  'state': z.union([z.literal("cancelled"), z.literal("expired"), z.literal("blocked"), z.literal("error"), z.literal("waiting"), z.literal("scanned"), z.literal("verification-required"), z.literal("saving"), z.literal("confirmed")]),
  'image': z.union([z.literal(null), z.string()]),
  'expiresAt': z.number(),
}))
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0$schema$value ??= z.object({
  'id': z.string(),
  'enabled': z.boolean(),
  'allowSending': z.boolean(),
  'autoReply': z.boolean().optional(),
  'allowFrom': z.array(z.string()),
  'groupPolicy': z.union([z.literal("open"), z.literal("disabled"), z.literal("allowlist")]),
  'groupAllowFrom': z.array(z.string()),
}))
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_result$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_result$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_result$schema$value ??= z.void())
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0_strict$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0_strict$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0_strict$schema$value ??= z.string())
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0_strict$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0_strict$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0_strict$schema$value ??= z.string())
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1_strict$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1_strict$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1_strict$schema$value ??= z.string())
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0_strict$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0_strict$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0_strict$schema$value ??= z.strictObject({
  'id': z.string(),
  'clientId': z.string(),
  'clientSecret': z.string(),
  'allowFrom': z.array(z.string()),
  'groupPolicy': z.union([z.literal("open"), z.literal("disabled"), z.literal("allowlist")]),
  'groupAllowFrom': z.array(z.string()),
}))
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0_strict$schema$value
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0_strict$schema = () => (_deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0_strict$schema$value ??= z.strictObject({
  'id': z.string(),
  'enabled': z.boolean(),
  'allowSending': z.boolean(),
  'autoReply': z.boolean().optional(),
  'allowFrom': z.array(z.string()),
  'groupPolicy': z.union([z.literal("open"), z.literal("disabled"), z.literal("allowlist")]),
  'groupAllowFrom': z.array(z.string()),
}))

function retry(method, description, names) {
  const prefix = `dsh-product-workbench#productPmChannels/${method}`
  const parameters = names.map(name => {
    const codec = { mode: 'strict', typeSymbol: `${prefix}:${name}`, create: () => z.string(), jsonSchema: { type: 'string' } }
    return { name, description: name === 'id' ? 'Channel account ID.' : 'Failed delivery ID.', source: 'json', codec, strictCodec: codec }
  })
  return {
    service: 'productPmChannels', description, invocation: { kind: 'direct' }, parameters,
    result: { mode: 'strict', typeSymbol: `${prefix}:result`, create: () => z.void(), jsonSchemaError: 'typert tool schema: unsupported void value' },
  }
}

export const TYPERT_REMOTE = createTypertRemoteInfo({
  package: 'dsh-product-workbench',
  methods: {
    'productPmChannels/retryAccount': retry('retryAccount', 'Retry one saved account.', ['id']),
    'productPmChannels/retryDelivery': retry('retryDelivery', 'Retry one failed local admission.', ['id', 'deliveryId']),
    'productPmChannels/cancelWeixinLogin': {
      service: 'productPmChannels',
      description: 'Cancel an outstanding Weixin login attempt.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'id',
          description: 'Active login attempt.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: 'dsh-product-workbench#productPmChannels/cancelWeixinLogin:id',
            create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0$schema,
            jsonSchema: {"type":"string"},
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: 'dsh-product-workbench#productPmChannels/cancelWeixinLogin:id',
            create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0_strict$schema,
            jsonSchema: {"type":"string"},
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-product-workbench/types#LoginView',
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_result$schema,
        description: 'The final safe state of the attempt.',
        jsonSchema: {"type":"object","properties":{"id":{"type":"string"},"state":{"type":"string","enum":["cancelled","expired","blocked","error","waiting","scanned","verification-required","saving","confirmed"]},"image":{"oneOf":[{"type":"null","const":null},{"type":"string"}]},"expiresAt":{"type":"number"}},"required":["id","state","image","expiresAt"],"additionalProperties":true},
      },
      sourceLocation: {"file":"packages/experimental/product-pm-channels/src/index.ts","line":288,"column":9},
    },
    'productPmChannels/pollWeixinLogin': {
      service: 'productPmChannels',
      description: 'Check the status of a Weixin login attempt.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'id',
          description: 'Active login attempt.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: 'dsh-product-workbench#productPmChannels/pollWeixinLogin:id',
            create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0$schema,
            jsonSchema: {"type":"string"},
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: 'dsh-product-workbench#productPmChannels/pollWeixinLogin:id',
            create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0_strict$schema,
            jsonSchema: {"type":"string"},
          },
        },
        {
          name: 'verifyCode',
          description: 'Phone challenge digits, or an empty string.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: 'dsh-product-workbench#productPmChannels/pollWeixinLogin:verifyCode',
            create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1$schema,
            jsonSchema: {"type":"string"},
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: 'dsh-product-workbench#productPmChannels/pollWeixinLogin:verifyCode',
            create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1_strict$schema,
            jsonSchema: {"type":"string"},
          },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-product-workbench/types#LoginView',
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_result$schema,
        description: 'Safe login progress after any credential commit.',
        jsonSchema: {"type":"object","properties":{"id":{"type":"string"},"state":{"type":"string","enum":["cancelled","expired","blocked","error","waiting","scanned","verification-required","saving","confirmed"]},"image":{"oneOf":[{"type":"null","const":null},{"type":"string"}]},"expiresAt":{"type":"number"}},"required":["id","state","image","expiresAt"],"additionalProperties":true},
      },
      sourceLocation: {"file":"packages/experimental/product-pm-channels/src/index.ts","line":277,"column":9},
    },
    'productPmChannels/saveDingTalk': {
      service: 'productPmChannels',
      description: 'Save a disabled DingTalk account and its credential.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'input',
          description: 'Reviewed settings. An empty secret retains the stored credential.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: 'dsh-product-workbench/types#DingTalkSettings',
            create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0$schema,
            jsonSchema: {"type":"object","properties":{"id":{"type":"string"},"clientId":{"type":"string"},"clientSecret":{"type":"string"},"allowFrom":{"type":"array","items":{"type":"string"}},"groupPolicy":{"type":"string","enum":["open","disabled","allowlist"]},"groupAllowFrom":{"type":"array","items":{"type":"string"}}},"required":["id","clientId","clientSecret","allowFrom","groupPolicy","groupAllowFrom"],"additionalProperties":true},
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: 'dsh-product-workbench/types#DingTalkSettings',
            create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0_strict$schema,
            jsonSchema: {"type":"object","properties":{"id":{"type":"string"},"clientId":{"type":"string"},"clientSecret":{"type":"string"},"allowFrom":{"type":"array","items":{"type":"string"}},"groupPolicy":{"type":"string","enum":["open","disabled","allowlist"]},"groupAllowFrom":{"type":"array","items":{"type":"string"}}},"required":["id","clientId","clientSecret","allowFrom","groupPolicy","groupAllowFrom"],"additionalProperties":false},
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-product-workbench#productPmChannels/saveDingTalk:result',
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_result$schema,
        jsonSchemaError: 'typert tool schema: unsupported void value',
      },
      sourceLocation: {"file":"packages/experimental/product-pm-channels/src/index.ts","line":228,"column":9},
    },
    'productPmChannels/snapshot': {
      service: 'productPmChannels',
      description: 'Read the current channel configuration and connection state.',
      invocation: { kind: 'direct' },
      parameters: [
      ],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-product-workbench#productPmChannels/snapshot:result',
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_snapshot_result$schema,
        description: 'Account metadata and configured-state flags.',
        jsonSchema: {"type":"object","properties":{"accounts":{"type":"array","items":{"type":"object","properties":{"id":{"type":"string"},"kind":{"type":"string","enum":["dingtalk","weixin"]},"enabled":{"type":"boolean"},"allowSending":{"type":"boolean"},"autoReply":{"type":"boolean"},"clientId":{"type":"string"},"allowFrom":{"type":"array","items":{"type":"string"}},"groupPolicy":{"type":"string","enum":["open","disabled","allowlist"]},"groupAllowFrom":{"type":"array","items":{"type":"string"}},"configured":{"type":"boolean"},"state":{"type":"string","enum":["error","stopped","connecting","disabled","received","session-created","reply-sent","reply-failed","connected","admission-failed"]},"failedDeliveries":{"type":"array","items":{"type":"string"}},"applied":{"type":"boolean"}},"required":["id","kind","enabled","allowSending","clientId","allowFrom","groupPolicy","groupAllowFrom","configured","state","failedDeliveries","applied"],"additionalProperties":true}},"pollIntervalMs":{"type":"number"}},"required":["accounts","pollIntervalMs"],"additionalProperties":true},
      },
      sourceLocation: {"file":"packages/experimental/product-pm-channels/src/index.ts","line":209,"column":9},
    },
    'productPmChannels/startWeixinLogin': {
      service: 'productPmChannels',
      description: 'Start an owner-authorized Weixin login attempt.',
      invocation: { kind: 'direct' },
      parameters: [
      ],
      cancellation: { parameter: 'signal' },
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-product-workbench/types#LoginView',
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_startWeixinLogin_result$schema,
        description: 'A locally generated QR image and safe attempt metadata.',
        jsonSchema: {"type":"object","properties":{"id":{"type":"string"},"state":{"type":"string","enum":["cancelled","expired","blocked","error","waiting","scanned","verification-required","saving","confirmed"]},"image":{"oneOf":[{"type":"null","const":null},{"type":"string"}]},"expiresAt":{"type":"number"}},"required":["id","state","image","expiresAt"],"additionalProperties":true},
      },
      sourceLocation: {"file":"packages/experimental/product-pm-channels/src/index.ts","line":267,"column":9},
    },
    'productPmChannels/updateAccount': {
      service: 'productPmChannels',
      description: 'Update account policy and reconcile its connection.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'input',
          description: 'Explicit account policy and activation choice.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: 'dsh-product-workbench/types#AccountUpdate',
            create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0$schema,
            jsonSchema: {"type":"object","properties":{"id":{"type":"string"},"enabled":{"type":"boolean"},"allowSending":{"type":"boolean"},"autoReply":{"type":"boolean"},"allowFrom":{"type":"array","items":{"type":"string"}},"groupPolicy":{"type":"string","enum":["open","disabled","allowlist"]},"groupAllowFrom":{"type":"array","items":{"type":"string"}}},"required":["id","enabled","allowSending","allowFrom","groupPolicy","groupAllowFrom"],"additionalProperties":true},
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: 'dsh-product-workbench/types#AccountUpdate',
            create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0_strict$schema,
            jsonSchema: {"type":"object","properties":{"id":{"type":"string"},"enabled":{"type":"boolean"},"allowSending":{"type":"boolean"},"autoReply":{"type":"boolean"},"allowFrom":{"type":"array","items":{"type":"string"}},"groupPolicy":{"type":"string","enum":["open","disabled","allowlist"]},"groupAllowFrom":{"type":"array","items":{"type":"string"}}},"required":["id","enabled","allowSending","allowFrom","groupPolicy","groupAllowFrom"],"additionalProperties":false},
          },
        },
      ],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-product-workbench#productPmChannels/updateAccount:result',
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_result$schema,
        jsonSchemaError: 'typert tool schema: unsupported void value',
      },
      sourceLocation: {"file":"packages/experimental/product-pm-channels/src/index.ts","line":247,"column":9},
    },
  },
}, z)

export const TYPERT = {
  package: 'dsh-product-workbench',
  face: 'host',
  schemas: [
  ],
  get invocations() { return TYPERT_REMOTE.descriptors },
  model: {
    "services": [
      {
        "description": "Account configuration, QR login and transport lifetimes share one plugin owner.",
        "summary": "Account configuration, QR login and transport lifetimes share one plugin owner.",
        "tags": [],
        "jsDoc": "/** Account configuration, QR login and transport lifetimes share one plugin owner. */",
        "key": "productPmChannels",
        "exportName": "ProductPmChannels",
        "members": [
          {
            "kind": "method",
            "name": "snapshot",
            "signature": "@Remote async snapshot(): Promise<{ accounts: AccountView[]; pollIntervalMs: number }>",
            "summary": "Read the current channel configuration and connection state.",
            "jsDoc": "/**\n * Read the current channel configuration and connection state.\n * @returns Account metadata and configured-state flags.\n */"
          },
          {
            "kind": "method",
            "name": "saveDingTalk",
            "signature": "@Remote async saveDingTalk(input: DingTalkSettings): Promise<void>",
            "summary": "Save a disabled DingTalk account and its credential.",
            "jsDoc": "/**\n * Save a disabled DingTalk account and its credential.\n * @param input - Reviewed settings. An empty secret retains the stored credential.\n */"
          },
          {
            "kind": "method",
            "name": "updateAccount",
            "signature": "@Remote async updateAccount(input: AccountUpdate): Promise<void>",
            "summary": "Update account policy and reconcile its connection.",
            "jsDoc": "/**\n * Update account policy and reconcile its connection.\n * @param input - Explicit account policy and activation choice.\n */"
          },
          {
            "kind": "method",
            "name": "startWeixinLogin",
            "signature": "@Remote async startWeixinLogin(signal: AbortSignal): Promise<LoginView>",
            "summary": "Start an owner-authorized Weixin login attempt.",
            "jsDoc": "/**\n * Start an owner-authorized Weixin login attempt.\n * @param signal - Request cancellation signal.\n * @returns A locally generated QR image and safe attempt metadata.\n */"
          },
          {
            "kind": "method",
            "name": "pollWeixinLogin",
            "signature": "@Remote async pollWeixinLogin(id: string, verifyCode: string, signal: AbortSignal): Promise<LoginView>",
            "summary": "Check the status of a Weixin login attempt.",
            "jsDoc": "/**\n * Check the status of a Weixin login attempt.\n * @param id - Active login attempt.\n * @param verifyCode - Phone challenge digits, or an empty string.\n * @param signal - Request cancellation signal.\n * @returns Safe login progress after any credential commit.\n */"
          },
          {
            "kind": "method",
            "name": "cancelWeixinLogin",
            "signature": "@Remote async cancelWeixinLogin(id: string): Promise<LoginView>",
            "summary": "Cancel an outstanding Weixin login attempt.",
            "jsDoc": "/**\n * Cancel an outstanding Weixin login attempt.\n * @param id - Active login attempt.\n * @returns The final safe state of the attempt.\n */"
          },
          {
            "kind": "method",
            "name": "reply",
            "signature": "async reply(accountId: string, deliveryId: string, text: string, signal: AbortSignal): Promise<void>",
            "summary": "Send text to the recipient of an admitted channel delivery.",
            "jsDoc": "/**\n * Send text to the recipient of an admitted channel delivery.\n * @param accountId - Account with explicit sending permission.\n * @param deliveryId - Admitted message with an active reply receipt.\n * @param text - Reviewed reply text.\n * @param signal - Request cancellation signal.\n */"
          },
          {
            "kind": "method",
            "name": "retryAccount",
            "signature": "@Remote async retryAccount(id: string): Promise<void>",
            "summary": "Retry one saved account."
          },
          {
            "kind": "method",
            "name": "retryDelivery",
            "signature": "@Remote async retryDelivery(id: string, deliveryId: string): Promise<void>",
            "summary": "Retry one failed local admission."
          }
        ],
        "types": [
          {
            "name": "AccountUpdate",
            "declaration": "export interface AccountUpdate {\n    id: string;\n    enabled: boolean;\n    allowSending: boolean;\n    autoReply?: boolean;\n    allowFrom: string[];\n    groupPolicy: 'disabled' | 'allowlist' | 'open';\n    groupAllowFrom: string[];\n}"
          },
          {
            "name": "AccountView",
            "declaration": "export interface AccountView {\n  id: string\n  kind: 'dingtalk' | 'weixin'\n  enabled: boolean\n  allowSending: boolean\n  autoReply?: boolean\n  clientId: string\n  allowFrom: string[]\n  groupPolicy: 'disabled' | 'allowlist' | 'open'\n  groupAllowFrom: string[]\n  configured: boolean\n  /** Never send message content, credentials or reply capabilities to the settings page. */\n  failedDeliveries: string[]\n  applied: boolean\n  state: 'disabled' | 'connected' | 'admission-failed' | 'connecting' | 'received' | 'session-created' | 'reply-sent' | 'reply-failed' | 'stopped' | 'error'\n}"
          },
          {
            "name": "DingTalkSettings",
            "declaration": "export interface DingTalkSettings {\n    id: string;\n    clientId: string;\n    clientSecret: string;\n    allowFrom: string[];\n    groupPolicy: 'disabled' | 'allowlist' | 'open';\n    groupAllowFrom: string[];\n}"
          },
          {
            "name": "LoginView",
            "declaration": "export interface LoginView {\n    id: string;\n    state: 'waiting' | 'scanned' | 'verification-required' | 'saving' | 'confirmed' | 'expired' | 'blocked' | 'cancelled' | 'error';\n    image: string | null;\n    expiresAt: number;\n}"
          }
        ]
      }
    ],
    "events": [],
    "objects": []
  },
}
