import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { type BitcoinNetwork, keyExpressionAt } from '@saffron/core'
import { base64 } from '@scure/base'
import { HDKey } from '@scure/bip32'

// A key record as a signer writes one: a legacy signature over the first four lines.
export function signedKeyRecord(lines: string[], privateKey: Uint8Array): string {
  const message = new TextEncoder().encode(lines.join('\n'))
  const prefix = new TextEncoder().encode('\x18Bitcoin Signed Message:\n')
  const hash = sha256(sha256(new Uint8Array([...prefix, message.length, ...message])))
  const signature = secp256k1.sign(hash, privateKey, { prehash: false, format: 'recovered' })
  const header = 31 + (signature[0] ?? 0)

  return [...lines, base64.encode(new Uint8Array([header, ...signature.slice(1)]))].join('\n')
}

// The record a signer holding this seed writes for its key at the origin path, the key spelled as
// the signer spells it.
export function keyRecordAt(
  seed: Uint8Array,
  originPath: string,
  network: BitcoinNetwork,
  spelling = (key: string) => key,
): string {
  const privateKey = HDKey.fromMasterSeed(seed, network.extendedKeyVersions).derive(
    originPath,
  ).privateKey

  if (!privateKey) throw new Error('No private key at that path')

  return signedKeyRecord(
    ['BSMS 1.0', '00', spelling(keyExpressionAt(seed, originPath, network)), 'Signer key'],
    privateKey,
  )
}
