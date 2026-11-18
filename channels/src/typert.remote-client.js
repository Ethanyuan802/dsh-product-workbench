// Generated Remote contribution, extracted from the corresponding DSH client bundle.
import * as zod from 'zod'
import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'

let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0$schema$value ??= zod.z.string();
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_result$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_result$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_result$schema$value ??= zod.z.object({
  "id": zod.z.string(),
  "state": zod.z.union([
    zod.z.literal("cancelled"),
    zod.z.literal("expired"),
    zod.z.literal("blocked"),
    zod.z.literal("error"),
    zod.z.literal("waiting"),
    zod.z.literal("scanned"),
    zod.z.literal("verification-required"),
    zod.z.literal("saving"),
    zod.z.literal("confirmed")
  ]),
  "image": zod.z.union([zod.z.literal(null), zod.z.string()]),
  "expiresAt": zod.z.number()
});
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0$schema$value ??= zod.z.string();
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1$schema$value ??= zod.z.string();
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_result$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_result$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_result$schema$value ??= zod.z.object({
  "id": zod.z.string(),
  "state": zod.z.union([
    zod.z.literal("cancelled"),
    zod.z.literal("expired"),
    zod.z.literal("blocked"),
    zod.z.literal("error"),
    zod.z.literal("waiting"),
    zod.z.literal("scanned"),
    zod.z.literal("verification-required"),
    zod.z.literal("saving"),
    zod.z.literal("confirmed")
  ]),
  "image": zod.z.union([zod.z.literal(null), zod.z.string()]),
  "expiresAt": zod.z.number()
});
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0$schema$value ??= zod.z.object({
  "id": zod.z.string(),
  "clientId": zod.z.string(),
  "clientSecret": zod.z.string(),
  "allowFrom": zod.z.array(zod.z.string()),
  "groupPolicy": zod.z.union([
    zod.z.literal("open"),
    zod.z.literal("disabled"),
    zod.z.literal("allowlist")
  ]),
  "groupAllowFrom": zod.z.array(zod.z.string())
});
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_result$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_result$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_result$schema$value ??= zod.z.void();
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_snapshot_result$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_snapshot_result$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_snapshot_result$schema$value ??= zod.z.object({
  "accounts": zod.z.array(zod.z.object({
    "id": zod.z.string(),
    "kind": zod.z.union([zod.z.literal("dingtalk"), zod.z.literal("weixin")]),
    "enabled": zod.z.boolean(),
    "allowSending": zod.z.boolean(),
    "autoReply": zod.z.boolean().optional(),
    "clientId": zod.z.string(),
    "allowFrom": zod.z.array(zod.z.string()),
    "groupPolicy": zod.z.union([
      zod.z.literal("open"),
      zod.z.literal("disabled"),
      zod.z.literal("allowlist")
    ]),
    "groupAllowFrom": zod.z.array(zod.z.string()),
    "configured": zod.z.boolean(),
    "state": zod.z.union([
      zod.z.literal("error"),
      zod.z.literal("stopped"),
      zod.z.literal("connecting"),
      zod.z.literal("disabled"),
      zod.z.literal("received"),
      zod.z.literal("session-created"),
      zod.z.literal("reply-sent"),
      zod.z.literal("reply-failed")
    ])
  })),
  "pollIntervalMs": zod.z.number()
});
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_startWeixinLogin_result$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_startWeixinLogin_result$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_startWeixinLogin_result$schema$value ??= zod.z.object({
  "id": zod.z.string(),
  "state": zod.z.union([
    zod.z.literal("cancelled"),
    zod.z.literal("expired"),
    zod.z.literal("blocked"),
    zod.z.literal("error"),
    zod.z.literal("waiting"),
    zod.z.literal("scanned"),
    zod.z.literal("verification-required"),
    zod.z.literal("saving"),
    zod.z.literal("confirmed")
  ]),
  "image": zod.z.union([zod.z.literal(null), zod.z.string()]),
  "expiresAt": zod.z.number()
});
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0$schema$value ??= zod.z.object({
  "id": zod.z.string(),
  "enabled": zod.z.boolean(),
  "allowSending": zod.z.boolean(),
  "autoReply": zod.z.boolean().optional(),
  "allowFrom": zod.z.array(zod.z.string()),
  "groupPolicy": zod.z.union([
    zod.z.literal("open"),
    zod.z.literal("disabled"),
    zod.z.literal("allowlist")
  ]),
  "groupAllowFrom": zod.z.array(zod.z.string())
});
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_result$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_result$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_result$schema$value ??= zod.z.void();
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0_strict$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0_strict$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0_strict$schema$value ??= zod.z.string();
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0_strict$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0_strict$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0_strict$schema$value ??= zod.z.string();
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1_strict$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1_strict$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1_strict$schema$value ??= zod.z.string();
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0_strict$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0_strict$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0_strict$schema$value ??= zod.z.strictObject({
  "id": zod.z.string(),
  "clientId": zod.z.string(),
  "clientSecret": zod.z.string(),
  "allowFrom": zod.z.array(zod.z.string()),
  "groupPolicy": zod.z.union([
    zod.z.literal("open"),
    zod.z.literal("disabled"),
    zod.z.literal("allowlist")
  ]),
  "groupAllowFrom": zod.z.array(zod.z.string())
});
let _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0_strict$schema$value;
const _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0_strict$schema = () => _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0_strict$schema$value ??= zod.z.strictObject({
  "id": zod.z.string(),
  "enabled": zod.z.boolean(),
  "allowSending": zod.z.boolean(),
  "autoReply": zod.z.boolean().optional(),
  "allowFrom": zod.z.array(zod.z.string()),
  "groupPolicy": zod.z.union([
    zod.z.literal("open"),
    zod.z.literal("disabled"),
    zod.z.literal("allowlist")
  ]),
  "groupAllowFrom": zod.z.array(zod.z.string())
});
const TYPERT_REMOTE = createTypertRemoteInfo({
  package: "dsh-product-workbench",
  methods: {
    "productPmChannels/cancelWeixinLogin": {
      service: "productPmChannels",
      description: "Cancel an outstanding Weixin login attempt.",
      invocation: { kind: "direct" },
      parameters: [{
        name: "id",
        description: "Active login attempt.",
        source: "json",
        codec: {
          mode: "strict",
          typeSymbol: "dsh-product-workbench#productPmChannels/cancelWeixinLogin:id",
          create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0$schema,
          jsonSchema: { "type": "string" }
        },
        strictCodec: {
          mode: "strict",
          typeSymbol: "dsh-product-workbench#productPmChannels/cancelWeixinLogin:id",
          create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_parameter_0_strict$schema,
          jsonSchema: { "type": "string" }
        }
      }],
      result: {
        mode: "strict",
        typeSymbol: "dsh-product-workbench/types#LoginView",
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_cancelWeixinLogin_result$schema,
        description: "The final safe state of the attempt.",
        jsonSchema: {
          "type": "object",
          "properties": {
            "id": { "type": "string" },
            "state": {
              "type": "string",
              "enum": [
                "cancelled",
                "expired",
                "blocked",
                "error",
                "waiting",
                "scanned",
                "verification-required",
                "saving",
                "confirmed"
              ]
            },
            "image": { "oneOf": [{
              "type": "null",
              "const": null
            }, { "type": "string" }] },
            "expiresAt": { "type": "number" }
          },
          "required": [
            "id",
            "state",
            "image",
            "expiresAt"
          ],
          "additionalProperties": true
        }
      },
      sourceLocation: {
        "file": "packages/experimental/product-pm-channels/src/index.ts",
        "line": 288,
        "column": 9
      }
    },
    "productPmChannels/pollWeixinLogin": {
      service: "productPmChannels",
      description: "Check the status of a Weixin login attempt.",
      invocation: { kind: "direct" },
      parameters: [{
        name: "id",
        description: "Active login attempt.",
        source: "json",
        codec: {
          mode: "strict",
          typeSymbol: "dsh-product-workbench#productPmChannels/pollWeixinLogin:id",
          create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0$schema,
          jsonSchema: { "type": "string" }
        },
        strictCodec: {
          mode: "strict",
          typeSymbol: "dsh-product-workbench#productPmChannels/pollWeixinLogin:id",
          create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_0_strict$schema,
          jsonSchema: { "type": "string" }
        }
      }, {
        name: "verifyCode",
        description: "Phone challenge digits, or an empty string.",
        source: "json",
        codec: {
          mode: "strict",
          typeSymbol: "dsh-product-workbench#productPmChannels/pollWeixinLogin:verifyCode",
          create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1$schema,
          jsonSchema: { "type": "string" }
        },
        strictCodec: {
          mode: "strict",
          typeSymbol: "dsh-product-workbench#productPmChannels/pollWeixinLogin:verifyCode",
          create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_parameter_1_strict$schema,
          jsonSchema: { "type": "string" }
        }
      }],
      cancellation: { parameter: "signal" },
      result: {
        mode: "strict",
        typeSymbol: "dsh-product-workbench/types#LoginView",
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_pollWeixinLogin_result$schema,
        description: "Safe login progress after any credential commit.",
        jsonSchema: {
          "type": "object",
          "properties": {
            "id": { "type": "string" },
            "state": {
              "type": "string",
              "enum": [
                "cancelled",
                "expired",
                "blocked",
                "error",
                "waiting",
                "scanned",
                "verification-required",
                "saving",
                "confirmed"
              ]
            },
            "image": { "oneOf": [{
              "type": "null",
              "const": null
            }, { "type": "string" }] },
            "expiresAt": { "type": "number" }
          },
          "required": [
            "id",
            "state",
            "image",
            "expiresAt"
          ],
          "additionalProperties": true
        }
      },
      sourceLocation: {
        "file": "packages/experimental/product-pm-channels/src/index.ts",
        "line": 277,
        "column": 9
      }
    },
    "productPmChannels/saveDingTalk": {
      service: "productPmChannels",
      description: "Save a disabled DingTalk account and its credential.",
      invocation: { kind: "direct" },
      parameters: [{
        name: "input",
        description: "Reviewed settings. An empty secret retains the stored credential.",
        source: "json",
        codec: {
          mode: "strict",
          typeSymbol: "dsh-product-workbench/types#DingTalkSettings",
          create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0$schema,
          jsonSchema: {
            "type": "object",
            "properties": {
              "id": { "type": "string" },
              "clientId": { "type": "string" },
              "clientSecret": { "type": "string" },
              "allowFrom": {
                "type": "array",
                "items": { "type": "string" }
              },
              "groupPolicy": {
                "type": "string",
                "enum": [
                  "open",
                  "disabled",
                  "allowlist"
                ]
              },
              "groupAllowFrom": {
                "type": "array",
                "items": { "type": "string" }
              }
            },
            "required": [
              "id",
              "clientId",
              "clientSecret",
              "allowFrom",
              "groupPolicy",
              "groupAllowFrom"
            ],
            "additionalProperties": true
          }
        },
        strictCodec: {
          mode: "strict",
          typeSymbol: "dsh-product-workbench/types#DingTalkSettings",
          create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_parameter_0_strict$schema,
          jsonSchema: {
            "type": "object",
            "properties": {
              "id": { "type": "string" },
              "clientId": { "type": "string" },
              "clientSecret": { "type": "string" },
              "allowFrom": {
                "type": "array",
                "items": { "type": "string" }
              },
              "groupPolicy": {
                "type": "string",
                "enum": [
                  "open",
                  "disabled",
                  "allowlist"
                ]
              },
              "groupAllowFrom": {
                "type": "array",
                "items": { "type": "string" }
              }
            },
            "required": [
              "id",
              "clientId",
              "clientSecret",
              "allowFrom",
              "groupPolicy",
              "groupAllowFrom"
            ],
            "additionalProperties": false
          }
        }
      }],
      result: {
        mode: "strict",
        typeSymbol: "dsh-product-workbench#productPmChannels/saveDingTalk:result",
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_saveDingTalk_result$schema,
        jsonSchemaError: "typert tool schema: unsupported void value"
      },
      sourceLocation: {
        "file": "packages/experimental/product-pm-channels/src/index.ts",
        "line": 228,
        "column": 9
      }
    },
    "productPmChannels/snapshot": {
      service: "productPmChannels",
      description: "Read the current channel configuration and connection state.",
      invocation: { kind: "direct" },
      parameters: [],
      result: {
        mode: "strict",
        typeSymbol: "dsh-product-workbench#productPmChannels/snapshot:result",
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_snapshot_result$schema,
        description: "Account metadata and configured-state flags.",
        jsonSchema: {
          "type": "object",
          "properties": {
            "accounts": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "id": { "type": "string" },
                  "kind": {
                    "type": "string",
                    "enum": ["dingtalk", "weixin"]
                  },
                  "enabled": { "type": "boolean" },
                  "allowSending": { "type": "boolean" },
                  "autoReply": { "type": "boolean" },
                  "clientId": { "type": "string" },
                  "allowFrom": {
                    "type": "array",
                    "items": { "type": "string" }
                  },
                  "groupPolicy": {
                    "type": "string",
                    "enum": [
                      "open",
                      "disabled",
                      "allowlist"
                    ]
                  },
                  "groupAllowFrom": {
                    "type": "array",
                    "items": { "type": "string" }
                  },
                  "configured": { "type": "boolean" },
                  "state": {
                    "type": "string",
                    "enum": [
                      "error",
                      "stopped",
                      "connecting",
                      "disabled",
                      "received",
                      "session-created",
                      "reply-sent",
                      "reply-failed"
                    ]
                  }
                },
                "required": [
                  "id",
                  "kind",
                  "enabled",
                  "allowSending",
                  "clientId",
                  "allowFrom",
                  "groupPolicy",
                  "groupAllowFrom",
                  "configured",
                  "state"
                ],
                "additionalProperties": true
              }
            },
            "pollIntervalMs": { "type": "number" }
          },
          "required": ["accounts", "pollIntervalMs"],
          "additionalProperties": true
        }
      },
      sourceLocation: {
        "file": "packages/experimental/product-pm-channels/src/index.ts",
        "line": 209,
        "column": 9
      }
    },
    "productPmChannels/startWeixinLogin": {
      service: "productPmChannels",
      description: "Start an owner-authorized Weixin login attempt.",
      invocation: { kind: "direct" },
      parameters: [],
      cancellation: { parameter: "signal" },
      result: {
        mode: "strict",
        typeSymbol: "dsh-product-workbench/types#LoginView",
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_startWeixinLogin_result$schema,
        description: "A locally generated QR image and safe attempt metadata.",
        jsonSchema: {
          "type": "object",
          "properties": {
            "id": { "type": "string" },
            "state": {
              "type": "string",
              "enum": [
                "cancelled",
                "expired",
                "blocked",
                "error",
                "waiting",
                "scanned",
                "verification-required",
                "saving",
                "confirmed"
              ]
            },
            "image": { "oneOf": [{
              "type": "null",
              "const": null
            }, { "type": "string" }] },
            "expiresAt": { "type": "number" }
          },
          "required": [
            "id",
            "state",
            "image",
            "expiresAt"
          ],
          "additionalProperties": true
        }
      },
      sourceLocation: {
        "file": "packages/experimental/product-pm-channels/src/index.ts",
        "line": 267,
        "column": 9
      }
    },
    "productPmChannels/updateAccount": {
      service: "productPmChannels",
      description: "Update account policy and reconcile its connection.",
      invocation: { kind: "direct" },
      parameters: [{
        name: "input",
        description: "Explicit account policy and activation choice.",
        source: "json",
        codec: {
          mode: "strict",
          typeSymbol: "dsh-product-workbench/types#AccountUpdate",
          create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0$schema,
          jsonSchema: {
            "type": "object",
            "properties": {
              "id": { "type": "string" },
              "enabled": { "type": "boolean" },
              "allowSending": { "type": "boolean" },
              "autoReply": { "type": "boolean" },
              "allowFrom": {
                "type": "array",
                "items": { "type": "string" }
              },
              "groupPolicy": {
                "type": "string",
                "enum": [
                  "open",
                  "disabled",
                  "allowlist"
                ]
              },
              "groupAllowFrom": {
                "type": "array",
                "items": { "type": "string" }
              }
            },
            "required": [
              "id",
              "enabled",
              "allowSending",
              "allowFrom",
              "groupPolicy",
              "groupAllowFrom"
            ],
            "additionalProperties": true
          }
        },
        strictCodec: {
          mode: "strict",
          typeSymbol: "dsh-product-workbench/types#AccountUpdate",
          create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_parameter_0_strict$schema,
          jsonSchema: {
            "type": "object",
            "properties": {
              "id": { "type": "string" },
              "enabled": { "type": "boolean" },
              "allowSending": { "type": "boolean" },
              "autoReply": { "type": "boolean" },
              "allowFrom": {
                "type": "array",
                "items": { "type": "string" }
              },
              "groupPolicy": {
                "type": "string",
                "enum": [
                  "open",
                  "disabled",
                  "allowlist"
                ]
              },
              "groupAllowFrom": {
                "type": "array",
                "items": { "type": "string" }
              }
            },
            "required": [
              "id",
              "enabled",
              "allowSending",
              "allowFrom",
              "groupPolicy",
              "groupAllowFrom"
            ],
            "additionalProperties": false
          }
        }
      }],
      result: {
        mode: "strict",
        typeSymbol: "dsh-product-workbench#productPmChannels/updateAccount:result",
        create: _deepseek_ai_dsh_workbench_pm_channels_productPmChannels_updateAccount_result$schema,
        jsonSchemaError: "typert tool schema: unsupported void value"
      },
      sourceLocation: {
        "file": "packages/experimental/product-pm-channels/src/index.ts",
        "line": 247,
        "column": 9
      }
    }
  }
}, zod.z);

export default TYPERT_REMOTE
