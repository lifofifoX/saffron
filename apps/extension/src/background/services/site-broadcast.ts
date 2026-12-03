import {
  addressOfScript,
  type BareScript,
  bareScriptOf,
  broadcastTransaction,
  inputOutpoints,
  networks,
  outpointOf,
  readRawTransaction,
} from '@saffron/core'
import { browsingSyncMilliseconds } from '../../shared/sync-age'
import type { WalletNetwork } from '../../shared/wallet-types'
import { requireActiveSite } from '../provider/connections'
import type { WalletRecord } from '../state/wallet-state'
import { chainClients } from './chain-clients'
import { reserveLocalPayouts } from './local-payouts'
import { recordPendingSpends, type SpendScope, spentElsewhere } from './pending-spends'
import { checkActivityFirst } from './send'
import { requireSameSession } from './session'
import { rethrowAsChainRead, siteSync } from './site-sync'
import { invalidateSync } from './sync'
import { ownAddressesOf } from './wallet-addresses'

export type BroadcastReview = {
  transactionHex: string
  txid: string
  outputs: {
    address: string | null
    script: BareScript | null // of an output with no address
    value: bigint
    own: 'ordinals' | 'receive' | 'change' | null
  }[]
  inputs: string[]
  ownOutpoints: string[] // the wallet's coins it spends
}

const spentAlreadyMessage = 'A coin this spends already went out in another transaction.'

// What a site's transaction pays and which of the wallet's coins it spends, from a read at most
// as old as Home's.
export async function reviewBroadcast(
  record: WalletRecord,
  network: WalletNetwork,
  transactionHex: string,
): Promise<BroadcastReview> {
  const scope = { walletId: record.id, network }
  const sync = await siteSync(record, network, browsingSyncMilliseconds)
  const transaction = readRawTransaction(transactionHex)
  const coins = new Set(sync.utxos.map(outpointOf))
  const ownAddress = ownAddressesOf(sync)
  const inputs = inputOutpoints(transactionHex)
  const outputs = Array.from({ length: transaction.outputsLength }, (_, position) => {
    const output = transaction.getOutput(position)
    const script = output.script ?? new Uint8Array()
    const address = addressOfScript(script, networks[network])

    return {
      address,
      script: address === null ? bareScriptOf(script) : null,
      value: output.amount ?? 0n,
      own: address ? (ownAddress(address)?.role ?? null) : null,
    }
  })

  const review = {
    transactionHex,
    txid: transaction.id,
    outputs,
    inputs,
    ownOutpoints: inputs.filter((outpoint) => coins.has(outpoint)),
  }

  if (await spentByAnother(scope, review)) throw new Error(spentAlreadyMessage)

  return review
}

// The transaction is out once Esplora takes it, so recording its spends can't fail the request.
export async function broadcastForSite(
  origin: string,
  walletId: string,
  network: WalletNetwork,
  review: BroadcastReview,
  lockedSince: () => boolean,
): Promise<string> {
  const scope = { walletId, network }
  const { esplora } = await chainClients(network)

  if (await spentByAnother(scope, review)) throw new Error(spentAlreadyMessage)

  await reserveLocalPayouts(network, review.outputs, lockedSince)
  await requireActiveSite(walletId, network, origin)
  requireSameSession(lockedSince)
  await broadcastTransaction(
    esplora,
    { transactionHex: review.transactionHex, txid: review.txid },
    checkActivityFirst,
  )
  await recordPendingSpends(scope, review.txid, review.ownOutpoints).catch(() => undefined)
  invalidateSync()

  return review.txid
}

// A coin another transaction spent, on the network or in a broadcast of Saffron's that Esplora may
// not list yet. The read leaves such coins out, so the window couldn't say this spends the
// wallet's, and going out it would replace that transaction, perhaps the user's own send.
async function spentByAnother(
  scope: SpendScope,
  { txid, inputs }: Pick<BroadcastReview, 'txid' | 'inputs'>,
): Promise<boolean> {
  if (await spentElsewhere(scope, inputs, txid)) return true

  const { esplora } = await chainClients(scope.network)
  const spenders = await esplora.outputSpenders(inputs).catch(rethrowAsChainRead)

  return inputs.some((outpoint) => {
    const spender = spenders.get(outpoint)

    return spender !== undefined && spender !== null && spender.txid !== txid
  })
}
