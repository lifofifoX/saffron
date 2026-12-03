import { HDKey } from '@scure/bip32'
import type { BitcoinNetwork, ExtendedKeyVersions } from '../networks'

export function extendedPublicKeyAt(seed: Uint8Array, path: string): string {
  const master = HDKey.fromMasterSeed(seed)

  try {
    const node = master.derive(path)
    const extendedPublicKey = node.publicExtendedKey

    node.wipePrivateData()

    return extendedPublicKey
  } finally {
    master.wipePrivateData()
  }
}

// The compressed public key at each path, from one master key.
export function publicKeysAt(seed: Uint8Array, paths: readonly string[]): Uint8Array[] {
  const master = HDKey.fromMasterSeed(seed)

  try {
    return paths.map((path) => {
      const node = master.derive(path)
      const publicKey = node.publicKey

      if (node !== master) node.wipePrivateData()

      if (!publicKey) throw new Error(`No public key at ${path}`)

      return publicKey
    })
  } finally {
    master.wipePrivateData()
  }
}

// Standard accounts keep their keys as xpub on every network, while a Ledger's test app reads and
// writes tpub, so a key crosses between the two forms with the same key and chain code.
export function withKeyVersions(
  extendedPublicKey: string,
  from: ExtendedKeyVersions,
  to: ExtendedKeyVersions,
): string {
  const key = HDKey.fromExtendedKey(extendedPublicKey, from)

  if (key.privateKey || !key.publicKey || !key.chainCode) {
    throw new Error('Expected an extended public key')
  }

  return new HDKey({
    versions: to,
    depth: key.depth,
    index: key.index,
    parentFingerprint: key.parentFingerprint,
    chainCode: key.chainCode,
    publicKey: key.publicKey,
  }).publicExtendedKey
}

// The compressed public key at the top of an extended public key in the network's versions.
export function extendedKeyPublicKey(
  extendedPublicKey: string,
  network: BitcoinNetwork,
): Uint8Array {
  const { publicKey } = HDKey.fromExtendedKey(extendedPublicKey, network.extendedKeyVersions)

  if (!publicKey) throw new Error('This extended key has no public key')

  return publicKey
}

// Reading the key and stepping to its chain cost as much as the address itself, and a scan asks
// for thousands on each chain, so the chain's node is kept. It holds public data only.
const chainNodes = new Map<string, HDKey>()

export function childPublicKey(
  extendedPublicKey: string,
  chain: number,
  index: number,
): Uint8Array {
  const publicKey = chainNode(extendedPublicKey, chain).deriveChild(index).publicKey

  if (!publicKey) throw new Error('Derived key has no public key')

  return publicKey
}

function chainNode(extendedPublicKey: string, chain: number): HDKey {
  const key = `${extendedPublicKey}/${chain}`
  const known = chainNodes.get(key)

  if (known) return known

  const account = HDKey.fromExtendedKey(extendedPublicKey)

  if (account.privateKey) throw new Error('Expected an extended public key')

  const node = account.deriveChild(chain)

  chainNodes.set(key, node)

  return node
}

// One copy per path, so wiping the map wipes every key it handed out. Paths sharing a parent, such
// as one chain's addresses, derive that parent from the seed once.
export function privateKeysAt(seed: Uint8Array, paths: readonly string[]): Map<string, Uint8Array> {
  const master = HDKey.fromMasterSeed(seed)
  const parents = new Map<string, HDKey>()
  const privateKeys = new Map<string, Uint8Array>()

  try {
    for (const path of new Set(paths)) {
      const step = path.lastIndexOf('/')
      const parentPath = path.slice(0, step)
      const parent = parents.get(parentPath) ?? master.derive(parentPath)

      parents.set(parentPath, parent)

      const node = parent.derive(`m${path.slice(step)}`)

      if (!node.privateKey) throw new Error(`No private key at ${path}`)

      privateKeys.set(path, node.privateKey.slice())
      node.wipePrivateData()
    }
  } catch (error) {
    for (const privateKey of privateKeys.values()) privateKey.fill(0)
    throw error
  } finally {
    for (const parent of parents.values()) parent.wipePrivateData()
    master.wipePrivateData()
  }

  return privateKeys
}
