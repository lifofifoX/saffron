import { backupLookupTag, extendedKeyPublicKey, networks, publicKeysAt } from '@saffron/core'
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
  shownKeyNames,
  startsAsEncryptedBackupText,
  type WalletAnalysis,
} from '../src'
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

    expect(keptBackup(found, analysis, 'regtest', 120)).toBe('own')
    expect(keptBackup(found.slice(0, 2), analysis, 'regtest', 120)).toBeNull()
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

    expect(keptBackup(openedBy([first as Uint8Array]), analysis, 'regtest', 120)).toBeNull()
    expect(
      keptBackup(openedBy([first as Uint8Array, second as Uint8Array]), analysis, 'regtest', 120),
    ).toBeNull()
    expect(
      keptBackup(openedBy(openingPublicKeys(analysis, 'regtest')), analysis, 'regtest', 120),
    ).toBe('written')
  })

  // A rescan from a later block than the wallet was made at misses the coins before it. An earlier
  // one finds them all, and a copy of the wallet added from its descriptor says 0.
  it('keeps no backup naming a later block than the wallet was made at', () => {
    const analysis = wallet()
    const publicKeys = openingPublicKeys(analysis, 'regtest')
    const filedUnder = backupLookupTags(analysis, 'regtest')
    const naming = (createdAtHeight: number) => {
      const details = { ...detailsOf(analysis), createdAtHeight }

      return [
        {
          inscriptionId: 'written',
          text: writtenBackup(analysis, { publicKeys, details }),
          filedUnder,
        },
      ]
    }

    expect(keptBackup(naming(121), analysis, 'regtest', 120)).toBeNull()
    expect(keptBackup(naming(120), analysis, 'regtest', 120)).toBe('written')
    expect(keptBackup(naming(0), analysis, 'regtest', 120)).toBe('written')
  })

  it("keeps no backup the index files under only some of the wallet's keys' tags", () => {
    const analysis = wallet()
    const tags = backupLookupTags(analysis, 'regtest')
    const filed = (filedUnder: string[]) => [
      { inscriptionId: 'own', text: backupOf(analysis), filedUnder },
    ]

    expect(keptBackup(filed(tags.slice(1)), analysis, 'regtest', 120)).toBeNull()
    expect(keptBackup(filed([...tags].reverse()), analysis, 'regtest', 120)).toBe('own')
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

    expect(keptBackup(found, analysis, 'regtest', 120)).toBeNull()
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
      keptBackup([{ inscriptionId: 'written', text, filedUnder }], analysis, 'regtest', 120)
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
})
