import { chacha20, chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import {
  backupLookupTag,
  extendedKeyPublicKey,
  networks,
  publicKeysAt,
  toXOnlyPublicKey,
} from '@saffron/core'
import { HDKey } from '@scure/bip32'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  backupFile,
  backupKeyPaths,
  backupLookupTags,
  compileWallet,
  encryptBackup,
  encryptedBackupText,
  isWalletBackup,
  keptBackup,
  openBackup,
  openFoundBackup,
  openingPublicKeys,
  restoresFrom,
  shownKeyNames,
  startsAsEncryptedBackupText,
  type WalletAnalysis,
} from '../src'
import { backupSecrets, encodeSecrets } from '../src/bip138'
import { compactSize, encodeDerivationPaths, encodePayload } from '../src/bip138-encoding'
import { loadEngine, testKey } from './fixtures'

const testVersions = { private: 0x04358394, public: 0x043587cf }
const keys = [testKey(1), testKey(2), testKey(3)]

beforeAll(loadEngine)

function wallet(keyExpressions = keys.map((key) => key.expression)): WalletAnalysis {
  return compileWallet({
    text: 'thresh(2,pk(@0),pk(@1),pk(@2))',
    keys: keyExpressions,
    context: 'tr',
    network: 'regtest',
  })
}

function backupOf(analysis: WalletAnalysis): string {
  return backupFile({
    name: 'Vault',
    network: 'regtest',
    analysis,
    keyNames: shownKeyNames(analysis, []),
    createdAtHeight: 120,
  }).contents
}

function detailsOf(analysis: WalletAnalysis) {
  return {
    name: 'Vault',
    network: 'regtest',
    keyNames: shownKeyNames(analysis, []),
    createdAtHeight: 120,
  }
}

// A backup of this wallet as anyone who knows its keys can write one: for the keys they pick, with
// the paths and Saffron details they pick.
function writtenBackup(
  analysis: WalletAnalysis,
  {
    publicKeys,
    derivationPaths = [],
    details = detailsOf(analysis),
  }: { publicKeys: Uint8Array[]; derivationPaths?: string[]; details?: unknown },
): string {
  return encryptedBackupText(
    encryptBackup({
      publicKeys,
      derivationPaths,
      contents: [
        { kind: 'descriptor', text: analysis.descriptor },
        {
          kind: 'vendor',
          tag: new TextEncoder().encode('saffron'),
          data: new TextEncoder().encode(JSON.stringify(details)),
        },
      ],
    }),
  )
}

function publicKeyOf(extendedKey: string): Uint8Array {
  return extendedKeyPublicKey(extendedKey, networks.regtest)
}

function keyAt(seedByte: number, path: string): string {
  const master = HDKey.fromMasterSeed(new Uint8Array(32).fill(seedByte), testVersions)
  const fingerprint = master.fingerprint.toString(16).padStart(8, '0')

  return `[${fingerprint}${path.slice(1)}]${master.derive(path).publicExtendedKey}`
}

describe('wallet backups', () => {
  it('writes a BIP138 backup as Base64 text that each cosigner opens', () => {
    const analysis = wallet()
    const file = backupFile({
      name: 'Family vault',
      network: 'regtest',
      analysis,
      keyNames: shownKeyNames(analysis, []),
      createdAtHeight: 120,
    })

    expect(file.fileName).toBe(`saffron-family-vault-${analysis.checksum}.txt`)
    expect(startsAsEncryptedBackupText(file.contents)).toBe(true)
    expect(file.contents).not.toContain('tpub')

    for (const key of analysis.keys.filter((candidate) => !candidate.unspendable)) {
      expect(openBackup(file.contents, [publicKeyOf(key.extendedKey)])).toEqual({
        name: 'Family vault',
        network: 'regtest',
        descriptor: analysis.descriptor,
        keyNames: shownKeyNames(analysis, []),
        createdAtHeight: 120,
      })
    }
  })

  it("doesn't open with another key, or Taproot's unspendable one", () => {
    const analysis = wallet()
    const contents = backupOf(analysis)
    const unspendable = analysis.keys.find((key) => key.unspendable)

    expect(unspendable).toBeDefined()
    expect(openBackup(contents, [publicKeyOf(unspendable?.extendedKey ?? '')])).toBeNull()
    expect(openBackup(contents, [publicKeyOf(testKey(4).expression.split(']')[1] ?? '')])).toBe(
      null,
    )
  })

  it("leaves Taproot's unspendable key out of the paths, though the descriptor gives it an origin", () => {
    const analysis = wallet()
    const withOrigin = {
      ...analysis,
      keys: analysis.keys.map((key) =>
        key.unspendable ? { ...key, originPath: "87'/1'/99'" } : key,
      ),
    }

    expect(backupKeyPaths(backupOf(withOrigin), 'regtest')).not.toContain("m/87'/1'/99'")
  })

  it("opens with a seed's keys at BIP138's common paths and the paths the backup names", () => {
    const contents = backupOf(
      wallet([keys[0]?.expression ?? '', keyAt(8, "m/48'/1'/3'/2'"), keyAt(9, "m/87'/1'/12'")]),
    )
    const paths = backupKeyPaths(contents, 'regtest')

    expect(paths).toHaveLength(71)
    expect(paths.slice(0, 11)).toEqual([
      ...Array.from({ length: 10 }, (_, account) => `m/87'/1'/${account}'`),
      "m/48'/1'/0'/2'",
    ])
    expect(paths).toContain("m/44'/1'/9'")
    expect(paths.at(-1)).toBe("m/87'/1'/12'")

    for (const seedByte of [8, 9]) {
      const seed = new Uint8Array(32).fill(seedByte)

      expect(openBackup(contents, publicKeysAt(seed, paths))?.name).toBe('Vault')
      expect(openBackup(contents, publicKeysAt(seed, paths.slice(0, 10)))).toBeNull()
    }
  })

  it('refuses a backup naming more paths than a Saffron wallet has keys', () => {
    const publicKeys = [publicKeyOf(keys[0]?.expression.split(']')[1] ?? '')]
    const contents = encryptedBackupText(
      encryptBackup({
        publicKeys,
        derivationPaths: Array.from({ length: 21 }, (_, step) => `m/${step}`),
        contents: [{ kind: 'string', text: 'note' }],
      }),
    )

    expect(() => backupKeyPaths(contents, 'regtest')).toThrow('names more keys than')
  })

  it("refuses a backup holding more secrets than a Saffron wallet's keys fill", () => {
    const publicKeys = Array.from({ length: 21 }, (_, step) => {
      const key = new Uint8Array(33).fill(step + 1)

      key[0] = 2

      return key
    })
    const contents = encryptedBackupText(
      encryptBackup({ publicKeys, contents: [{ kind: 'string', text: 'note' }] }),
    )

    expect(() => backupKeyPaths(contents, 'regtest')).toThrow('more secrets than')
    expect(() => openBackup(contents, publicKeys)).toThrow('more secrets than')
  })

  it('reads a key at the master path without spoiling the next', () => {
    const seed = new Uint8Array(32).fill(7)
    const [master, account] = publicKeysAt(seed, ['m', "m/87'/1'/0'"])
    const node = HDKey.fromMasterSeed(seed, testVersions)

    expect(master).toEqual(node.publicKey)
    expect(account).toEqual(node.derive("m/87'/1'/0'").publicKey)
  })

  it("refuses a BIP138 backup without Saffron's details", () => {
    const analysis = wallet()
    const publicKeys = analysis.keys.map((key) => publicKeyOf(key.extendedKey))
    const descriptorOnly = encryptedBackupText(
      encryptBackup({ publicKeys, contents: [{ kind: 'descriptor', text: analysis.descriptor }] }),
    )

    expect(() => openBackup(descriptorOnly, publicKeys)).toThrow("wasn't made by Saffron")
  })

  it("refuses Saffron's details in another shape", () => {
    const analysis = wallet()
    const publicKeys = analysis.keys.map((key) => publicKeyOf(key.extendedKey))
    const withDetails = (details: unknown) => writtenBackup(analysis, { publicKeys, details })
    const details = detailsOf(analysis)

    expect(openBackup(withDetails(details), publicKeys)?.name).toBe('Vault')
    expect(() => openBackup(withDetails({ ...details, version: 2 }), publicKeys)).toThrow(
      'details are damaged',
    )
    expect(() => openBackup(withDetails({ ...details, network: 'testnet4' }), publicKeys)).toThrow(
      'details are damaged',
    )
    expect(() => openBackup(withDetails({ ...details, name: 'x'.repeat(65) }), publicKeys)).toThrow(
      'at most 64 characters',
    )
  })

  it('refuses text that is not a BIP138 backup', () => {
    expect(startsAsEncryptedBackupText('tr(…)')).toBe(false)
    expect(() => backupKeyPaths('not a backup', 'regtest')).toThrow('not a BIP138 backup')
    expect(() => openBackup('QUJD', [])).toThrow('not a BIP138 backup')
  })

  it('reads back an opened backup that was stored, and nothing else', () => {
    const analysis = wallet()
    const opened = openBackup(backupOf(analysis), [
      publicKeyOf(analysis.keys[1]?.extendedKey ?? ''),
    ])

    expect(isWalletBackup(opened)).toBe(true)
    expect(isWalletBackup({ ...opened, network: 'testnet' })).toBe(false)
    expect(isWalletBackup({ ...opened, name: 'x'.repeat(65) })).toBe(false)
    expect(isWalletBackup({ ...opened, extra: true })).toBe(false)
    expect(isWalletBackup({ ...opened, descriptor: undefined })).toBe(false)
  })
})

describe('backups on chain', () => {
  it("files a backup under each key that opens it, not Taproot's unspendable one", () => {
    const analysis = wallet()
    const opening = analysis.keys.filter((key) => !key.unspendable)

    expect(backupLookupTags(analysis, 'regtest')).toEqual(
      opening.map((key) => backupLookupTag(publicKeyOf(key.extendedKey))),
    )
    expect(opening).toHaveLength(3)
  })

  it("finds the wallet's own backup among others filed under its keys", () => {
    const analysis = wallet()
    const other = wallet([keys[0]?.expression ?? '', testKey(4).expression, testKey(5).expression])
    const filedUnder = backupLookupTags(analysis, 'regtest')
    const found = [
      { inscriptionId: 'junk', text: 'QklQMTM4not a backup', filedUnder },
      { inscriptionId: 'other', text: backupOf(other), filedUnder },
      { inscriptionId: 'own', text: backupOf(analysis), filedUnder },
    ]

    expect(keptBackup(found, analysis, 'regtest')).toBe('own')
    expect(keptBackup(found.slice(0, 2), analysis, 'regtest')).toBeNull()
    expect(openFoundBackup('QklQMTM4not a backup', [])).toBeNull()
  })

  // Anyone who knows the wallet's keys can write a backup and file it under their tags, so a
  // cosigner could make the wallet read as backed up with one that only their own key opens.
  it("keeps no backup that only some of the wallet's keys open", () => {
    const analysis = wallet()
    const filedUnder = backupLookupTags(analysis, 'regtest')
    const [first, second] = openingPublicKeys(analysis, 'regtest')
    const openedBy = (publicKeys: Uint8Array[]) => [
      { inscriptionId: 'written', text: writtenBackup(analysis, { publicKeys }), filedUnder },
    ]

    expect(keptBackup(openedBy([first as Uint8Array]), analysis, 'regtest')).toBeNull()
    expect(
      keptBackup(openedBy([first as Uint8Array, second as Uint8Array]), analysis, 'regtest'),
    ).toBeNull()
    expect(keptBackup(openedBy(openingPublicKeys(analysis, 'regtest')), analysis, 'regtest')).toBe(
      'written',
    )
  })

  it("keeps no backup the index files under only some of the wallet's keys' tags", () => {
    const analysis = wallet()
    const tags = backupLookupTags(analysis, 'regtest')
    const filed = (filedUnder: string[]) => [
      { inscriptionId: 'own', text: backupOf(analysis), filedUnder },
    ]

    expect(keptBackup(filed(tags.slice(1)), analysis, 'regtest')).toBeNull()
    expect(keptBackup(filed([...tags].reverse()), analysis, 'regtest')).toBe('own')
  })

  // A lookup never fails on what it found, whatever a wallet's keys are: a key no key derives from,
  // which the engine refuses in a wallet, restores nothing.
  it('takes a key nothing can derive from as restoring nothing', () => {
    // Taproot's unspendable key comes first, and opens nothing.
    const [unspendable, first, ...others] = wallet().keys
    const unreadable = {
      ...(first as WalletAnalysis['keys'][number]),
      extendedKey:
        'tpubD81vT1ujGokaqMjvNWMcdd4b37AJHHA7empkfA4bTZw6JBXRTm3JV1yxW64Y1VNg24ZJYcKpV5EZqHaLsHXQfyxuJhPQh1y9quP1PA67i6T',
    }
    const analysis = {
      ...wallet(),
      keys: [unspendable as WalletAnalysis['keys'][number], unreadable, ...others],
    }
    const filedUnder = backupLookupTags(wallet(), 'regtest')
    const found = [{ inscriptionId: 'filed', text: backupOf(wallet()), filedUnder }]

    expect(keptBackup(found, analysis, 'regtest')).toBeNull()
  })

  // Saffron's Restore refuses each of these, so the member whose phrase finds one is stuck.
  it('keeps no backup Restore would refuse: another network, the wrong key names, or a path left out', () => {
    const analysis = wallet([
      keys[0]?.expression ?? '',
      keyAt(9, "m/87'/1'/12'").replaceAll("'", 'h'),
      keys[2]?.expression ?? '',
    ])
    const publicKeys = openingPublicKeys(analysis, 'regtest')
    const filedUnder = backupLookupTags(analysis, 'regtest')
    const kept = (text: string) =>
      keptBackup([{ inscriptionId: 'written', text, filedUnder }], analysis, 'regtest')
    const details = detailsOf(analysis)
    const derivationPaths = ["m/87'/1'/12'"]

    expect(kept(backupOf(analysis))).toBe('written')
    expect(kept(writtenBackup(analysis, { publicKeys, derivationPaths }))).toBe('written')
    expect(
      kept(
        writtenBackup(analysis, {
          publicKeys,
          derivationPaths,
          details: { ...details, network: 'mainnet' },
        }),
      ),
    ).toBeNull()
    expect(
      kept(
        writtenBackup(analysis, {
          publicKeys,
          derivationPaths,
          details: { ...details, keyNames: [] },
        }),
      ),
    ).toBeNull()
    expect(kept(writtenBackup(analysis, { publicKeys }))).toBeNull()
  })

  it('rejects a backup with an earlier Poly1305-colliding secret slot for another cosigner', () => {
    const analysis = wallet()
    const publicKeys = openingPublicKeys(analysis, 'regtest')
    const filedUnder = backupLookupTags(analysis, 'regtest')
    const { decryptionSecret: k1, individualSecrets } = backupSecrets(publicKeys)
    const targetKey = publicKeys[1] as Uint8Array
    const tagHash = sha256(utf8ToBytes('BIP138_INDIVIDUAL_SECRET'))
    const k2 = sha256(concatBytes(tagHash, tagHash, toXOnlyPublicKey(targetKey))) // slot = 00..00, sorts first
    const baseContents = [
      { kind: 'descriptor' as const, text: analysis.descriptor },
      {
        kind: 'vendor' as const,
        tag: utf8ToBytes('saffron'),
        data: utf8ToBytes(JSON.stringify(detailsOf(analysis))),
      },
    ]
    const probe = encodePayload([
      ...baseContents,
      { kind: 'vendor', tag: utf8ToBytes('pad'), data: new Uint8Array(16) },
    ])
    const payload = encodePayload([
      ...baseContents,
      {
        kind: 'vendor',
        tag: utf8ToBytes('pad'),
        data: new Uint8Array(16 + ((16 - (probe.length % 16)) % 16)),
      },
    ])
    const { nonce, ciphertext } = collidingCiphertext(payload, k1, k2)
    const text = encryptedBackupText(
      concatBytes(
        utf8ToBytes('BIP138'),
        Uint8Array.of(0x01),
        encodeDerivationPaths([]),
        encodeSecrets([new Uint8Array(32), ...individualSecrets]),
        Uint8Array.of(0x01),
        nonce,
        compactSize(ciphertext.length),
        ciphertext,
      ),
    )
    const found = { inscriptionId: 'salamander', text, filedUnder }
    const spendable = analysis.keys.filter((key) => !key.unspendable)

    expect(
      restoresFrom(found, spendable[0] as WalletAnalysis['keys'][number], analysis, 'regtest'),
    ).toBe(true)
    expect(
      restoresFrom(found, spendable[1] as WalletAnalysis['keys'][number], analysis, 'regtest'),
    ).toBe(false)
    expect(keptBackup([found], analysis, 'regtest')).toBeNull()
  })
})

function collidingCiphertext(
  payload: Uint8Array,
  k1: Uint8Array,
  k2: Uint8Array,
): { nonce: Uint8Array; ciphertext: Uint8Array } {
  const p = (1n << 130n) - 5n
  const mask128 = (1n << 128n) - 1n
  const clampMask = 0x0ffffffc0ffffffc0ffffffc0fffffffn
  const mod = (value: bigint) => ((value % p) + p) % p
  const modPow = (base: bigint, exp: bigint) => {
    let result = 1n
    let factor = mod(base)
    for (let bits = exp; bits > 0n; bits >>= 1n) {
      if (bits & 1n) result = (result * factor) % p
      factor = (factor * factor) % p
    }
    return result
  }
  const readLe = (bytes: Uint8Array) => {
    let value = 0n
    for (let i = bytes.length - 1; i >= 0; i--) value = (value << 8n) | BigInt(bytes[i] as number)
    return value
  }
  const writeLe16 = (value: bigint) =>
    Uint8Array.from({ length: 16 }, (_, i) => Number((value >> BigInt(i * 8)) & 0xffn))
  const polyAcc = (ct: Uint8Array, r: bigint) => {
    let acc = 0n
    for (let offset = 0; offset < ct.length; offset += 16) {
      const block = new Uint8Array(16)
      block.set(ct.subarray(offset, Math.min(offset + 16, ct.length)))
      acc = ((acc + readLe(block) + (1n << 128n)) * r) % p
    }
    const lengths = new Uint8Array(16)
    new DataView(lengths.buffer).setBigUint64(8, BigInt(ct.length), true)
    return ((acc + readLe(lengths) + (1n << 128n)) * r) % p
  }
  const blockOffset = payload.length - 16

  for (let attempt = 1; attempt < 256; attempt++) {
    const nonce = Uint8Array.of(attempt, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1)
    const otk1 = chacha20(k1, nonce, new Uint8Array(32))
    const otk2 = chacha20(k2, nonce, new Uint8Array(32))
    const r1 = readLe(otk1.subarray(0, 16)) & clampMask
    const s1 = readLe(otk1.subarray(16, 32))
    const r2 = readLe(otk2.subarray(0, 16)) & clampMask
    const s2 = readLe(otk2.subarray(16, 32))
    const ct = chacha20poly1305(k1, nonce).encrypt(payload).slice(0, payload.length)
    ct.fill(0, blockOffset, blockOffset + 16)
    const h1 = polyAcc(ct, r1)
    const h2 = polyAcc(ct, r2)
    const diff = mod(modPow(r1, 2n) - modPow(r2, 2n))
    if (diff === 0n) continue
    const x = mod(mod(s2 - s1 + h2 - h1) * modPow(diff, p - 2n))
    if (x >= 1n << 128n) continue
    ct.set(writeLe16(x), blockOffset)
    const tag1 = (polyAcc(ct, r1) + s1) & mask128
    const tag2 = (polyAcc(ct, r2) + s2) & mask128
    if (tag1 !== tag2) continue
    const ciphertext = concatBytes(ct, writeLe16(tag1))
    chacha20poly1305(k1, nonce).decrypt(ciphertext)
    chacha20poly1305(k2, nonce).decrypt(ciphertext)
    return { nonce, ciphertext }
  }
  throw new Error('Could not find a Poly1305 collision')
}
