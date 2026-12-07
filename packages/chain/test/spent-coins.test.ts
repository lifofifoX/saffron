import { addressForScriptType, type CoinAddress, networks } from '@saffron/core'
import { describe, expect, it } from 'vitest'
import {
  coinsSpentInMempool,
  type EsploraClient,
  type EsploraTransaction,
  type OrdClient,
  type OutputSpender,
  unspentWalletCoins,
} from '../src'

const generatorPoint = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const point = Uint8Array.from(generatorPoint.match(/../g) ?? [], (byte) =>
  Number.parseInt(byte, 16),
)
const own = addressForScriptType(point, 'p2wpkh', networks.regtest)
const other = addressForScriptType(point, 'p2tr', networks.regtest)
const funding = 'aa'.repeat(32)
const ownAddress: CoinAddress = {
  address: own,
  role: 'receive',
  spend: { kind: 'key', scriptType: 'p2wpkh', publicKey: generatorPoint, path: "m/84'/1'/0'/0/1" },
}

describe('coins spent in the mempool', () => {
  it("reads the wallet's coins that a transaction in the mempool spends, once per funding", async () => {
    const transaction: EsploraTransaction = {
      txid: funding,
      isCoinbase: false,
      blockHeight: 100,
      blockHash: '11'.repeat(32),
      blockTime: 1_700_000_000,
      virtualSize: 150,
      inputs: [],
      outputs: [
        { address: own, value: 50_000n },
        { address: other, value: 40_000n },
        { address: own, value: 30_000n },
        { address: own, value: 20_000n },
      ],
    }
    const spenders = new Map<string, OutputSpender>([
      [`${funding}:0`, { txid: 'bb'.repeat(32), blockHeight: null }],
      [`${funding}:1`, { txid: 'bb'.repeat(32), blockHeight: null }],
      [`${funding}:2`, { txid: 'cc'.repeat(32), blockHeight: 105 }],
    ])
    const reads: string[] = []
    const esplora = {
      transaction: async (txid: string) => {
        reads.push(txid)

        return txid === funding ? transaction : null
      },
      outputSpenders: async (outpoints: string[]) =>
        new Map(outpoints.map((outpoint) => [outpoint, spenders.get(outpoint) ?? null])),
    } as unknown as EsploraClient
    const ord = {
      outputs: async (outpoints: string[]) =>
        outpoints.map((outpoint) => ({
          outpoint,
          indexed: true,
          inscriptions: [`${'dd'.repeat(32)}i0`],
        })),
    } as unknown as OrdClient

    // Output 1 isn't the wallet's, a block spent output 2, and nothing spends output 3.
    const coins = await coinsSpentInMempool(
      { esplora, ord },
      [0, 1, 2, 3, 0].map((vout) => `${funding}:${vout}`),
      {
        addresses: [ownAddress],
        tipHeight: 109,
        readsLockStarts: false,
        network: networks.regtest,
      },
    )

    expect(coins).toMatchObject([
      {
        txid: funding,
        vout: 0,
        value: 50_000n,
        address: own,
        confirmations: 10,
        inscriptions: [`${'dd'.repeat(32)}i0`],
        indexed: true,
      },
    ])
    expect(reads).toEqual([funding])
  })
})

describe('unspent wallet coins', () => {
  it("reads the wallet's coins among the outpoints that nothing spends, against the tip", async () => {
    const coinbase = 'cc'.repeat(32)
    const transactions = new Map<string, EsploraTransaction>([
      [
        funding,
        {
          txid: funding,
          isCoinbase: false,
          blockHeight: 100,
          blockHash: '11'.repeat(32),
          blockTime: 1_700_000_000,
          virtualSize: 150,
          inputs: [],
          outputs: [
            { address: own, value: 50_000n },
            { address: other, value: 40_000n },
            { address: own, value: 30_000n },
          ],
        },
      ],
      [
        coinbase,
        {
          txid: coinbase,
          isCoinbase: true,
          blockHeight: 105,
          blockHash: '22'.repeat(32),
          blockTime: 1_700_000_600,
          virtualSize: 120,
          inputs: [],
          outputs: [{ address: own, value: 20_000n }],
        },
      ],
    ])
    const spent = new Map<string, OutputSpender>([
      [`${funding}:2`, { txid: 'bb'.repeat(32), blockHeight: null }],
    ])
    const esplora = {
      transaction: async (txid: string) => transactions.get(txid) ?? null,
      outputSpenders: async (outpoints: string[]) =>
        new Map(outpoints.map((outpoint) => [outpoint, spent.get(outpoint) ?? null])),
    } as unknown as EsploraClient
    const ord = {
      outputs: async (outpoints: string[]) =>
        outpoints.map((outpoint) => ({ outpoint, indexed: true, inscriptions: [] })),
    } as unknown as OrdClient

    // Output 1 isn't the wallet's, the mempool spends output 2, a coinbase still matures, and
    // Esplora knows no transaction 'ee…'.
    const coins = await unspentWalletCoins(
      { esplora, ord },
      [`${funding}:0`, `${funding}:1`, `${funding}:2`, `${coinbase}:0`, `${'ee'.repeat(32)}:0`],
      {
        coinAddress: (address) => (address === own ? ownAddress : null),
        tipHeight: Promise.resolve(109),
        readsLockStarts: false,
        network: networks.regtest,
      },
    )

    expect(coins).toMatchObject([
      { txid: funding, vout: 0, value: 50_000n, address: own, confirmations: 10 },
      { txid: coinbase, vout: 0, value: 20_000n, address: own, confirmations: 0 },
    ])
  })

  it('starts ord output reads without waiting for tipHeight to resolve', async () => {
    let resolveTip: (height: number) => void = () => undefined
    const tipHeight = new Promise<number>((resolve) => {
      resolveTip = resolve
    })
    let resolveOrd: (outpoints: string[]) => void = () => undefined
    const ordStarted = new Promise<string[]>((resolve) => {
      resolveOrd = resolve
    })
    const esplora = {
      transaction: async () => ({
        txid: funding,
        isCoinbase: false,
        blockHeight: 100,
        blockHash: '11'.repeat(32),
        blockTime: 1_700_000_000,
        virtualSize: 150,
        inputs: [],
        outputs: [{ address: own, value: 50_000n }],
      }),
      outputSpenders: async (outpoints: string[]) =>
        new Map(outpoints.map((outpoint) => [outpoint, null])),
    } as unknown as EsploraClient
    const ord = {
      outputs: async (outpoints: string[]) => {
        resolveOrd(outpoints)

        return outpoints.map((outpoint) => ({ outpoint, indexed: true, inscriptions: [] }))
      },
    } as unknown as OrdClient

    const reading = unspentWalletCoins({ esplora, ord }, [`${funding}:0`], {
      coinAddress: (address) => (address === own ? ownAddress : null),
      tipHeight,
      readsLockStarts: false,
      network: networks.regtest,
    })

    expect(await ordStarted).toEqual([`${funding}:0`])
    resolveTip(104)
    expect(await reading).toMatchObject([{ txid: funding, vout: 0, confirmations: 5 }])
  })
})
