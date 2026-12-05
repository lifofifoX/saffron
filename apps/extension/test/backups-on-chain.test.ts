import { readFileSync } from 'node:fs'
import type { BackupLookup } from '@saffron/chain'
import {
  backupCommit,
  backupInscriptionTxid,
  backupReveal,
  keyExpressionAt,
  mnemonicToSeed,
  networks,
  newRevealKey,
} from '@saffron/core'
import {
  analyzeWallet,
  backupFile,
  backupLookupTags,
  encryptBackup,
  encryptedBackupText,
  loadMiniscript,
  openingPublicKeys,
  shownKeyNames,
  type WalletAnalysis,
} from '@saffron/miniscript'
import { hex } from '@scure/base'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  seedBackupsOnChain,
  walletBackupOnChain,
} from '../src/background/services/backups-on-chain'
import { addMiniscriptWallet, miniscriptKey } from '../src/background/services/miniscript-wallets'
import { setDefaultPortal, trustPortal } from '../src/background/services/trusted-portals'
import { requireActiveWallet } from '../src/background/services/wallets'
import { loadWalletState } from '../src/background/state/state-store'
import { localPortalUrl as portalUrl } from '../src/config/portal'
import { startWallet } from './service-setup'

// The engine as it is, so a test can make one analysis fail another way.
vi.mock('@saffron/miniscript', async (importOriginal) => {
  const engine = await importOriginal<typeof import('@saffron/miniscript')>()

  return { ...engine, analyzeWallet: vi.fn(engine.analyzeWallet) }
})

const portal = 'https://portal.example'

let parentWalletId: string
let askedIndexes: string[]
let filed: Map<string, string[]>
let reveals: Map<string, string>
let inBlocks: Set<string>

beforeAll(() => {
  loadMiniscript(
    readFileSync(
      new URL('../../../packages/miniscript/wasm/saffron_miniscript_bg.wasm', import.meta.url),
    ),
  )
})

// The chain answers as usual, and Esplora has the reveals inscribed here too, each in a block
// unless it still waits in the mempool; each backup index answers with what it files under each tag
// asked.
beforeEach(async () => {
  const chain = await startWallet()

  parentWalletId = (await requireActiveWallet()).id
  askedIndexes = []
  filed = new Map()
  reveals = new Map()
  inBlocks = new Set()
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    const [, txid = '', suffix] = /\/tx\/([0-9a-f]{64})(\/hex|\/status)?$/.exec(url.pathname) ?? []
    const reveal = reveals.get(txid)

    if (reveal && suffix === '/hex') return new Response(reveal)
    if (reveal && suffix === '/status') return Response.json(revealTransaction(txid).status)
    if (reveal) return Response.json(revealTransaction(txid))
    if (!url.pathname.startsWith('/backups/')) return chain.fetch(input, init)

    const tags = url.searchParams.get('tags')?.split(',') ?? []
    const lookup: BackupLookup = {
      filed: Object.fromEntries(tags.map((tag) => [tag, filed.get(tag) ?? []])),
    }

    askedIndexes.push(url.origin)

    return Response.json(lookup)
  })
})

async function walletText(blocks: number): Promise<string> {
  const { key } = await miniscriptKey(parentWalletId)
  const cosigner = keyExpressionAt(
    await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, ''),
    "m/87'/1'/0'",
    networks.regtest,
  )

  return `tr(${key}/<0;1>/*,and_v(v:pk(${cosigner}/<0;1>/*),older(${blocks})))`
}

async function miniscriptWallet(blocks: number, inviteLink: string | null = null): Promise<string> {
  const text = await walletText(blocks)

  return (await addMiniscriptWallet({ name: '', parentWalletId, text, inviteLink })).id
}

async function analysisOf(walletId: string): Promise<WalletAnalysis> {
  const record = (await loadWalletState()).wallets.find((wallet) => wallet.id === walletId)

  if (record?.kind !== 'miniscript') throw new Error('Not a miniscript wallet')

  return analyzeWallet(record.descriptor, 'regtest')
}

function backupOf(analysis: WalletAnalysis): string {
  return backupFile({
    name: 'Vault',
    network: 'regtest',
    analysis,
    keyNames: shownKeyNames(analysis, []),
    createdAtHeight: 0,
  }).contents
}

// A backup of the wallet as anyone who knows its keys can write one, for the keys they pick, with
// the names and descriptor they pick.
function writtenBackup(
  analysis: WalletAnalysis,
  publicKeys: Uint8Array[],
  {
    keyNames = shownKeyNames(analysis, []),
    descriptor = analysis.descriptor,
  }: { keyNames?: string[]; descriptor?: string } = {},
): string {
  const details = { name: 'Vault', network: 'regtest', keyNames, createdAtHeight: 0 }

  return encryptedBackupText(
    encryptBackup({
      publicKeys,
      contents: [
        { kind: 'descriptor', text: descriptor },
        {
          kind: 'vendor',
          tag: new TextEncoder().encode('saffron'),
          data: new TextEncoder().encode(JSON.stringify(details)),
        },
      ],
    }),
  )
}

// Inscribed and burned, in a block unless its reveal still waits in the mempool, and filed under
// these tags.
function inscribed(text: string, tags: string[], inBlock = true): string {
  const source = { revealKey: newRevealKey(), text, tags, network: networks.regtest }
  const { amount } = backupCommit(source, 1)
  const reveal = backupReveal(source, { txid: hex.encode(newRevealKey()), vout: 0, amount })
  const txid = backupInscriptionTxid(reveal.inscriptionId) ?? ''

  reveals.set(txid, reveal.hex)
  if (inBlock) inBlocks.add(txid)

  for (const tag of tags) filed.set(tag, [...(filed.get(tag) ?? []), reveal.inscriptionId])

  return reveal.inscriptionId
}

// Esplora's answer for a reveal, as far as a finder reads it.
function revealTransaction(txid: string) {
  const status = inBlocks.has(txid)
    ? { confirmed: true, block_height: 100, block_hash: '00'.repeat(32), block_time: 1_700_000_000 }
    : { confirmed: false }

  return {
    txid,
    status,
    weight: 600,
    vin: [{ txid: 'ee'.repeat(32), vout: 0, prevout: { value: 1_000 } }],
    vout: [{ value: 330 }],
  }
}

describe('backups on chain', () => {
  it("looks a wallet's backup up at its own portal, and one at no portal at the default", async () => {
    await trustPortal(portal)

    const linked = await miniscriptWallet(10, `${portal}/#secret`)
    const unlinked = await miniscriptWallet(20)

    await walletBackupOnChain(linked)
    await walletBackupOnChain(unlinked)

    expect(askedIndexes).toEqual([portal, portalUrl])
  })

  // A cosigner can file a backup that only their own key opens, under every key's tag; it must
  // not stop the others backing the wallet up.
  it('reads a wallet as backed up only from a backup each of its keys opens', async () => {
    const walletId = await miniscriptWallet(10)
    const analysis = await analysisOf(walletId)
    const [, cosignerKey] = openingPublicKeys(analysis, 'regtest')
    const tags = backupLookupTags(analysis, 'regtest')

    inscribed(writtenBackup(analysis, [cosignerKey as Uint8Array]), tags)

    expect(await walletBackupOnChain(walletId)).toEqual({ inscriptionId: null })

    const kept = inscribed(backupOf(analysis), tags)

    expect(await walletBackupOnChain(walletId)).toEqual({ inscriptionId: kept })
  })

  // A portal files a reveal as soon as it broadcasts it, and one in the mempool can still be
  // dropped, or the payment it spends replaced.
  it('reads a wallet as backed up only once a block holds the reveal', async () => {
    const walletId = await miniscriptWallet(10)
    const analysis = await analysisOf(walletId)
    const waiting = inscribed(backupOf(analysis), backupLookupTags(analysis, 'regtest'), false)

    expect(await walletBackupOnChain(walletId)).toEqual({ inscriptionId: null })

    inBlocks.add(backupInscriptionTxid(waiting) ?? '')

    expect(await walletBackupOnChain(walletId)).toEqual({ inscriptionId: waiting })
  })

  it('offers a seed a backup only once a block holds the reveal', async () => {
    const analysis = analyzeWallet(await walletText(10), 'regtest')
    const waiting = inscribed(backupOf(analysis), backupLookupTags(analysis, 'regtest'), false)

    expect((await seedBackupsOnChain(parentWalletId)).backups).toEqual([])

    inBlocks.add(backupInscriptionTxid(waiting) ?? '')

    const { backups } = await seedBackupsOnChain(parentWalletId)

    expect(backups.map(({ inscriptionId }) => inscriptionId)).toEqual([waiting])
  })

  it("finds a seed's backups at the default portal alone", async () => {
    await trustPortal(portal)
    await setDefaultPortal(portal)

    expect(await seedBackupsOnChain(parentWalletId)).toEqual({ backups: [], portal })
    expect(askedIndexes).toEqual([portal])
  })

  // Nothing derives a key from a master key that names a parent, and the engine refuses one, so a
  // backup naming one, filed under the seed's tag, is passed over without failing the seed's search.
  it('passes over a backup whose descriptor names a key nothing can derive from', async () => {
    const analysis = analyzeWallet(await walletText(10), 'regtest')
    const tags = backupLookupTags(analysis, 'regtest')
    const [seedKey] = openingPublicKeys(analysis, 'regtest')
    const descriptor =
      "wsh(pk([deadbeef/87'/1'/0']tpubD81vT1ujGokaqMjvNWMcdd4b37AJHHA7empkfA4bTZw6JBXRTm3JV1yxW64Y1VNg24ZJYcKpV5EZqHaLsHXQfyxuJhPQh1y9quP1PA67i6T/<0;1>/*))"

    inscribed(writtenBackup(analysis, [seedKey as Uint8Array], { descriptor }), tags.slice(0, 1))

    const kept = inscribed(backupOf(analysis), tags)
    const { backups } = await seedBackupsOnChain(parentWalletId)

    expect(backups.map(({ inscriptionId }) => inscriptionId)).toEqual([kept])
  })

  // Saffron offers one backup for each wallet, so a copy filed first that Restore refuses would
  // hide the wallet's real one from the seed.
  it("offers a seed the wallet's real backup over a copy Restore would refuse", async () => {
    const analysis = analyzeWallet(await walletText(10), 'regtest')
    const tags = backupLookupTags(analysis, 'regtest')

    inscribed(
      writtenBackup(analysis, openingPublicKeys(analysis, 'regtest'), { keyNames: [] }),
      tags,
    )

    const kept = inscribed(backupOf(analysis), tags)
    const { backups } = await seedBackupsOnChain(parentWalletId)

    expect(backups.map(({ inscriptionId, name }) => ({ inscriptionId, name }))).toEqual([
      { inscriptionId: kept, name: 'Vault' },
    ])
  })

  it('passes over a backup whose descriptor the engine refuses', async () => {
    const analysis = analyzeWallet(await walletText(10), 'regtest')
    const tags = backupLookupTags(analysis, 'regtest')
    const publicKeys = openingPublicKeys(analysis, 'regtest')

    inscribed(writtenBackup(analysis, publicKeys, { descriptor: 'tr(refused)' }), tags)

    const kept = inscribed(backupOf(analysis), tags)
    const { backups } = await seedBackupsOnChain(parentWalletId)

    expect(backups.map(({ inscriptionId }) => inscriptionId)).toEqual([kept])
  })

  it('fails the search when the engine fails other than by refusing a descriptor', async () => {
    const analysis = analyzeWallet(await walletText(10), 'regtest')
    const trap = new WebAssembly.RuntimeError('unreachable')

    inscribed(backupOf(analysis), backupLookupTags(analysis, 'regtest'))
    vi.mocked(analyzeWallet).mockImplementationOnce(() => {
      throw trap
    })

    await expect(seedBackupsOnChain(parentWalletId)).rejects.toBe(trap)
  })
})
