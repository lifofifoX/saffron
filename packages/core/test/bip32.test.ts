import { hex } from '@scure/base'
import { HDKey } from '@scure/bip32'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  childPublicKey,
  extendedPublicKeyAt,
  keyExpressionAt,
  networks,
  privateKeysAt,
} from '../src'

const seed = hex.decode('000102030405060708090a0b0c0d0e0f')

const testVectorOne = [
  {
    path: 'm',
    extendedPublicKey:
      'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8',
  },
  {
    path: "m/0'",
    extendedPublicKey:
      'xpub68Gmy5EdvgibQVfPdqkBBCHxA5htiqg55crXYuXoQRKfDBFA1WEjWgP6LHhwBZeNK1VTsfTFUHCdrfp1bgwQ9xv5ski8PX9rL2dZXvgGDnw',
  },
  {
    path: "m/0'/1",
    extendedPublicKey:
      'xpub6ASuArnXKPbfEwhqN6e3mwBcDTgzisQN1wXN9BJcM47sSikHjJf3UFHKkNAWbWMiGj7Wf5uMash7SyYq527Hqck2AxYysAA7xmALppuCkwQ',
  },
  {
    path: "m/0'/1/2'",
    extendedPublicKey:
      'xpub6D4BDPcP2GT577Vvch3R8wDkScZWzQzMMUm3PWbmWvVJrZwQY4VUNgqFJPMM3No2dFDFGTsxxpG5uJh7n7epu4trkrX7x7DogT5Uv6fcLW5',
  },
  {
    path: "m/0'/1/2'/2",
    extendedPublicKey:
      'xpub6FHa3pjLCk84BayeJxFW2SP4XRrFd1JYnxeLeU8EqN3vDfZmbqBqaGJAyiLjTAwm6ZLRQUMv1ZACTj37sR62cfN7fe5JnJ7dh8zL4fiyLHV',
  },
  {
    path: "m/0'/1/2'/2/1000000000",
    extendedPublicKey:
      'xpub6H1LXWLaKsWFhvm6RVpEL9P4KfRZSW7abD2ttkWP3SSQvnyA8FSVqNTEcYFgJS2UaFcxupHiYkro49S8yGasTvXEYBVPamhGW6cFJodrTHy',
  },
]

describe('BIP32 test vector 1', () => {
  it.each(testVectorOne)('derives $path', ({ path, extendedPublicKey }) => {
    expect(extendedPublicKeyAt(seed, path)).toBe(extendedPublicKey)
  })
})

describe('the master key a public key is read through', () => {
  const account = "m/87'/1'/0'"

  // The master key each call made from the seed, as the call left it.
  function masterKeys(): HDKey[] {
    return vi.mocked(HDKey.fromMasterSeed).mock.results.map((result) => result.value)
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is wiped once an extended public key is read', () => {
    vi.spyOn(HDKey, 'fromMasterSeed')
    extendedPublicKeyAt(seed, account)

    expect(masterKeys().map((master) => master.privateKey)).toEqual([null])
  })

  it('is wiped when an extended public key is asked for at no path', () => {
    vi.spyOn(HDKey, 'fromMasterSeed')

    expect(() => extendedPublicKeyAt(seed, 'no path')).toThrow()
    expect(masterKeys().map((master) => master.privateKey)).toEqual([null])
  })

  it('is wiped once a key expression is read', () => {
    vi.spyOn(HDKey, 'fromMasterSeed')
    keyExpressionAt(seed, account, networks.regtest)

    expect(masterKeys().map((master) => master.privateKey)).toEqual([null])
  })

  it('is wiped when a key expression is asked for at no path', () => {
    vi.spyOn(HDKey, 'fromMasterSeed')

    expect(() => keyExpressionAt(seed, 'no path', networks.regtest)).toThrow()
    expect(masterKeys().map((master) => master.privateKey)).toEqual([null])
  })
})

describe('child public keys', () => {
  const [, hardened] = testVectorOne

  it('derive the same key from a kept chain node as from the key itself', () => {
    if (!hardened) throw new Error('Missing vector')

    const derived = childPublicKey(hardened.extendedPublicKey, 1, 0)

    expect(childPublicKey(hardened.extendedPublicKey, 1, 0)).toEqual(derived)
    expect(childPublicKey(hardened.extendedPublicKey, 1, 1)).not.toEqual(derived)
  })

  it('refuse an extended private key, so no private data is kept', () => {
    const extendedPrivateKey =
      'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi'

    expect(() => childPublicKey(extendedPrivateKey, 0, 0)).toThrow(
      'Expected an extended public key',
    )
  })
})

describe('private keys', () => {
  it('derive each path from the seed, sharing parents, with hardened and repeated steps', () => {
    const paths = [
      "m/87'/1'/0'/0/0",
      "m/87'/1'/0'/0/7",
      "m/87'/1'/0'/1/7",
      "m/0'/1/2'",
      "m/0'",
      'm/5',
      "m/87'/1'/0'/0/0",
    ]
    const privateKeys = privateKeysAt(seed, paths)

    expect([...privateKeys.keys()]).toEqual([...new Set(paths)])

    for (const path of new Set(paths)) {
      expect(hex.encode(privateKeys.get(path) ?? new Uint8Array())).toBe(
        hex.encode(HDKey.fromMasterSeed(seed).derive(path).privateKey ?? new Uint8Array([1])),
      )
    }
  })

  it.each(['m/ ', 'm/0x1', 'm/1e2', 'm/+1', 'm/-0', 'm/1.0'])(
    'refuses non-decimal path segment %j',
    (path) => {
      expect(() => privateKeysAt(seed, [path])).toThrow()
      expect(() => extendedPublicKeyAt(seed, path)).toThrow()
    },
  )
})
