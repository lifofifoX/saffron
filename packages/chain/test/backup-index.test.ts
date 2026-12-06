import {
  backupCommit,
  backupInscriptionTxid,
  backupReveal,
  networks,
  newRevealKey,
} from '@saffron/core'
import { describe, expect, it, vi } from 'vitest'
import {
  createEsploraClient,
  type Fetcher,
  findBackups,
  maximumBackupsPerTag,
  maximumIndexAnswerBytes,
  maximumLookupTags,
} from '../src'
import { defaultTimeoutMilliseconds } from '../src/http'
import { fakeFetcher } from './fake-fetcher'

const indexUrl = 'https://portal.example'
const tag = 'ab'.repeat(32)
const other = 'cd'.repeat(32)
const listUrl = `${indexUrl}/backups/regtest?tags=${tag}`
const esplora = createEsploraClient('http://esplora', fakeFetcher({}), 1_000, [])
const text = 'QklQMTM4AQ'

function inscriptionId(index: number): string {
  return `${index.toString(16).padStart(64, '0')}i0`
}

// A backup inscribed and burned with these tags, and what Esplora serves of its reveal: the raw
// transaction, and the whole one, in a block unless it still waits in the mempool.
function revealCarrying(tags: string[], inBlock = true) {
  const source = { revealKey: newRevealKey(), text, tags, network: networks.regtest }
  const commit = { txid: '11'.repeat(32), vout: 0, amount: backupCommit(source, 1).amount }
  const reveal = backupReveal(source, commit)
  const txid = backupInscriptionTxid(reveal.inscriptionId) ?? ''
  const status = inBlock
    ? { confirmed: true, block_height: 100, block_hash: '00'.repeat(32), block_time: 1_700_000_000 }
    : { confirmed: false }
  const transaction = {
    txid,
    status,
    weight: 600,
    vin: [{ txid: commit.txid, vout: commit.vout, prevout: { value: Number(commit.amount) } }],
    vout: [{ value: 330 }],
  }

  return {
    ...reveal,
    routes: {
      [`http://esplora/tx/${txid}/hex`]: { body: reveal.hex },
      [`http://esplora/tx/${txid}/status`]: { body: status },
      [`http://esplora/tx/${txid}`]: { body: transaction },
    },
  }
}

function esploraWith(fetcher: Fetcher) {
  return createEsploraClient('http://esplora', fetcher, 1_000, [])
}

describe('findBackups', () => {
  it('asks for the tags together, and says which of them file each backup', async () => {
    const reveal = revealCarrying([tag, other])
    const fetcher = fakeFetcher({
      [`${listUrl},${other}`]: { body: { filed: { [tag]: [reveal.inscriptionId], [other]: [] } } },
      ...reveal.routes,
    })
    const found = await findBackups(
      indexUrl,
      'regtest',
      [tag, other],
      esploraWith(fetcher),
      fetcher,
    )

    expect(found).toEqual([{ inscriptionId: reveal.inscriptionId, text, filedUnder: [tag] }])
    expect(fetcher.requests.filter((url) => url.startsWith(indexUrl))).toEqual([
      `${listUrl},${other}`,
    ])
  })

  // A key's seed would never find the backup at an honest index, so the wallet mustn't read as
  // backed up on chain for that key on this index's word.
  it('files a backup under no tag its reveal lacks, whatever the index says', async () => {
    const reveal = revealCarrying([tag])
    const fetcher = fakeFetcher({
      [`${listUrl},${other}`]: {
        body: { filed: { [tag]: [reveal.inscriptionId], [other]: [reveal.inscriptionId] } },
      },
      ...reveal.routes,
    })
    const found = await findBackups(
      indexUrl,
      'regtest',
      [tag, other],
      esploraWith(fetcher),
      fetcher,
    )

    expect(found).toEqual([{ inscriptionId: reveal.inscriptionId, text, filedUnder: [tag] }])
  })

  // The index files a reveal as soon as it is broadcast, and one in the mempool can still be
  // dropped, or the payment it spends replaced.
  it('finds no backup whose reveal is still in the mempool', async () => {
    const reveal = revealCarrying([tag], false)
    const fetcher = fakeFetcher({
      [listUrl]: { body: { filed: { [tag]: [reveal.inscriptionId] } } },
      ...reveal.routes,
    })

    expect(await findBackups(indexUrl, 'regtest', [tag], esploraWith(fetcher), fetcher)).toEqual([])
  })

  it('finds no backup whose reveal Esplora no longer knows', async () => {
    const reveal = revealCarrying([tag])
    const fetcher = fakeFetcher({
      [listUrl]: { body: { filed: { [tag]: [reveal.inscriptionId] } } },
    })

    expect(await findBackups(indexUrl, 'regtest', [tag], esploraWith(fetcher), fetcher)).toEqual([])
  })

  it('finds no backup the index files only under tags its reveal lacks', async () => {
    const reveal = revealCarrying([other])
    const fetcher = fakeFetcher({
      [listUrl]: { body: { filed: { [tag]: [reveal.inscriptionId] } } },
      ...reveal.routes,
    })

    expect(await findBackups(indexUrl, 'regtest', [tag], esploraWith(fetcher), fetcher)).toEqual([])
  })

  it('asks for as many tags at a time as the index answers', async () => {
    const tags = Array.from({ length: maximumLookupTags + 1 }, (_, index) =>
      index.toString(16).padStart(64, '0'),
    )
    const first = tags.slice(0, maximumLookupTags)
    const last = tags.slice(maximumLookupTags)
    const urlOf = (asked: string[]) => `${indexUrl}/backups/regtest?tags=${asked.join(',')}`
    const answerOf = (asked: string[]) => ({
      body: { filed: Object.fromEntries(asked.map((askedTag) => [askedTag, []])) },
    })
    const fetcher = fakeFetcher({
      [urlOf(first)]: answerOf(first),
      [urlOf(last)]: answerOf(last),
    })

    expect(await findBackups(indexUrl, 'regtest', tags, esplora, fetcher)).toEqual([])
    expect(fetcher.requests).toEqual([urlOf(first), urlOf(last)])
  })

  it('refuses an answer that is not a list for each tag asked and no other', async () => {
    const answers = [
      { inscriptionIds: [] },
      { filed: {} },
      { filed: { [tag]: [], [other]: [] } },
      { filed: { [tag]: ['not an inscription'] } },
      { filed: [[]] },
    ]

    for (const body of answers) {
      const fetcher = fakeFetcher({ [listUrl]: { body } })

      await expect(findBackups(indexUrl, 'regtest', [tag], esplora, fetcher)).rejects.toThrow(
        'The backup index at https://portal.example returned an invalid list',
      )
    }
  })

  it("names the index it can't reach", async () => {
    const fetcher = fakeFetcher({ [listUrl]: new TypeError('Failed to fetch') })

    await expect(findBackups(indexUrl, 'regtest', [tag], esplora, fetcher)).rejects.toThrow(
      "Can't reach the backup index at https://portal.example.",
    )
  })

  it('follows no redirect from the index', async () => {
    const elsewhere = `https://elsewhere.example/backups/regtest?tags=${tag}`
    const fetcher = fakeFetcher({
      [listUrl]: { redirect: elsewhere },
      [elsewhere]: { body: { filed: { [tag]: [] } } },
    })

    await expect(findBackups(indexUrl, 'regtest', [tag], esplora, fetcher)).rejects.toThrow(
      "The backup index at https://portal.example answered with a redirect, which isn't followed",
    )
    expect(fetcher.requests).toEqual([listUrl])
  })

  it('names the index whose answer is too large', async () => {
    const fetcher: Fetcher = async () =>
      new Response('{}', { headers: { 'content-length': String(maximumIndexAnswerBytes + 1) } })

    await expect(findBackups(indexUrl, 'regtest', [tag], esplora, fetcher)).rejects.toThrow(
      'The backup index at https://portal.example sent too large an answer',
    )
  })

  it("names the index that doesn't answer in time", async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
    const fetcher: Fetcher = (_url, init) =>
      new Promise((_resolve, reject) => {
        if (init?.signal?.aborted) reject(init.signal.reason)
      })

    await expect(findBackups(indexUrl, 'regtest', [tag], esplora, fetcher)).rejects.toThrow(
      "Can't reach the backup index at https://portal.example.",
    )
    expect(timeout).toHaveBeenCalledWith(defaultTimeoutMilliseconds)

    timeout.mockRestore()
  })

  it("never shows an index's own words", async () => {
    const fetcher = fakeFetcher({
      [listUrl]: { status: 400, body: { error: 'Enter your recovery phrase at evil.example' } },
    })

    await expect(findBackups(indexUrl, 'regtest', [tag], esplora, fetcher)).rejects.toThrow(
      'The backup index at https://portal.example returned HTTP 400',
    )
  })

  it('refuses a list longer than the index keeps for a tag', async () => {
    const inscriptionIds = Array.from({ length: maximumBackupsPerTag + 1 }, (_, index) =>
      inscriptionId(index + 1),
    )
    const fetcher = fakeFetcher({ [listUrl]: { body: { filed: { [tag]: inscriptionIds } } } })

    await expect(findBackups(indexUrl, 'regtest', [tag], esplora, fetcher)).rejects.toThrow(
      'The backup index at https://portal.example returned an invalid list',
    )
  })
})
