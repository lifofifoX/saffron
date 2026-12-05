import { HDKey } from '@scure/bip32'
import type { BitcoinNetwork, ExtendedKeyVersions } from '../networks'
import { hardenedOffset } from './paths'

const digitsPattern = /^\d+$/

export function extendedPublicKeyAt(seed: Uint8Array, path: string): string {
  return extendedPublicKeysAt(seed, [path])[0] as string
}

export function extendedPublicKeysAt(seed: Uint8Array, paths: readonly string[]): string[] {
  return withDerivedNodes(seed, paths, (node) => node.publicExtendedKey)
}

// The compressed public key at each path, from one master key, reusing shared BIP32 prefixes.
export function publicKeysAt(seed: Uint8Array, paths: readonly string[]): Uint8Array[] {
  return withDerivedNodes(seed, paths, (node, path) => {
    const publicKey = node.publicKey

    if (!publicKey) throw new Error(`No public key at ${path}`)

    return publicKey
  })
}

function withDerivedNodes<Value>(
  seed: Uint8Array,
  paths: readonly string[],
  read: (node: HDKey, path: string) => Value,
): Value[] {
  const master = HDKey.fromMasterSeed(seed)
  const prefixes = new Map<string, HDKey>()

  try {
    return paths.map((path) => {
      const node = deriveNode(master, prefixes, path)

      try {
        return read(node, path)
      } finally {
        if (node !== master && !prefixes.has(path)) node.wipePrivateData()
      }
    })
  } finally {
    for (const node of prefixes.values()) node.wipePrivateData()
    master.wipePrivateData()
  }
}

function deriveNode(master: HDKey, prefixes: Map<string, HDKey>, path: string): HDKey {
  if (path === 'm') return master

  const cached = prefixes.get(path)

  if (cached) return cached
  if (!path.startsWith('m/')) return master.derive(path)

  const segments = path.slice(2).split('/')
  let current = master
  let prefix = 'm'

  for (let position = 0; position < segments.length; position += 1) {
    const segment = segments[position] as string
    const nextPrefix = `${prefix}/${segment}`
    const known = prefixes.get(nextPrefix)

    if (known) {
      current = known
      prefix = nextPrefix
      continue
    }

    const child = deriveStep(current, segment)

    if (position < segments.length - 1) prefixes.set(nextPrefix, child)

    current = child
    prefix = nextPrefix
  }

  return current
}

function deriveStep(parent: HDKey, segment: string): HDKey {
  const hardened = segment.endsWith("'")
  const digits = hardened ? segment.slice(0, -1) : segment

  if (!digitsPattern.test(digits)) return parent.derive(`m/${segment}`)

  const index = Number(digits)

  if (!Number.isSafeInteger(index) || index >= hardenedOffset) {
    return parent.derive(`m/${segment}`)
  }

  return parent.deriveChild(hardened ? index + hardenedOffset : index)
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

// One copy per path, so wiping the map wipes every key it handed out. Paths sharing prefixes, such
// as one account's chains, derive each shared prefix from the seed once.
export function privateKeysAt(seed: Uint8Array, paths: readonly string[]): Map<string, Uint8Array> {
  const uniquePaths = [...new Set(paths)]
  const privateKeys = new Map<string, Uint8Array>()

  try {
    withDerivedNodes(seed, uniquePaths, (node, path) => {
      const key = node.privateKey

      if (!key) throw new Error(`No private key at ${path}`)

      privateKeys.set(path, key)
    })
  } catch (error) {
    for (const privateKey of privateKeys.values()) privateKey.fill(0)
    throw error
  }

  return privateKeys
}
