import { describe, expect, it } from 'vitest'
import {
  ChainError,
  ChainRequestError,
  coinAssetsOf,
  createEsploraClient,
  createOrdClient,
  feeOptionsOf,
  forgetLockStartTimes,
  lockStartTimes,
  noFeeEstimatesMessage,
  type OrdClient,
  ordWithoutInscriptionsMessage,
  readCoinAssets,
  TooManyUtxosError,
} from '../src'
import { fakeFetcher } from './fake-fetcher'
import { rawTransaction } from './raw-transaction'

const txid = 'ab'.repeat(32)

describe('Esplora client', () => {
  it('reads a transaction, and an unknown transaction as null', async () => {
    const mempoolTxid = 'cd'.repeat(32)
    const fetcher = fakeFetcher({
      [`http://esplora/tx/${txid}`]: {
        body: {
          txid,
          weight: 561,
          status: {
            confirmed: true,
            block_height: 120,
            block_hash: '77'.repeat(32),
            block_time: 1_700_000_000,
          },
          vin: [
            {
              txid: 'ee'.repeat(32),
              vout: 1,
              prevout: { scriptpubkey_address: 'bcrt1qpayer', value: 5_000 },
            },
          ],
          vout: [{ scriptpubkey_address: 'bcrt1qpayee', value: 4_000 }],
        },
      },
      [`http://esplora/tx/${mempoolTxid}`]: {
        body: { txid: mempoolTxid, weight: 400, status: { confirmed: false }, vin: [], vout: [] },
      },
      [`http://esplora/tx/${'12'.repeat(32)}`]: {
        body: { txid: mempoolTxid, weight: 400, status: { confirmed: false }, vin: [], vout: [] },
      },
      // Esplora's status endpoint answers even for a transaction it never saw.
      [`http://esplora/tx/${'ef'.repeat(32)}/status`]: { body: { confirmed: false } },
    })
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [])

    expect(await esplora.transaction(txid)).toEqual({
      txid,
      isCoinbase: false,
      blockHeight: 120,
      blockHash: '77'.repeat(32),
      blockTime: 1_700_000_000,
      virtualSize: 141,
      inputs: [{ outpoint: `${'ee'.repeat(32)}:1`, address: 'bcrt1qpayer', value: 5_000n }],
      outputs: [{ address: 'bcrt1qpayee', value: 4_000n }],
    })
    expect(await esplora.transaction(mempoolTxid)).toMatchObject({ blockHeight: null })
    expect(await esplora.transaction('ef'.repeat(32))).toBeNull()
    await expect(esplora.transaction('12'.repeat(32))).rejects.toThrow('invalid transaction')
  })

  it('reads fee estimates only when every rate is a number', async () => {
    const read = (body: object) =>
      createEsploraClient(
        'http://esplora',
        fakeFetcher({ 'http://esplora/fee-estimates': { body } }),
        1_000,
        [],
      ).feeEstimates()

    expect(await read({ '1': 12.5, '6': 0 })).toEqual({ '1': 12.5, '6': 0 })
    await expect(read({ '1': 'fast' })).rejects.toThrow('invalid fee estimates')
    await expect(read({ '1': -1 })).rejects.toThrow('invalid fee estimates')
    await expect(read([3])).rejects.toThrow('invalid fee estimates')
  })

  it('reads which transactions spent outputs, 50 transactions per request', async () => {
    const other = 'ef'.repeat(32)
    const fetcher = fakeFetcher({
      [`http://esplora/txs/outspends?txids=${txid},${other}`]: {
        body: [
          [
            { spent: true, txid: 'cd'.repeat(32), vin: 0, status: { confirmed: false } },
            { spent: false },
          ],
          [],
        ],
      },
    })
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [])
    const spenders = await esplora.outputSpenders([`${txid}:0`, `${txid}:1`, `${other}:0`])

    expect([...spenders]).toEqual([
      [`${txid}:0`, { txid: 'cd'.repeat(32), blockHeight: null }],
      [`${txid}:1`, null],
      [`${other}:0`, null],
    ])

    const many = Array.from(
      { length: 51 },
      (_, index) => `${index.toString(16).padStart(64, '0')}:0`,
    )
    const asked: string[] = []
    const counting = createEsploraClient(
      'http://esplora',
      async (url) => {
        asked.push(String(url))

        const txids = new URL(String(url)).searchParams.get('txids')?.split(',') ?? []

        return Response.json(txids.map(() => [{ spent: false }]))
      },
      1_000,
      [],
    )

    await counting.outputSpenders(many)
    expect(asked.map((url) => new URL(url).searchParams.get('txids')?.split(',').length)).toEqual([
      50, 1,
    ])
  })

  it('refuses a malformed spender answer', async () => {
    const fetcher = fakeFetcher({
      [`http://esplora/txs/outspends?txids=${txid}`]: { body: [[{ spent: true }]] },
    })
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [])

    await expect(esplora.outputSpenders([`${txid}:0`])).rejects.toThrow('invalid spender')
  })

  it.each([
    { body: {} },
    { body: [] },
    { body: [null] },
    { body: ['33'.repeat(32)] },
    {
      body: [{ id: '33'.repeat(31), height: 1, previousblockhash: '22'.repeat(32), mediantime: 7 }],
    },
    {
      body: [{ id: 'ZZ'.repeat(32), height: 1, previousblockhash: '22'.repeat(32), mediantime: 7 }],
    },
    {
      body: [
        { id: '33'.repeat(32), height: 1.5, previousblockhash: '22'.repeat(32), mediantime: 7 },
      ],
    },
    { body: [{ id: '33'.repeat(32), height: 1, previousblockhash: '22'.repeat(32) }] },
  ])('rejects the newest blocks $body', async ({ body }) => {
    const fetcher = fakeFetcher({ 'http://esplora/blocks': { body } })

    await expect(
      createEsploraClient('http://esplora', fetcher, 1_000, []).tip('regtest'),
    ).rejects.toThrow('invalid block')
  })

  it('reads the tip in one request, as the first of the newest blocks', async () => {
    const tipHash = '33'.repeat(32)
    const fetcher = fakeFetcher({
      'http://esplora/blocks': {
        body: [
          { id: tipHash, height: 842017, previousblockhash: '22'.repeat(32), mediantime: 7 },
          {
            id: '22'.repeat(32),
            height: 842016,
            previousblockhash: '11'.repeat(32),
            mediantime: 6,
          },
        ],
      },
    })
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [])

    expect(await esplora.tip('regtest')).toEqual({
      id: tipHash,
      height: 842017,
      previousBlockHash: '22'.repeat(32),
      medianTime: 7,
    })
    expect(fetcher.requests).toEqual(['http://esplora/blocks'])
  })

  it('reads the tip block, a block, and the block hash of a confirmed coin', async () => {
    const tipHash = '33'.repeat(32)
    const fetcher = fakeFetcher({
      'http://esplora/blocks': {
        body: [{ id: tipHash, height: 842017, previousblockhash: '22'.repeat(32), mediantime: 7 }],
      },
      [`http://esplora/block/${'00'.repeat(32)}`]: {
        body: { id: '00'.repeat(32), height: 0, mediantime: 1_231_006_505 },
      },
      'http://esplora/address/bc1q/utxo': {
        body: [
          {
            txid,
            vout: 0,
            value: 1,
            status: { confirmed: true, block_height: 9, block_hash: tipHash },
          },
          { txid, vout: 1, value: 2, status: { confirmed: false } },
        ],
      },
    })
    // A trailing slash in the base URL is tolerated.
    const esplora = createEsploraClient('http://esplora/', fetcher, 1_000, [])

    expect(await esplora.tip('regtest')).toEqual({
      id: tipHash,
      height: 842017,
      previousBlockHash: '22'.repeat(32),
      medianTime: 7,
    })
    expect(await esplora.block('00'.repeat(32))).toMatchObject({ previousBlockHash: null })
    expect((await esplora.addressUtxos('bc1q')).map((utxo) => utxo.blockHash)).toEqual([
      tipHash,
      null,
    ])
  })

  it('rejects a coin list that names one coin twice, which would count it twice', async () => {
    const coin = { txid, vout: 0, value: 1, status: { confirmed: false } }
    const fetcher = fakeFetcher({
      'http://esplora/address/bc1q/utxo': { body: [coin, { ...coin, vout: 1 }, coin] },
    })

    await expect(
      createEsploraClient('http://esplora', fetcher, 1_000, []).addressUtxos('bc1q'),
    ).rejects.toThrow(new ChainError('Esplora returned a coin twice from http://esplora'))
  })

  it('rejects a confirmed coin without its block', async () => {
    const fetcher = fakeFetcher({
      'http://esplora/address/bc1q/utxo': {
        body: [{ txid, vout: 0, value: 1, status: { confirmed: true, block_height: 9 } }],
      },
    })

    await expect(
      createEsploraClient('http://esplora', fetcher, 1_000, []).addressUtxos('bc1q'),
    ).rejects.toThrow('without its block')
  })

  it.each([
    [{ txid, vout: 0, value: -1, status: { confirmed: false } }, 'invalid coin'],
    [{ txid, vout: 0, value: 1.5, status: { confirmed: false } }, 'invalid coin'],
    [{ txid: 'zz', vout: 0, value: 1, status: { confirmed: false } }, 'invalid coin'],
    [{ txid, vout: 0, value: 1, status: {} }, 'without its confirmation status'],
    [{ txid, vout: 0, value: 1, status: { confirmed: true } }, 'without its block height'],
  ])('rejects the coin %j', async (coin, message) => {
    const fetcher = fakeFetcher({ 'http://esplora/address/bc1q/utxo': { body: [coin] } })

    await expect(
      createEsploraClient('http://esplora', fetcher, 1_000, []).addressUtxos('bc1q'),
    ).rejects.toThrow(message)
  })

  it.each([
    {
      txid,
      weight: 400,
      vin: [],
      vout: [{ value: -5, scriptpubkey_address: 'bc1q' }],
      status: { confirmed: false },
    },
    {
      txid,
      weight: 400,
      vin: [],
      vout: [{ value: 5, scriptpubkey_address: 7 }],
      status: { confirmed: false },
    },
    {
      txid,
      weight: 400,
      vin: [{ vout: 0, prevout: { value: 5, scriptpubkey_address: 'bc1q' } }],
      vout: [],
      status: { confirmed: false },
    },
    {
      txid,
      weight: 400,
      vin: [{ txid, vout: -1, prevout: { value: 5, scriptpubkey_address: 'bc1q' } }],
      vout: [],
      status: { confirmed: false },
    },
    { txid, weight: 400, vin: {}, vout: [], status: { confirmed: false } },
    { txid, weight: 0, vin: [], vout: [], status: { confirmed: false } },
    { txid, vin: [], vout: [], status: { confirmed: false } },
  ])('rejects the transaction %j', async (transaction) => {
    const fetcher = fakeFetcher({ [`http://esplora/tx/${txid}`]: { body: transaction } })

    await expect(
      createEsploraClient('http://esplora', fetcher, 1_000, []).transaction(txid),
    ).rejects.toThrow('invalid transaction')
  })

  it.each([
    { id: '44'.repeat(32), height: 1, previousblockhash: '22'.repeat(32), mediantime: 7 },
    { id: '33'.repeat(32), height: -1, previousblockhash: '22'.repeat(32), mediantime: 7 },
    { id: '33'.repeat(32), height: 1, previousblockhash: 'zz', mediantime: 7 },
    { id: '33'.repeat(32), height: 1, previousblockhash: '22'.repeat(32) },
  ])('rejects the block %j', async (body) => {
    const fetcher = fakeFetcher({ [`http://esplora/block/${'33'.repeat(32)}`]: { body } })

    await expect(
      createEsploraClient('http://esplora', fetcher, 1_000, []).block('33'.repeat(32)),
    ).rejects.toThrow('invalid block')
  })

  it('reads each lock start from the block before the coin, once per block', async () => {
    const [first, second, before, genesis] = ['51', '52', '50', '00'].map((byte) => byte.repeat(32))
    const block = (id: string, height: number, previous: string | undefined, time: number) => ({
      body: { id, height, previousblockhash: previous, mediantime: time },
    })
    const fetcher = fakeFetcher({
      [`http://esplora/block/${first}`]: block(first as string, 2, before, 2_000),
      [`http://esplora/block/${second}`]: block(second as string, 3, first, 3_000),
      [`http://esplora/block/${before}`]: block(before as string, 1, genesis, 1_000),
      [`http://esplora/block/${genesis}`]: block(genesis as string, 0, undefined, 0),
    })
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [])

    expect(await lockStartTimes(esplora, [first, second, first] as string[])).toEqual(
      new Map([
        [first, 1_000],
        [second, 2_000],
      ]),
    )
    expect(fetcher.requests).toHaveLength(3)
    await lockStartTimes(esplora, [second] as string[])
    expect(fetcher.requests).toHaveLength(3)
    forgetLockStartTimes()
    await lockStartTimes(esplora, [second] as string[])
    expect(fetcher.requests).toHaveLength(5)

    // A read under way when the servers change keeps what it read to itself.
    const reading = lockStartTimes(esplora, [first] as string[])

    forgetLockStartTimes()
    expect(await reading).toEqual(new Map([[first, 1_000]]))
    await lockStartTimes(esplora, [first] as string[])
    expect(fetcher.requests).toHaveLength(9)
    await expect(lockStartTimes(esplora, [genesis] as string[])).rejects.toThrow('genesis')
  })

  it('reads a raw transaction only when it hashes to the txid asked for', async () => {
    const asked = rawTransaction('11')
    const other = rawTransaction('22')
    const fetcher = fakeFetcher({
      [`http://esplora/tx/${asked.txid}/hex`]: { body: `${asked.hex}\n` },
      [`http://esplora/tx/${other.txid}/hex`]: { body: asked.hex },
      [`http://esplora/tx/${txid}/hex`]: { body: 'not a transaction' },
    })
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [])

    expect(await esplora.transactionHex(asked.txid)).toBe(asked.hex)
    await expect(esplora.transactionHex(other.txid)).rejects.toThrow(
      'Esplora returned an invalid transaction from http://esplora',
    )
    await expect(esplora.transactionHex(txid)).rejects.toThrow('invalid transaction')
  })

  it('reports HTTP errors with the status code', async () => {
    const fetcher = fakeFetcher({ [`http://esplora/tx/${txid}/hex`]: { status: 503, body: '' } })
    const error = await createEsploraClient('http://esplora', fetcher, 1_000, [])
      .transactionHex(txid)
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ChainRequestError)
    expect((error as ChainRequestError).status).toBe(503)
  })

  it('reports a coin list electrs refuses as too many UTXOs, without asking again', async () => {
    const fetcher = fakeFetcher({
      'http://esplora/address/bc1q/utxo': {
        status: 400,
        body: 'Too many unspent transaction outputs (>5000). Contact support to raise limits.',
      },
    })
    const error = await createEsploraClient('http://esplora', fetcher, 1_000, [0, 0])
      .addressUtxos('bc1q')
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(TooManyUtxosError)
    expect(error).toBeInstanceOf(ChainRequestError)
    expect((error as TooManyUtxosError).message).toBe(
      'HTTP 400: Too many unspent transaction outputs (>5000). Contact support to raise limits.',
    )
    expect(fetcher.requests).toHaveLength(1)
  })

  it.each([
    [400, 'Invalid Bitcoin address'],
    [503, 'Too many unspent transaction outputs (>5000). Contact support to raise limits.'],
  ])('keeps any other coin list failure a plain chain error (%i %s)', async (status, body) => {
    const fetcher = fakeFetcher({ 'http://esplora/address/bc1q/utxo': { status, body } })
    const error = await createEsploraClient('http://esplora', fetcher, 1_000, [])
      .addressUtxos('bc1q')
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ChainRequestError)
    expect(error).not.toBeInstanceOf(TooManyUtxosError)
  })

  it('reads a transaction confirmation status and rejects incomplete status answers', async () => {
    const hash = 'bb'.repeat(32)
    const statusUrl = `http://esplora/tx/${txid}/status`
    const read = (body: string | object) =>
      createEsploraClient(
        'http://esplora',
        fakeFetcher({ [statusUrl]: { body } }),
      ).transactionStatus(txid)

    expect(await read({ confirmed: true, block_height: 840_000, block_hash: hash })).toEqual({
      confirmed: true,
      blockHeight: 840_000,
      blockHash: hash,
    })
    expect(await read({ confirmed: false })).toEqual({
      confirmed: false,
      blockHeight: null,
      blockHash: null,
    })

    for (const bad of [
      'null',
      {},
      { confirmed: true, block_hash: hash },
      { confirmed: true, block_height: 840_000 },
    ]) {
      await expect(read(bad)).rejects.toBeInstanceOf(ChainError)
    }
  })
})

describe('ord client', () => {
  it('reads rune presence only on verified indexed and unspent market roots', async () => {
    const outpoint = `${txid}:0`
    const status = { chain: 'regtest', inscription_index: true, rune_index: true }
    const output = { outpoint, indexed: true, spent: false, inscriptions: [], runes: {} }
    const ask = (state: object, row: object) =>
      createOrdClient(
        'http://ord',
        fakeFetcher({
          'http://ord/status': { body: state },
          'http://ord/outputs': { body: [row] },
        }),
      ).outputs([outpoint], 'regtest')
    await expect(ask(status, output)).resolves.toMatchObject([{ hasRunes: false }])
    await expect(ask(status, { ...output, runes: { TEST: { amount: 1 } } })).resolves.toMatchObject(
      [{ hasRunes: true }],
    )
    await expect(ask({ ...status, unrecoverably_reorged: true }, output)).rejects.toThrow(
      'unrecoverable chain reorganization',
    )
    const inscriptionOnly = { ...status, rune_index: false }
    await expect(ask(inscriptionOnly, { ...output, runes: null })).resolves.toEqual([
      { outpoint, indexed: true, inscriptions: [] },
    ])
    for (const state of [
      { ...status, inscription_index: false },
      { ...status, chain: 'mainnet' },
    ])
      await expect(ask(state, output)).rejects.toThrow('inscription indexing')
    for (const row of [
      { ...output, runes: null },
      { ...output, runes: [] },
      { ...output, runes: { TEST: null } },
      { ...output, spent: true },
      { ...output, indexed: false },
    ])
      await expect(ask(status, row)).rejects.toThrow()
  })

  it('reads ord status and market outputs in parallel while keeping status errors first', async () => {
    const outpoint = `${txid}:0`
    let releaseStatus!: () => void
    const statusGate = new Promise<void>((resolve) => {
      releaseStatus = resolve
    })
    const seen: string[] = []
    let outputsStarted!: () => void
    const waitedForOutputs = new Promise<void>((resolve) => {
      outputsStarted = resolve
    })
    const fetcher = async (url: string) => {
      seen.push(url)

      if (url === 'http://ord/status') {
        await statusGate
        return new Response(
          JSON.stringify({ chain: 'regtest', inscription_index: true, rune_index: true }),
        )
      }

      outputsStarted()
      return new Response(
        JSON.stringify([{ outpoint, indexed: true, spent: false, inscriptions: [], runes: {} }]),
      )
    }

    const pending = createOrdClient('http://ord', fetcher).outputs([outpoint], 'regtest')
    await waitedForOutputs
    expect(seen).toEqual(['http://ord/status', 'http://ord/outputs'])
    releaseStatus()
    expect(await pending).toEqual([{ outpoint, indexed: true, inscriptions: [], hasRunes: false }])

    // Status errors fail fast without waiting for a slow /outputs request.
    let releaseOutputs!: () => void
    const heldOutputs = new Promise<Response>((resolve) => {
      releaseOutputs = () => resolve(new Response('[]'))
    })
    const fastFailFetcher = (url: string) => {
      if (url === 'http://ord/status') {
        return Promise.resolve(
          new Response(JSON.stringify({ chain: 'mainnet', inscription_index: false })),
        )
      }

      return heldOutputs
    }
    try {
      await expect(
        createOrdClient('http://ord', fastFailFetcher).marketFundingOutpoints(
          [outpoint],
          'regtest',
        ),
      ).rejects.toThrow('inscription indexing')
    } finally {
      releaseOutputs()
    }
  })

  it('parses the status fields Saffron relies on', async () => {
    const fetcher = fakeFetcher({
      'http://ord/status': {
        body: {
          chain: 'regtest',
          height: 120,
          inscription_index: true,
          sat_index: true,
          inscriptions: 3,
        },
      },
    })

    expect(await createOrdClient('http://ord', fetcher).status()).toEqual({
      chain: 'regtest',
      height: 120,
      inscriptionIndex: true,
      satIndex: true,
    })
  })

  // Words that name the server, or quote what it said: Saffron shows them to its user and never
  // to a site, which takes knowing them from other errors.
  it("types what it throws of a server: a refusal, an answer it won't take, and one that isn't JSON", async () => {
    const fetcher = fakeFetcher({
      'http://ord/status': { body: { height: 1 } },
      'http://ord/outputs': { body: '<html>ord.example.com</html>' },
      'http://ord/inscriptions': { status: 403, body: 'Forbidden by ord.example.com' },
      'http://esplora/fee-estimates': { body: [3] },
      [`http://esplora/block/${txid}`]: { body: '<html>esplora.example.com</html>' },
      [`http://esplora/txs/outspends?txids=${txid}`]: { body: [[{ spent: true }]] },
    })
    const ord = createOrdClient('http://ord', fetcher)
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [])
    const failures = [
      ord.status(),
      ord.outputs([`${txid}:0`]),
      ord.inscriptions([`${txid}i0`]),
      esplora.feeEstimates(),
      esplora.block(txid),
      esplora.outputSpenders([`${txid}:0`]),
    ]

    for (const failure of failures) await expect(failure).rejects.toBeInstanceOf(ChainError)
  })

  it('treats a missing height as null (ord has not indexed any block yet)', async () => {
    const fetcher = fakeFetcher({ 'http://ord/status': { body: { chain: 'signet' } } })

    expect((await createOrdClient('http://ord', fetcher).status()).height).toBeNull()
  })

  it.each([{ height: 1 }, { chain: 'regtest', height: -1 }, { chain: 'regtest', height: 1.5 }])(
    'rejects the status %j',
    async (body) => {
      const fetcher = fakeFetcher({ 'http://ord/status': { body } })

      await expect(createOrdClient('http://ord', fetcher).status()).rejects.toThrow(
        'invalid status',
      )
    },
  )

  it('rejects an output listing something other than inscription IDs', async () => {
    const outpoint = `${txid}:0`
    const fetcher = fakeFetcher({
      'http://ord/outputs': { body: [{ outpoint, indexed: true, inscriptions: ['../status'] }] },
    })

    await expect(createOrdClient('http://ord', fetcher).outputs([outpoint])).rejects.toThrow(
      'invalid outputs',
    )
  })

  it('rejects an output listing one inscription twice', async () => {
    const outpoint = `${txid}:0`
    const fetcher = fakeFetcher({
      'http://ord/outputs': {
        body: [{ outpoint, indexed: true, inscriptions: [`${txid}i0`, `${txid}i1`, `${txid}i0`] }],
      },
    })

    await expect(createOrdClient('http://ord', fetcher).outputs([outpoint])).rejects.toThrow(
      new ChainError('ord returned invalid outputs from http://ord'),
    )
  })

  it.each([
    ['status', 'null', (ord: OrdClient) => ord.status(), 'an invalid status'],
    ['outputs', '[null]', (ord: OrdClient) => ord.outputs([`${txid}:0`]), 'invalid outputs'],
    [
      'inscriptions',
      '[null]',
      (ord: OrdClient) => ord.inscriptions([`${txid}i0`]),
      'an invalid inscription',
    ],
  ])('rejects %s answered as %s as a chain error', async (route, body, read, problem) => {
    const ord = createOrdClient('http://ord', fakeFetcher({ [`http://ord/${route}`]: { body } }))

    await expect(read(ord)).rejects.toThrow(
      new ChainError(`ord returned ${problem} from http://ord`),
    )
  })

  it('reads outputs in batches of 100, in the order asked', async () => {
    const outpoints = Array.from({ length: 250 }, (_, vout) => `${txid}:${vout}`)
    const fetcher = async (_url: string, init?: RequestInit) => {
      const requested = JSON.parse(String(init?.body)) as string[]

      await new Promise((resolve) => setTimeout(resolve, requested.length === 50 ? 0 : 5))

      return new Response(
        JSON.stringify(requested.map((outpoint) => ({ outpoint, indexed: true }))),
      )
    }

    const outputs = await createOrdClient('http://ord', fetcher).outputs(outpoints)

    expect(outputs.map((output) => output.outpoint)).toEqual(outpoints)
  })
})

describe('chain answers as coins and fees', () => {
  it("reads a coin's assets only from an ord that indexes inscriptions", () => {
    const output = { outpoint: `${txid}:0`, indexed: true, inscriptions: ['i0'] }

    expect(coinAssetsOf(output)).toEqual({ indexed: true, inscriptions: ['i0'] })
    expect(() => coinAssetsOf({ ...output, inscriptions: null })).toThrow(
      ordWithoutInscriptionsMessage,
    )
  })

  it('asks ord only about confirmed coins, since it indexes only blocks', async () => {
    const asked: string[][] = []
    const ord = {
      outputs: async (outpoints: string[]) => {
        asked.push(outpoints)

        return outpoints.map((outpoint) => ({
          outpoint,
          indexed: true,
          inscriptions: ['i0'],
        }))
      },
    } as unknown as OrdClient
    const coin = (vout: number, blockHeight: number | null) => ({ txid, vout, blockHeight })

    expect(await readCoinAssets(ord, [coin(0, null), coin(1, 5), coin(2, null)])).toEqual([
      { indexed: false, inscriptions: [] },
      { indexed: true, inscriptions: ['i0'] },
      { indexed: false, inscriptions: [] },
    ])
    expect(asked).toEqual([[`${txid}:1`]])
    expect(await readCoinAssets(ord, [coin(0, null)])).toHaveLength(1)
    expect(asked).toHaveLength(1)
  })

  it('offers rounded estimates, and fixed rates only on regtest when Esplora has none', () => {
    expect(feeOptionsOf({ '1': 12.34, '3': 5.01, '6': 0.4 }, 'mainnet')).toEqual({
      slow: 1,
      normal: 5.1,
      fast: 12.4,
      estimated: true,
    })
    expect(feeOptionsOf({}, 'regtest')).toEqual({ slow: 1, normal: 2, fast: 3, estimated: false })
    expect(() => feeOptionsOf({ '1': 12 }, 'mainnet')).toThrow(noFeeEstimatesMessage)
  })
})
