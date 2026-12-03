import { HDKey } from '@scure/bip32'
import type { BitcoinNetwork } from '../networks'
import { hardenedOffset } from './paths'

const accountPattern = /^m\/87'\/([01])'\/(\d+)'$/

// Miniscript keys come from BIP87 accounts, which don't tie a key to one script type.
export function miniscriptAccountPath(network: BitcoinNetwork, account: number): string {
  if (!Number.isInteger(account) || account < 0 || account >= hardenedOffset) {
    throw new Error(`Invalid miniscript account: ${account}`)
  }

  return `m/87'/${network.coinType}'/${account}'`
}

// The account an origin path names, when it is a BIP87 path on this network.
export function miniscriptAccountOf(originPath: string, network: BitcoinNetwork): number | null {
  const match = accountPattern.exec(originPath)

  if (!match || Number(match[1]) !== network.coinType) return null

  return Number(match[2])
}

export const fingerprintPattern = /^[0-9a-f]{8}$/

export function masterFingerprint(seed: Uint8Array): string {
  const master = HDKey.fromMasterSeed(seed)
  const fingerprint = fingerprintOf(master)

  master.wipePrivateData()

  return fingerprint
}

// BIP388 key information, [fingerprint/origin]extended public key, in the network's versions.
export function keyExpressionAt(
  seed: Uint8Array,
  originPath: string,
  network: BitcoinNetwork,
): string {
  const master = HDKey.fromMasterSeed(seed, network.extendedKeyVersions)

  try {
    const node = master.derive(originPath)
    const expression = `[${fingerprintOf(master)}/${originPath.slice(2)}]${node.publicExtendedKey}`

    node.wipePrivateData()

    return expression
  } finally {
    master.wipePrivateData()
  }
}

function fingerprintOf(node: HDKey): string {
  return node.fingerprint.toString(16).padStart(8, '0')
}
