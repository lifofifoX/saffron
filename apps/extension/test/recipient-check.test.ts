import { firstOrdinalsOnly, gapLimit, isLookalike, networks } from '@saffron/core'
import { bech32m } from '@scure/base'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ownAddressesForAccount } from '../src/background/services/address-discovery'
import { newOrdinalsAddress } from '../src/background/services/receive'
import {
  checkRecipient,
  needsRecipientCheck,
  pastRecipients,
} from '../src/background/services/recipient-check'
import {
  confirmSend,
  prepareBitcoinSend,
  uncheckedRecipientMessage,
} from '../src/background/services/send'
import { lock } from '../src/background/services/session'
import { syncActiveWallet } from '../src/background/services/sync'
import {
  ownAddressesAtIndexes,
  type WalletAddress,
  walletAddresses,
} from '../src/background/services/wallet-addresses'
import { requireActiveWallet } from '../src/background/services/wallets'
import { emptyAccountState } from '../src/background/state/wallet-state'
import { externalAddress, type FakeChain } from './fake-chain'
import { ordinalsAddress, paymentAddress, send, startWallet } from './service-setup'

const recipient = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
// The same type, the same three characters after it and the same last three.
const lookalike = `${recipient.slice(0, 7)}${'x'.repeat(recipient.length - 10)}${recipient.slice(-3)}`

let chain: FakeChain

beforeEach(async () => {
  chain = await startWallet()
})

afterEach(async () => {
  await lock()
})

async function sources(pastRecipientList: string[] = [], usedOrdinalsIndexes: number[] = []) {
  const addresses = await walletAddresses(await requireActiveWallet(), networks.regtest)
  const account = { ...emptyAccountState(), usedReceiveIndexes: [0], usedOrdinalsIndexes }
  return {
    addresses,
    account,
    ownAddress: await ownAddressesForAccount(addresses, account),
    listedOrdinals: [0],
    pastRecipients: pastRecipientList,
  }
}

// A real taproot address whose ends match another's: the key keeps its first bytes, and bytes
// further in change until the checksum ends alike.
function taprootLookalikeOf(address: string): string {
  const { prefix, words } = bech32m.decode(address as `${string}1${string}`)
  const key = bech32m.fromWords(words.slice(1))

  for (let attempt = 0; attempt < 2 ** 24; attempt += 1) {
    const changed = Uint8Array.from(key)

    changed.set([attempt & 0xff, (attempt >> 8) & 0xff, attempt >> 16], 10)

    const candidate = bech32m.encode(prefix, [1, ...bech32m.toWords(changed)])

    if (isLookalike(candidate, address)) return candidate
  }

  throw new Error(`No lookalike of ${address} found`)
}

describe('own addresses', () => {
  it('stops deriving a compatible deep change chain once every requested recipient is found', async () => {
    const { addresses } = await sources()
    const recipient = addresses.payment('receive', 0).address
    const payment = vi.fn(addresses.payment)
    const own = await ownAddressesAtIndexes(
      { ...addresses, payment },
      { receive: [0], change: [1000], ordinals: [] },
      { addresses: new Set([recipient]), network: networks.regtest },
    )

    expect(own(recipient)).toEqual({ role: 'receive', index: 0, used: true })
    expect(payment.mock.calls.some(([chain, index]) => chain === 'change' && index > 0)).toBe(false)
  })

  it('reads a single-address wallet’s one address as its ordinals address, not its change', async () => {
    const single: WalletAddress = {
      address: 'bcrt1qsingle',
      role: 'single',
      spend: { kind: 'key', scriptType: 'p2wpkh', publicKey: '02', path: null },
    }
    const own = await ownAddressesAtIndexes(
      {
        layout: 'single-address',
        ordinalsChain: false,
        ordinals: firstOrdinalsOnly(single),
        payment: () => single,
      },
      { receive: [0], change: [0], ordinals: [] },
    )

    expect(own(single.address)).toEqual({ role: 'ordinals', index: 0, used: true })
    expect(own(externalAddress)).toBeNull()
  })
})

describe('recipient checks', () => {
  it('lists who the wallet paid, leaving out its own addresses and payments it only received', () => {
    const own = new Set(['own-1', 'own-2'])
    const spent = {
      txid: 'a',
      isCoinbase: false,
      blockHeight: 1,
      blockHash: '11'.repeat(32),
      blockTime: 1,
      virtualSize: 110,
      inputs: [{ outpoint: `${'ee'.repeat(32)}:0`, address: 'own-1', value: 10n }],
      outputs: [
        { address: recipient, value: 5n },
        { address: 'own-2', value: 4n },
      ],
    }
    const received = {
      ...spent,
      txid: 'b',
      inputs: [{ outpoint: `${'ee'.repeat(32)}:1`, address: 'stranger', value: 10n }],
      outputs: [
        { address: 'own-1', value: 9n },
        { address: 'stranger-change', value: 1n },
      ],
    }

    expect(pastRecipients([spent, received, spent], own)).toEqual([recipient])
  })

  it('leads with a lookalike of a past recipient, and asks for a check', async () => {
    const check = checkRecipient(lookalike, await sources([recipient]))

    expect(check).toEqual({ kind: 'lookalike', similar: recipient, similarIsOwn: false })
    expect(needsRecipientCheck(check, 'bitcoin', null)).toBe(true)
    expect(checkRecipient(lookalike, await sources([recipient, lookalike]))).toEqual(check)
    expect(checkRecipient(recipient, await sources([recipient]))).toEqual({ kind: 'sent-before' })
    expect(checkRecipient(recipient, await sources())).toEqual({ kind: 'first-time' })
  })

  it('knows the wallet own lanes, and which sends to them need a check', async () => {
    const own = await sources()
    const ordinals = own.addresses.ordinals(0).address
    const payment = await paymentAddress('receive', 3)

    expect(checkRecipient(ordinals, own)).toEqual({ kind: 'own', lane: 'ordinals' })
    expect(checkRecipient(payment, own)).toEqual({ kind: 'own', lane: 'payment' })
    expect(needsRecipientCheck({ kind: 'own', lane: 'ordinals' }, 'bitcoin', null)).toBe(true)
    expect(needsRecipientCheck({ kind: 'own', lane: 'ordinals' }, 'inscription', null)).toBe(false)
    expect(needsRecipientCheck({ kind: 'own', lane: 'payment' }, 'inscription', null)).toBe(true)
    expect(needsRecipientCheck({ kind: 'own', lane: 'payment' }, 'bitcoin', null)).toBe(false)
    expect(needsRecipientCheck({ kind: 'first-time' }, 'bitcoin', null)).toBe(false)
  })

  it('knows a later protected address as the wallet’s own, up to a full gap past the last used', async () => {
    const own = await sources([], [1])

    expect(checkRecipient(await ordinalsAddress(1 + gapLimit), own)).toEqual({
      kind: 'own',
      lane: 'ordinals',
    })
    expect(checkRecipient(await ordinalsAddress(2 + gapLimit), own)).toEqual({ kind: 'first-time' })
  })

  it('leads with a lookalike of a protected address the wallet lists, before anything pays it', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)
    await syncActiveWallet()
    await newOrdinalsAddress()

    const added = await ordinalsAddress(1)
    const preview = await prepareBitcoinSend({
      recipient: taprootLookalikeOf(added),
      amount: '10000',
      feeRate: 1,
      pathIndex: null,
      preimages: [],
      coins: null,
    })

    expect(preview.recipientCheck).toEqual({
      kind: 'lookalike',
      similar: added,
      similarIsOwn: true,
    })
    expect(preview.needsRecipientCheck).toBe(true)
  })

  it('asks for a check when a path with a relative lock pays the wallet itself', () => {
    const recovery = { signatureCount: 1, older: 52_560, after: null, hashes: [] }
    const primary = { ...recovery, older: null }

    expect(needsRecipientCheck({ kind: 'own', lane: 'payment' }, 'bitcoin', recovery)).toBe(true)
    expect(needsRecipientCheck({ kind: 'own', lane: 'payment' }, 'bitcoin', primary)).toBe(false)
    expect(needsRecipientCheck({ kind: 'first-time' }, 'bitcoin', recovery)).toBe(false)
  })

  it('confirms a send that needs a check only with it, for that plan alone', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    const ordinals = (await sources()).addresses.ordinals(0).address
    const preview = await prepareBitcoinSend({
      recipient: ordinals,
      amount: '10000',
      feeRate: 1,
      pathIndex: null,
      preimages: [],
      coins: null,
    })

    expect(preview.recipientCheck).toEqual({ kind: 'own', lane: 'ordinals' })
    expect(preview.needsRecipientCheck).toBe(true)
    await expect(confirmSend(preview.planId)).rejects.toThrow(uncheckedRecipientMessage)
    await expect(confirmSend(preview.planId, true)).resolves.toHaveProperty('txid')
  })

  it('finds a recipient this wallet already paid once a sync reads the payment', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    const first = await send('10000')

    expect(first.recipientCheck).toEqual({ kind: 'first-time' })
    const { txid } = await confirmSend(first.planId)

    chain.applyBroadcast(txid)
    chain.mine()
    await syncActiveWallet()

    const again = await send('10000')

    expect(again.recipient).toBe(externalAddress)
    expect(again.recipientCheck).toEqual({ kind: 'sent-before' })
  })
})
