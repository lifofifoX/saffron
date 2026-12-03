import { randomBytes } from './bytes'
import { decodeBase64, encodeBase64 } from './encoding'

export const dataKeyLength = 32

export function createDataKey(): Uint8Array<ArrayBuffer> {
  return randomBytes(dataKeyLength)
}

export function assertDataKey(dataKey: Uint8Array): void {
  if (dataKey instanceof Uint8Array && dataKey.length === dataKeyLength) return

  throw new TypeError(`Data key must be ${dataKeyLength} bytes`)
}

export function encodeDataKey(dataKey: Uint8Array): string {
  assertDataKey(dataKey)

  return encodeBase64(dataKey)
}

export function decodeDataKey(encoded: string): Uint8Array {
  const dataKey = decodeBase64(encoded)

  if (dataKey?.length === dataKeyLength) return dataKey

  dataKey?.fill(0)

  throw new TypeError(`Encoded data key must be ${dataKeyLength} bytes of base64`)
}
