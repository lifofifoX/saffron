// EIP-1193 style errors, plus Saffron's own for wallet state. See docs/provider-api.md.
export const providerErrorCodes = {
  userRejected: 4001,
  unauthorized: 4100,
  unsupported: 4200,
  unsupportedNetwork: 4901,
  requestPending: -32002,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  insufficientFunds: -1001,
  assetAtRisk: -1002,
  indexerUnavailable: -1003,
  locked: -1004,
  broadcastUnknown: -1005,
} as const

export type ProviderErrorCode = (typeof providerErrorCodes)[keyof typeof providerErrorCodes]

export type ProviderFailure = { code: ProviderErrorCode; message: string }

export class ProviderError extends Error {
  readonly code: ProviderErrorCode

  constructor({ code, message }: ProviderFailure) {
    super(message)
    this.name = 'ProviderError'
    this.code = code
  }
}
