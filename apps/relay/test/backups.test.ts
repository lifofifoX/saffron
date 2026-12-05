import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { schnorr } from '@noble/curves/secp256k1.js'
import {
  backupIndexPath,
  createEsploraClient,
  findBackups,
  fullTagMessage,
  maximumBackupRegistrationBytes,
  maximumBackupsPerTag,
  notBackupMessage,
  parseBackupLookup,
  registerBackup,
} from '@saffron/chain'
import {
  backupCommit,
  backupInscriptionTxid,
  backupLookupTag,
  backupReveal,
  networks,
  newRevealKey,
  transactionIdOf,
} from '@saffron/core'
import { hex } from '@scure/base'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestHarness } from 'wrangler'

const root = resolve(import.meta.dirname, '..')
const text = `QklQMTM4${'A'.repeat(800)}`

// Esplora as far as the relay and a finder read it: transactions by txid, and whether each is in
// a block.
const transactions = new Map<string, string>()
const confirmed = new Set<string>()
// Transactions it answers nothing about until it has been asked for both the hex and the block.
const answeredTogether = new Map<string, (() => void)[]>()
const esplora: Server = createServer((request, response) => {
  const [, txid = '', form] =
    /^\/tx\/([0-9a-f]{64})(\/hex|\/status)?$/.exec(request.url ?? '') ?? []
  const transactionHex = transactions.get(txid)
  const held = answeredTogether.get(txid)

  if (!transactionHex) {
    response.writeHead(404).end('Transaction not found')
    return
  }

  if (!held) return answer()

  held.push(answer)

  if (held.length < 2) return

  answeredTogether.delete(txid)
  for (const answerHeld of held) answerHeld()

  function answer(): void {
    if (form === '/hex') {
      response.writeHead(200).end(transactionHex)
      return
    }

    const status = confirmed.has(txid)
      ? {
          confirmed: true,
          block_height: 100,
          block_hash: '00'.repeat(32),
          block_time: 1_700_000_000,
        }
      : { confirmed: false }

    if (form === '/status') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(status))
      return
    }

    response.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({
        txid,
        status,
        weight: 600,
        vin: [{ txid: 'ee'.repeat(32), vout: 0, prevout: { value: 1_000 } }],
        vout: [{ value: 330 }],
      }),
    )
  }
})

// A reveal Esplora has, in a block unless it still waits in the mempool.
function inscribed(tags: string[], inBlock = true): string {
  const source = { revealKey: newRevealKey(), text, tags, network: networks.regtest }
  const { amount } = backupCommit(source, 1)
  const reveal = backupReveal(source, { txid: hex.encode(newRevealKey()), vout: 0, amount })
  const txid = backupInscriptionTxid(reveal.inscriptionId) ?? ''

  transactions.set(txid, reveal.hex)
  if (inBlock) confirmed.add(txid)

  return reveal.inscriptionId
}

function confirm(inscriptionId: string): void {
  confirmed.add(backupInscriptionTxid(inscriptionId) ?? '')
}

function newTag(): string {
  return backupLookupTag(schnorr.getPublicKey(newRevealKey()))
}

describe('backup index', () => {
  let server: ReturnType<typeof createTestHarness>
  let indexUrl: string
  let esploraUrl: string

  beforeAll(async () => {
    await new Promise<void>((listening) => esplora.listen(0, '127.0.0.1', listening))
    esploraUrl = `http://127.0.0.1:${(esplora.address() as AddressInfo).port}`
    server = createTestHarness({
      root,
      workers: [
        { configPath: './wrangler.jsonc', vars: { ESPLORA_URLS: { regtest: esploraUrl } } },
      ],
    })
    indexUrl = (await server.listen()).url.origin
  })

  afterAll(async () => {
    await server.close()
    esplora.close()
  })

  it('files a backup under each of its tags, for anyone to find', async () => {
    const [first, second, stranger] = [newTag(), newTag(), newTag()]
    const inscriptionId = inscribed([first, second])

    await registerBackup(indexUrl, 'regtest', inscriptionId)
    await registerBackup(indexUrl, 'regtest', inscriptionId)

    const found = await findBackups(
      indexUrl,
      'regtest',
      [second, stranger],
      createEsploraClient(esploraUrl),
    )
    const lookup = await fetch(`${indexUrl}${backupIndexPath('regtest')}?tags=${first},${stranger}`)

    expect(found).toEqual([{ inscriptionId, text, filedUnder: [second] }])
    expect(lookup.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(lookup.headers.get('Cache-Control')).toBe('no-store')
    expect(lookup.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    )
    expect(lookup.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(lookup.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(await lookup.json()).toEqual({ filed: { [first]: [inscriptionId], [stranger]: [] } })
    expect(
      await findBackups(indexUrl, 'mainnet', [first], createEsploraClient(esploraUrl)),
    ).toEqual([])
  })

  it('refuses a transaction that holds no backup, and one its Esplora lacks', async () => {
    const otherHex = '02000000000000000000'
    const other = transactionIdOf(otherHex)

    transactions.set(other, otherHex)

    await expect(registerBackup(indexUrl, 'regtest', `${other}i0`)).rejects.toThrow(
      notBackupMessage,
    )
    await expect(registerBackup(indexUrl, 'regtest', `${'ab'.repeat(32)}i0`)).rejects.toThrow(
      "doesn't have this transaction",
    )
  })

  // Asked one after the other, the hex would wait for an answer that needs the second ask.
  it("asks its Esplora for a reveal's hex and its block at once", async () => {
    const tag = newTag()
    const inscriptionId = inscribed([tag])

    answeredTogether.set(backupInscriptionTxid(inscriptionId) ?? '', [])
    await registerBackup(indexUrl, 'regtest', inscriptionId)

    expect(await listed(tag)).toEqual([inscriptionId])
  })

  async function listed(tag: string): Promise<string[]> {
    const lookup = await fetch(`${indexUrl}${backupIndexPath('regtest')}?tags=${tag}`)
    const answer = parseBackupLookup(await lookup.text(), [tag])

    if (!answer) throw new Error("The index's answer isn't a list for the tag")

    return answer.filed[tag] ?? []
  }

  // A reveal in the mempool costs next to nothing to replace by another, so 64 of them filed under
  // one key's tag would otherwise shut that key's real backup out for good.
  it('lets a backup filed before its block give way once its tag is full', async () => {
    const tag = newTag()
    const junk: string[] = []

    for (let count = 0; count < maximumBackupsPerTag; count += 1) {
      junk.push(inscribed([tag], false))
      await registerBackup(indexUrl, 'regtest', junk.at(-1) ?? '')
    }

    const real = inscribed([tag], false)

    await registerBackup(indexUrl, 'regtest', real)

    expect(await listed(tag)).toEqual([...junk.slice(1), real])

    // Filing junk again doesn't move it ahead of the real one.
    await registerBackup(indexUrl, 'regtest', junk[1] ?? '')

    expect(await listed(tag)).toEqual([...junk.slice(1), real])
  })

  // The portal files a backup right after it broadcasts the reveal, and nobody files it again
  // once the portal has read the reveal in a block.
  it('keeps for good a backup that reached a block, however early it was filed', async () => {
    const tag = newTag()
    const real = inscribed([tag], false)

    await registerBackup(indexUrl, 'regtest', real)
    confirm(real)

    for (let count = 0; count < maximumBackupsPerTag * 2; count += 1) {
      await registerBackup(indexUrl, 'regtest', inscribed([tag], false))
    }

    const kept = await listed(tag)

    expect(kept[0]).toBe(real)
    expect(kept).toHaveLength(maximumBackupsPerTag)
  })

  // A full tag reads Esplora before it stores, so two filings at once must not start from the
  // same list, or the second to store would drop the first.
  it('keeps both of two backups filed at once under a full tag', async () => {
    const tag = newTag()

    for (let count = 0; count < maximumBackupsPerTag; count += 1) {
      await registerBackup(indexUrl, 'regtest', inscribed([tag], false))
    }

    const [first, second] = [inscribed([tag]), inscribed([tag], false)]

    await Promise.all([
      registerBackup(indexUrl, 'regtest', first),
      registerBackup(indexUrl, 'regtest', second),
    ])

    const kept = await listed(tag)

    expect(kept).toContain(first)
    expect(kept).toContain(second)
    expect(kept).toHaveLength(maximumBackupsPerTag)
  })

  it('refuses another once a tag keeps as many in a block as it may', async () => {
    const tag = newTag()
    const waiting = inscribed([tag], false)

    await registerBackup(indexUrl, 'regtest', waiting)

    for (let count = 0; count < maximumBackupsPerTag; count += 1) {
      await registerBackup(indexUrl, 'regtest', inscribed([tag]))
    }

    await expect(registerBackup(indexUrl, 'regtest', inscribed([tag]))).rejects.toThrow(
      fullTagMessage,
    )
    await expect(registerBackup(indexUrl, 'regtest', inscribed([tag], false))).rejects.toThrow(
      fullTagMessage,
    )
    expect(await listed(tag)).not.toContain(waiting)
    expect(await listed(tag)).toHaveLength(maximumBackupsPerTag)
  })

  it('refuses a lookup without tags or with more than it answers', async () => {
    const none = await fetch(`${indexUrl}${backupIndexPath('regtest')}`)
    const many = Array.from({ length: 65 }, newTag).join(',')
    const tooMany = await fetch(`${indexUrl}${backupIndexPath('regtest')}?tags=${many}`)

    expect([none.status, tooMany.status]).toEqual([400, 400])
  })

  it('refuses an oversized registration body with 413', async () => {
    const tooLarge = await fetch(`${indexUrl}${backupIndexPath('regtest')}`, {
      method: 'POST',
      body: 'a'.repeat(maximumBackupRegistrationBytes + 1),
    })

    expect(tooLarge.status).toBe(413)
    expect(tooLarge.headers.get('Cache-Control')).toBe('no-store')
  })
})
