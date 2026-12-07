import { createHash } from 'node:crypto'
import { defaultEndpoints } from '@saffron/chain'
import {
  addressForScriptType,
  networks,
  parseAddress,
  readRawTransaction,
  transactionIdOf,
} from '@saffron/core'
import { hex } from '@scure/base'
import { Address, OutScript, Transaction } from '@scure/btc-signer'
import { RawOldTx } from '@scure/btc-signer/script.js'
import { vi } from 'vitest'
import { historyResponse } from '../../../packages/chain/test/fake-history'

// ord names an inscription by its reveal transaction, so tests name theirs by a label.
export function fakeInscriptionId(label: string): string {
  return `${createHash('sha256').update(label).digest('hex')}i0`
}

type FakeInput = { outpoint: string; address: string | null; value: bigint }
type FakeOutput = { address: string; value: bigint }

type FakeTransaction = {
  txid: string
  hex: string
  blockHeight: number | null
  inputs: FakeInput[]
  outputs: FakeOutput[]
}

type BroadcastReply = (transactionHex: string) => Response

// What Esplora answers a broadcast its node took: the transaction's ID.
export function acceptedBroadcast(transactionHex: string): Response {
  return new Response(transactionIdOf(transactionHex))
}

type Hold = { held: Promise<void>; release: () => void }

type Gate = { path: string; markHeld: () => void; opened: Promise<void> }

type OrdIndex = {
  runeOutpoints: ReadonlySet<string>
  inscriptions: ReadonlyMap<string, string[]>
  inscriptionNumbers: ReadonlyMap<string, number>
  inscriptionParents: ReadonlyMap<string, string[]>
  isSpent: (outpoint: string) => boolean
  isMined: (outpoint: string) => boolean
  indexesRunes: boolean
  indexesInscriptions: boolean
}

export type FakeChain = ReturnType<typeof createFakeChain>

export const esploraUrl = `${defaultEndpoints.regtest.esploraUrl}/`
export const ordUrl = `${defaultEndpoints.regtest.ordUrl}/`
const dustValue = 293n // below every output type's dust limit
const tooManyUtxos =
  'Too many unspent transaction outputs (>5000). Contact support to raise limits.'
const coinbaseInput: FakeInput = {
  outpoint: `${'0'.repeat(64)}:4294967295`,
  address: null,
  value: 0n,
}

// Every block is ten minutes after its parent, and its median time past five blocks behind it.
const firstBlockTime = 1_700_000_000
const blockInterval = 600

const generatorPoint = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'

export const externalAddress = addressForScriptType(
  hex.decode(generatorPoint),
  'p2wpkh',
  networks.regtest,
)

// A different valid address of the same type that shares the ends of externalAddress.
export const externalLookalike = 'bcrt1qw508d6qejxtdg4y5r3zekwqqy0c5xw7kau7080'

export function createFakeChain() {
  const transactions = new Map<string, FakeTransaction>()
  const broadcasts: string[] = []
  const requests: string[] = []
  const askedInscriptions: string[] = []
  const gates: Gate[] = []
  const runeOutpoints = new Set<string>()
  const inscriptions = new Map<string, string[]>()
  const inscriptionNumbers = new Map<string, number>()
  const inscriptionParents = new Map<string, string[]>()
  const refusedCoinLists = new Set<string>()
  const blankHexes = new Set<string>()
  let tipHeight = 200
  let nextFundingId = 1
  let ordIndexesInscriptions = true
  let ordIndexesRunes = true
  let esploraDown = false
  let ordDown = false
  let loseNextBroadcastResponse = false
  let propagatedHex: string | null = null
  let broadcastReply: BroadcastReply = acceptedBroadcast

  function fund(
    address: string,
    value: bigint,
    options: { confirmed?: boolean; coinbase?: boolean } = {},
  ): string {
    return `${payIn([{ address, value }], options.confirmed ?? true, options.coinbase ?? false)}:0`
  }

  // Someone sends the address this many dust coins in one confirmed transaction.
  function dust(address: string, count: number): string[] {
    const txid = payIn(
      Array.from({ length: count }, () => ({ address, value: dustValue })),
      true,
    )

    return Array.from({ length: count }, (_, vout) => `${txid}:${vout}`)
  }

  function payIn(outputs: FakeOutput[], confirmed: boolean, coinbase = false): string {
    const fundingId = nextFundingId

    nextFundingId += 1

    // A coinbase names no coin, and the height it writes keeps each one's txid its own.
    const transactionHex = coinbase
      ? rawTransaction(
          coinbaseInput.outpoint,
          outputs,
          Uint8Array.of(fundingId & 0xff, fundingId >> 8),
        )
      : rawTransaction(`${fakeTxid(fundingId)}:0`, outputs)
    const txid = transactionIdOf(transactionHex)
    const value = outputs.reduce((sum, output) => sum + output.value, 0n)
    const input = coinbase
      ? coinbaseInput
      : { outpoint: `${fakeTxid(fundingId)}:0`, address: externalAddress, value: value + 1_000n }

    transactions.set(txid, {
      txid,
      hex: transactionHex,
      blockHeight: confirmed ? tipHeight : null,
      inputs: [input],
      outputs,
    })

    return txid
  }

  // Someone else's confirmed transaction moves the coin out of the wallet.
  function spend(outpoint: string): void {
    spendWith(outpoint, tipHeight)
  }

  // Someone else's transaction in the mempool spends output 0 of a transaction, as its child.
  function spendInMempool(outpoint: string): string {
    return spendWith(outpoint, null)
  }

  // Someone's transaction in the mempool pays the coin, less a 1,000 sat fee, to the address.
  function payInMempool(outpoint: string, address: string): string {
    return spendWith(outpoint, null, address)
  }

  function spendWith(
    outpoint: string,
    blockHeight: number | null,
    address = externalAddress,
  ): string {
    const coin = coinAt(outpoint)
    const outputs = [{ address, value: coin.value - 1_000n }]
    const transactionHex = rawTransaction(outpoint, outputs)
    const txid = transactionIdOf(transactionHex)

    transactions.set(txid, {
      txid,
      hex: transactionHex,
      blockHeight,
      inputs: [{ outpoint, ...coin }],
      outputs,
    })

    return txid
  }

  // Esplora sees a broadcast only once the test says so, like a lagging indexer.
  function applyBroadcast(txid: string): void {
    const transactionHex = broadcasts.find((candidate) => transactionIdOf(candidate) === txid)

    if (!transactionHex) throw new Error(`${txid} was not broadcast`)

    const transaction = Transaction.fromRaw(hex.decode(transactionHex))
    const addressFormat = Address(networks.regtest.addressFormat)
    const inputs = Array.from({ length: transaction.inputsLength }, (_, position) => {
      const { txid: fundingTxid, index } = transaction.getInput(position)
      const outpoint = `${hex.encode(fundingTxid ?? new Uint8Array())}:${index}`

      return { outpoint, ...coinAt(outpoint) }
    })
    const outputs = Array.from({ length: transaction.outputsLength }, (_, position) => {
      const { script, amount } = transaction.getOutput(position)

      return {
        address: addressFormat.encode(OutScript.decode(script ?? new Uint8Array())),
        value: amount ?? 0n,
      }
    })

    transactions.set(txid, { txid, hex: transactionHex, blockHeight: null, inputs, outputs })
  }

  // The mempool drops a transaction, as when a replacement takes its place.
  function drop(txid: string): void {
    transactions.delete(txid)
  }

  // A new block confirms every mempool transaction.
  function mine(): void {
    tipHeight += 1

    for (const transaction of transactions.values()) {
      if (transaction.blockHeight === null) transaction.blockHeight = tipHeight
    }
  }

  function coinAt(outpoint: string): FakeOutput {
    const [fundingTxid = '', vout = '0'] = outpoint.split(':')
    const coin = transactions.get(fundingTxid)?.outputs[Number(vout)]

    if (!coin) throw new Error(`Unknown outpoint ${outpoint}`)

    return coin
  }

  // Hold the next request ending in this path, or the next request to any path if omitted.
  function hold(path = ''): Hold {
    const held = Promise.withResolvers<void>()
    const opened = Promise.withResolvers<void>()
    gates.push({ path, markHeld: held.resolve, opened: opened.promise })

    return { held: held.promise, release: opened.resolve }
  }

  async function respond(url: string, init?: RequestInit): Promise<Response> {
    requests.push(url)

    if (url === `${ordUrl}inscriptions`) askedInscriptions.push(...JSON.parse(String(init?.body)))

    const gate = gates.find((entry) => url.endsWith(entry.path))

    if (gate) {
      gates.splice(gates.indexOf(gate), 1)
      gate.markHeld()
      await gate.opened
    }

    if (url.startsWith(ordUrl)) {
      if (ordDown) throw new TypeError('Failed to fetch')

      return ordResponse(url, init, {
        runeOutpoints,
        inscriptions,
        inscriptionNumbers,
        inscriptionParents,
        isMined,
        isSpent: (outpoint) => outspendOf(outpoint).spent,
        indexesInscriptions: ordIndexesInscriptions,
        indexesRunes: ordIndexesRunes,
      })
    }
    if (esploraDown) throw new TypeError('Failed to fetch')

    return (
      historyResponse(url, init, historyOf) ?? esploraResponse(url.slice(esploraUrl.length), init)
    )
  }

  function esploraResponse(path: string, init?: RequestInit): Response {
    if (path === 'blocks/tip/height') return new Response(String(tipHeight))
    if (path === 'blocks') return Response.json(newestBlocks())
    // Regtest's Esplora has no estimates to give.
    if (path === 'fee-estimates') return Response.json({})

    const block = /^block\/([0-9a-f]{64})$/.exec(path)

    if (block) return blockResponse(block[1] ?? '')
    if (path === 'tx' && init?.method === 'POST') return broadcast(String(init.body))

    const transaction = /^tx\/([0-9a-f]{64})\/hex$/.exec(path)

    if (transaction) {
      if (blankHexes.has(transaction[1] ?? '')) return new Response('')

      const known = transactions.get(transaction[1] ?? '')?.hex ?? propagatedHex

      return known ? new Response(known) : new Response('Transaction not found', notFound)
    }

    const txStatus = /^tx\/([0-9a-f]{64})\/status$/.exec(path)

    if (txStatus) {
      const known = transactions.get(txStatus[1] ?? '')

      return Response.json(known ? status(known) : { confirmed: false })
    }

    const single = /^tx\/([0-9a-f]{64})$/.exec(path)

    if (single) {
      const known = transactions.get(single[1] ?? '')

      return known
        ? Response.json(esploraTransaction(known))
        : new Response('Transaction not found', notFound)
    }

    const outspends = /^txs\/outspends\?txids=([0-9a-f,]+)$/.exec(path)

    if (outspends) {
      const txids = (outspends[1] ?? '').split(',')

      if (txids.length > 50) return new Response('Too many txids requested', { status: 400 })

      return Response.json(
        txids.map((txid) =>
          Array.from({ length: outputCountOf(txid) }, (_, vout) => outspendOf(`${txid}:${vout}`)),
        ),
      )
    }

    const address = /^address\/([^/]+)(\/utxo)?$/.exec(path)

    if (!address) return new Response('not found', notFound)

    const touching = touchingAddress(address[1] ?? '')

    if (address[2] === '/utxo' && refusedCoinLists.has(address[1] ?? '')) {
      return new Response(tooManyUtxos, { status: 400 })
    }

    if (address[2] === '/utxo') return Response.json(unspentAt(address[1] ?? ''))

    return Response.json({
      chain_stats: addressStats(
        address[1] ?? '',
        touching.filter((entry) => entry.blockHeight !== null),
      ),
      mempool_stats: addressStats(
        address[1] ?? '',
        touching.filter((entry) => entry.blockHeight === null),
      ),
    })
  }

  function blockAt(height: number) {
    return {
      id: blockHashAt(height),
      height,
      previousblockhash: height === 0 ? undefined : blockHashAt(height - 1),
      mediantime: medianTimeAt(height),
    }
  }

  // Like electrs, which lists its ten newest blocks, the tip first.
  function newestBlocks() {
    const listed = Math.min(newestBlockCount, tipHeight + 1)

    return Array.from({ length: listed }, (_, position) => blockAt(tipHeight - position))
  }

  function blockResponse(hash: string): Response {
    const height = Number.parseInt(hash, 16)

    if (blockHashAt(height) !== hash || height > tipHeight) {
      return new Response('Block not found', notFound)
    }

    return Response.json(blockAt(height))
  }

  function broadcast(transactionHex: string): Response {
    broadcasts.push(transactionHex)

    if (!loseNextBroadcastResponse) return broadcastReply(transactionHex)

    loseNextBroadcastResponse = false
    propagatedHex = transactionHex

    throw new TypeError('Failed to fetch')
  }

  // A funding transaction the fake made up has as many outputs as its spenders say.
  function outputCountOf(txid: string): number {
    const spent = [...transactions.values()].flatMap((transaction) =>
      transaction.inputs.flatMap(({ outpoint }) =>
        outpoint.startsWith(`${txid}:`) ? [Number(outpoint.split(':')[1]) + 1] : [],
      ),
    )

    return Math.max(transactions.get(txid)?.outputs.length ?? 0, ...spent)
  }

  function outspendOf(outpoint: string) {
    const spender = [...transactions.values()].find((transaction) =>
      transaction.inputs.some((input) => input.outpoint === outpoint),
    )

    return spender ? { spent: true, txid: spender.txid, status: status(spender) } : { spent: false }
  }

  function isMined(outpoint: string): boolean {
    return typeof transactions.get(outpoint.split(':')[0] ?? '')?.blockHeight === 'number'
  }

  // The transactions of the addresses, each once, as the history routes list them.
  function historyOf(addresses: string[]) {
    return [...new Set(addresses.flatMap(touchingAddress))].map(esploraTransaction)
  }

  function touchingAddress(address: string): FakeTransaction[] {
    return [...transactions.values()].filter(
      (transaction) =>
        transaction.outputs.some((output) => output.address === address) ||
        transaction.inputs.some((input) => input.address === address),
    )
  }

  function unspentAt(address: string) {
    const spent = new Set(
      [...transactions.values()].flatMap((transaction) =>
        transaction.inputs.map((input) => input.outpoint),
      ),
    )

    return [...transactions.values()].flatMap((transaction) =>
      transaction.outputs
        .map((output, vout) => ({ output, vout }))
        .filter(
          ({ output, vout }) =>
            output.address === address && !spent.has(`${transaction.txid}:${vout}`),
        )
        .map(({ output, vout }) => ({
          txid: transaction.txid,
          vout,
          value: Number(output.value),
          status: status(transaction),
        })),
    )
  }

  return {
    runeOutpoints,
    fund,
    payIn,
    dust,
    spend,
    spendInMempool,
    payInMempool,
    applyBroadcast,
    drop,
    mine,
    tipHeight: () => tipHeight,
    hold,
    requests,
    askedInscriptions,
    fetch: vi.fn(respond),
    replyToBroadcast(reply: BroadcastReply) {
      broadcastReply = reply
    },
    inscribe(outpoint: string, inscriptionId: string, parents: string[] = []) {
      const onCoin = inscriptions.get(outpoint) ?? []

      onCoin.push(inscriptionId)
      inscriptions.set(outpoint, onCoin)
      inscriptionNumbers.set(inscriptionId, inscriptionNumbers.size)
      inscriptionParents.set(inscriptionId, parents)
    },
    // Like a server that answers a transaction's hex with an empty body.
    blankTransactionHex(txid: string) {
      blankHexes.add(txid)
    },
    // Like a server that misstates a coin's amount: its coin lists say one value, while the
    // transaction it serves pays another.
    misstateValue(outpoint: string, value: bigint) {
      const [fundingTxid = '', vout = '0'] = outpoint.split(':')
      const transaction = transactions.get(fundingTxid)

      if (!transaction) throw new Error(`Unknown outpoint ${outpoint}`)

      transaction.outputs = transaction.outputs.map((output, index) =>
        index === Number(vout) ? { ...output, value } : output,
      )
    },
    // Like electrs once an address held more coins than its --utxos-limit.
    refuseCoinList(address: string) {
      refusedCoinLists.add(address)
    },
    setEsploraDown(down: boolean) {
      esploraDown = down
    },
    setOrdDown(down: boolean) {
      ordDown = down
    },
    disableRuneIndex() {
      ordIndexesRunes = false
    },
    // Like ord started with --no-index-inscriptions.
    disableInscriptionIndex() {
      ordIndexesInscriptions = false
    },
    // The node accepts the next broadcast, but its response never arrives.
    loseNextBroadcastResponse() {
      loseNextBroadcastResponse = true
    },
  }
}

export function installFakeChain(): FakeChain {
  const chain = createFakeChain()

  vi.stubGlobal('fetch', chain.fetch)

  return chain
}

const notFound = { status: 404 }
const newestBlockCount = 10

// Like ord, which indexes only mined transactions.
function ordResponse(url: string, init: RequestInit | undefined, index: OrdIndex): Response {
  if (url.endsWith('/status'))
    return Response.json({
      chain: 'regtest',
      inscription_index: index.indexesInscriptions,
      rune_index: index.indexesRunes,
    })
  if (url.endsWith('/inscriptions')) {
    const found = (JSON.parse(String(init?.body)) as string[]).map((id) => inscriptionOf(id, index))

    return found.every((inscription) => inscription !== null)
      ? Response.json(found)
      : new Response('inscription not found', notFound)
  }
  if (!url.endsWith('/outputs')) return new Response('not found', notFound)

  const outpoints = JSON.parse(String(init?.body)) as string[]

  return Response.json(
    outpoints.map((outpoint) => {
      const indexed = index.isMined(outpoint)

      return {
        outpoint,
        indexed,
        spent: index.isSpent(outpoint),
        runes: !index.indexesRunes
          ? null
          : index.runeOutpoints.has(outpoint)
            ? { TEST: { amount: 1 } }
            : {},
        inscriptions: !index.indexesInscriptions
          ? null
          : indexed
            ? (index.inscriptions.get(outpoint) ?? [])
            : [],
      }
    }),
  )
}

function inscriptionOf(id: string, index: OrdIndex) {
  const number = index.inscriptionNumbers.get(id)
  const outpoint = [...index.inscriptions].find(([, ids]) => ids.includes(id))?.[0]

  if (number === undefined || !outpoint) return null

  return {
    id,
    number,
    content_type: 'text/plain;charset=utf-8',
    effective_content_type: 'text/plain;charset=utf-8',
    content_length: 5,
    satpoint: `${outpoint}:0`,
    parents: index.inscriptionParents.get(id) ?? [],
  }
}

// Bytes outside the witnesses weigh four times, as consensus counts them.
function weightOf(transactionHex: string): number {
  return (
    readRawTransaction(transactionHex).toBytes(true, false).length * 3 + transactionHex.length / 2
  )
}

function esploraTransaction(transaction: FakeTransaction) {
  return {
    txid: transaction.txid,
    fee: 1_000,
    weight: weightOf(transaction.hex),
    status: status(transaction),
    vin: transaction.inputs.map((input) => ({
      is_coinbase: input === coinbaseInput,
      txid: input.outpoint.split(':')[0],
      vout: Number(input.outpoint.split(':')[1]),
      prevout:
        input.address === null
          ? null
          : { scriptpubkey_address: input.address, value: Number(input.value) },
    })),
    vout: transaction.outputs.map((output) => ({
      scriptpubkey_address: output.address,
      value: Number(output.value),
    })),
  }
}

function addressStats(address: string, transactions: FakeTransaction[]) {
  const funded = transactions.flatMap((transaction) =>
    transaction.outputs.filter((output) => output.address === address),
  )
  const spent = transactions.flatMap((transaction) =>
    transaction.inputs.filter((input) => input.address === address),
  )

  return {
    tx_count: transactions.length,
    funded_txo_count: funded.length,
    funded_txo_sum: Number(funded.reduce((sum, output) => sum + output.value, 0n)),
    spent_txo_count: spent.length,
    spent_txo_sum: Number(spent.reduce((sum, input) => sum + input.value, 0n)),
  }
}

function status({ blockHeight }: FakeTransaction) {
  return blockHeight === null
    ? { confirmed: false }
    : { confirmed: true, block_height: blockHeight, block_hash: blockHashAt(blockHeight) }
}

export function blockHashAt(height: number): string {
  return height.toString(16).padStart(64, '0')
}

export function medianTimeAt(height: number): number {
  return firstBlockTime + Math.max(height - 5, 0) * blockInterval
}

function fakeTxid(id: number): string {
  return id.toString(16).padStart(64, 'f')
}

// A legacy one-input transaction spending the outpoint and paying the given outputs.
function rawTransaction(
  outpoint: string,
  outputs: FakeOutput[],
  finalScriptSig = new Uint8Array(),
): string {
  const [txid = '', index = '0'] = outpoint.split(':')
  const raw = RawOldTx.encode({
    version: 2,
    inputs: [
      { txid: hex.decode(txid), index: Number(index), finalScriptSig, sequence: 0xffffffff },
    ],
    outputs: outputs.map((output) => ({
      amount: output.value,
      script: parseAddress(output.address, networks.regtest).scriptPubKey,
    })),
    lockTime: 0,
  })

  return hex.encode(raw)
}
