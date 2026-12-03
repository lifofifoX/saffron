import type { SpentInscriptions } from '@saffron/core'
import type {
  ApprovalPsbt,
  ApprovalView,
  LedgerPsbtApproval,
  SpentInscriptionNames,
} from '../../shared/approval-types'
import type { WalletNetwork } from '../../shared/wallet-types'
import { psbtLedgerApproval } from '../services/ledger-signing'
import { type ReviewedPsbt, reviewSitePsbts, type SitePsbtRequest } from '../services/psbt-signing'
import { type BroadcastReview, reviewBroadcast } from '../services/site-broadcast'
import { walletLayout } from '../services/wallet-addresses'
import type { WalletRecord } from '../state/wallet-state'
import { siteProblemOf } from './site-problems'

type PsbtView = Extract<ApprovalView, { kind: 'sign-psbt' }>
type BroadcastView = Extract<ApprovalView, { kind: 'broadcast' }>

// A PSBT Saffron won't sign shows its reason alone, with its code.
export async function reviewedOrRefused(
  record: WalletRecord,
  network: WalletNetwork,
  requests: readonly SitePsbtRequest[],
): Promise<ReviewedPsbt[]> {
  return reviewSitePsbts(record, network, requests).catch((error: unknown) => {
    throw siteProblemOf(error)
  })
}

// So does a transaction Saffron can't review for broadcasting.
export async function broadcastOrRefused(
  ...args: Parameters<typeof reviewBroadcast>
): Promise<BroadcastReview> {
  return reviewBroadcast(...args).catch((error: unknown) => {
    throw siteProblemOf(error)
  })
}

export function psbtView(
  origin: string,
  record: WalletRecord,
  network: WalletNetwork,
  reviewed: readonly ReviewedPsbt[],
  broadcasts: boolean,
): PsbtView {
  const ledger =
    record.kind === 'ledger' ? ledgerApprovalOrRefused(record, network, reviewed) : null

  return {
    kind: 'sign-psbt',
    origin,
    network,
    walletId: record.id,
    walletName: record.name,
    layout: walletLayout(record),
    psbts: reviewed.map(approvalPsbt),
    broadcasts,
    ledger,
    problem: null,
  }
}

function ledgerApprovalOrRefused(
  ...args: Parameters<typeof psbtLedgerApproval>
): LedgerPsbtApproval {
  try {
    return psbtLedgerApproval(...args)
  } catch (error) {
    throw siteProblemOf(error)
  }
}

export function broadcastView(
  origin: string,
  record: WalletRecord,
  network: WalletNetwork,
  review: BroadcastReview,
): BroadcastView {
  return {
    kind: 'broadcast',
    origin,
    network,
    walletId: record.id,
    walletName: record.name,
    txid: review.txid,
    outputs: review.outputs.map((output) => ({ ...output, value: output.value.toString() })),
    spendsOwn: review.ownOutpoints.length > 0,
    problem: null,
  }
}

function approvalPsbt({ review, earlierListings, named }: ReviewedPsbt): ApprovalPsbt {
  const namedCoin = (spent: SpentInscriptions): SpentInscriptionNames => ({
    ...spent,
    inscriptions: spent.inscriptions.map(named),
  })

  return {
    txid: review.txid,
    commitment: review.commitment,
    inputs: review.inputs.map((input) => ({ ...input, value: input.value?.toString() ?? null })),
    outputs: review.outputs.map((output) => ({
      ...output,
      value: output.value.toString(),
      inscriptions: output.inscriptions.map(named),
    })),
    listings: review.listings.map(
      ({ outpoint, value, inscriptions, inscriptionCount, payment }) => ({
        outpoint,
        value: value.toString(),
        inscriptions: inscriptions.map(named),
        inscriptionCount,
        payment: { address: payment.address, value: payment.value.toString(), own: payment.own },
      }),
    ),
    fee: review.fee?.toString() ?? null,
    feeRate: review.feeRate,
    leaving: review.leaving?.toString() ?? null,
    leavingInscriptions: review.leavingInscriptions.map(namedCoin),
    possibleParents: review.possibleParents.map(namedCoin),
    unprotectedInscriptions: review.unprotectedInscriptions.map(namedCoin),
    ownNotices: review.ownNotices,
    otherNotices: review.otherNotices,
    earlierListings: earlierListings.map(({ value, signedAt }) => ({ price: value, signedAt })),
  }
}
