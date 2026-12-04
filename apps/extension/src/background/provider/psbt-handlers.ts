import { completesTransaction, networks, readPsbt, transactionIdOf } from '@saffron/core'
import { type CommonRequests, ProviderError, providerErrorCodes } from '@saffron/provider'
import { hex } from '@scure/base'
import type { WalletNetwork } from '../../shared/wallet-types'
import {
  hasSignedForSite,
  type ReviewedPsbt,
  signReviewedPsbts,
  takeSignedForSite,
} from '../services/psbt-signing'
import { requireSameSession, watchForLock } from '../services/session'
import { loadSettings } from '../services/settings'
import { type BroadcastReview, broadcastForSite, reviewBroadcast } from '../services/site-broadcast'
import { siteWindow } from '../services/site-window'
import { staleError } from '../services/stale-review'
import type { WalletRecord } from '../state/wallet-state'
import { RequestProblem, requestApproval } from './approvals'
import {
  connectedRecord,
  isUnlocked,
  requireActiveSite,
  requireConnectionUnlessLocked,
  requireKeyWalletUnlessLocked,
  switchedError,
} from './connections'
import { invalidParams, invalidUnless, optionsOf, type ProviderHandler } from './provider-params'
import {
  decodedPsbtOf,
  maximumPsbts,
  psbtTextOf,
  rawTransactionOf,
  type SitePsbtCall,
  sitePsbtOf,
} from './psbt-params'
import {
  broadcastOrRefused,
  broadcastView,
  psbtView,
  recheckIncompleteAssets,
  reviewedOrRefused,
} from './psbt-views'
import { heardFailure } from './site-failures'
import { siteProblemOf } from './site-problems'
import { siteKeyWallet, siteWallet } from './site-views'

type PsbtMethod = Extract<keyof CommonRequests, 'signPsbt' | 'signPsbts' | 'pushTx' | 'pushPsbt'>

export const psbtHandlers: Record<PsbtMethod, ProviderHandler> = {
  signPsbt: async (origin, params, requesterGone) => {
    const { psbt, options } = optionsOf(params)
    const network = networks[(await loadSettings()).network]
    const [signed] = await signPsbtsForSite(
      origin,
      () => [sitePsbtOf(psbt, options, network)],
      requesterGone,
    )

    return signed?.psbt
  },
  signPsbts: async (origin, params, requesterGone) => {
    const { psbts, options } = optionsOf(params)

    if (!Array.isArray(psbts) || psbts.length === 0 || psbts.length > maximumPsbts) {
      throw invalidParams(`psbts must be a list of 1 to ${maximumPsbts} PSBTs`)
    }
    if (options !== undefined && (!Array.isArray(options) || options.length > psbts.length)) {
      throw invalidParams('options must be a list, one for each PSBT')
    }

    const network = networks[(await loadSettings()).network]
    const readCalls = () =>
      psbts.map((psbt, position) =>
        sitePsbtOf(psbt, (options as unknown[] | undefined)?.[position], network),
      )

    return (await signPsbtsForSite(origin, readCalls, requesterGone)).map(({ psbt }) => psbt)
  },
  pushTx: async (origin, params, requesterGone) =>
    pushForSite(
      origin,
      () => rawTransactionOf(optionsOf(optionsOf(params).options).rawtx),
      requesterGone,
    ),
  pushPsbt: async (origin, params, requesterGone) =>
    pushForSite(origin, () => finalTransactionOf(optionsOf(params).psbt), requesterGone),
}

export type SignedForSite = { psbt: string; txid: string | null } // txid: once broadcast

const notCompletedMessage =
  'Saffron broadcasts only a transaction it completes, and this PSBT has inputs that others still sign. Ask the site to sign it without broadcasting.'
const listingBroadcastMessage =
  'A listing goes out only once a buyer completes it, so Saffron signs it without broadcasting. Ask the site to sign it without broadcasting.'

function requireCompleted(reviewed: ReviewedPsbt[]): void {
  if (reviewed.some(({ site }) => site.commitment === 'listing')) {
    throw new RequestProblem(listingBroadcastMessage)
  }
  if (reviewed.some(({ site }) => site.commitment === 'partial')) {
    throw new RequestProblem(
      'These signatures leave parts of the transaction open. Ask the site to request signing without broadcasting.',
    )
  }

  if (!reviewed.every(({ site }) => completesTransaction(site))) {
    throw new RequestProblem(notCompletedMessage)
  }
}

// One window for every PSBT, signing all or none. A PSBT to broadcast must be one Saffron
// completes, and goes out once signed. A site sizes its PSBTs, up to 20 of a megabyte of text
// each, so they are decoded only once the site holds its one slot: one that isn't connected, is
// paused or has a request waiting is turned away with none read.
export async function signPsbtsForSite(
  origin: string,
  readCalls: () => SitePsbtCall[],
  requesterGone: AbortSignal,
  broadcast = false,
): Promise<SignedForSite[]> {
  await requireKeyWalletUnlessLocked(origin)

  let calls: SitePsbtCall[] = []
  let shown: { view: ReturnType<typeof psbtView>; reviewed: ReviewedPsbt[] } | null = null

  return requestApproval(
    {
      origin,
      reasonsFor: 'any site',
      check: async () => {
        calls = readCalls()
      },
      view: async () => {
        const { record, network } = await siteKeyWallet(origin)
        const reviewed = await reviewedOrRefused(record, network, calls, broadcast)

        if (broadcast) requireCompleted(reviewed)

        const view = psbtView(origin, record, network, reviewed, broadcast)
        shown = { view, reviewed }
        return view
      },
      perform: async ({ ledger }) => {
        if (!shown) throw switchedError()

        const lockedSince = watchForLock()
        const { network, walletId } = shown.view
        const record = await requireActiveSite(walletId, network, origin)
        const reviewed = await recheckIncompleteAssets(record, shown.reviewed, shown.view)
        requireSameSession(lockedSince)
        const signed = await signReviewedPsbts(record, network, reviewed, ledger, lockedSince)
        await requireActiveSite(record.id, network, origin)
        requireSameSession(lockedSince)
        const answers: SignedForSite[] = []

        for (const [position, { psbt, completed }] of signed.entries()) {
          const text = psbtTextOf(psbt, (calls[position] as SitePsbtCall).encoding)

          if (!broadcast) {
            answers.push({ psbt: text, txid: null })
            continue
          }
          if (!completed) throw new Error(notCompletedMessage)

          await takeSignedForSite({ walletId: record.id, network }, completed.txid)
          answers.push({
            psbt: text,
            txid: await broadcastSigned(
              origin,
              record,
              network,
              completed.transactionHex,
              lockedSince,
            ),
          })
        }

        return answers
      },
    },
    requesterGone,
  )
}

// A transaction Saffron completed for a site in this session goes out at once, the first time,
// so each one the user approved is read once; any other is the user's to approve, and read only
// once it holds the site's one slot. A site sizes its transaction, up to a megabyte of text, so it
// is decoded before then only while the wallet has completed ones still to push: a site that isn't
// connected, is paused or has a request waiting is otherwise turned away with nothing decoded.
async function pushForSite(
  origin: string,
  readTransaction: () => string,
  requesterGone: AbortSignal,
): Promise<string> {
  await requireConnectionUnlessLocked(origin)

  let decoded: Promise<string> | null = null
  const transactionHex = (): Promise<string> => {
    decoded ??= Promise.resolve().then(readTransaction)

    return decoded
  }

  const turn = checkPushInTurn(origin, async () => {
    const lockedSince = watchForLock()
    if (requesterGone.aborted || !(await isUnlocked())) return null

    const { record, network } = await connectedRecord(origin)
    const scope = { walletId: record.id, network }

    if (!(await hasSignedForSite(scope)) || requesterGone.aborted) return null

    // Report a decoding error from the slot check below, so another site's completed
    // transaction never changes the answer to a paused or waiting site.
    const raw = await transactionHex().catch(() => null)

    if (raw === null || !(await takeSignedForSite(scope, transactionIdOf(raw)))) return null

    return { raw, record, network, lockedSince }
  })
  const signed = await turn

  if (signed) {
    return broadcastSigned(
      origin,
      signed.record,
      signed.network,
      signed.raw,
      signed.lockedSince,
    ).catch(answeredAsWindow)
  }

  let shown: { view: ReturnType<typeof broadcastView>; review: BroadcastReview } | null = null

  return requestApproval(
    {
      origin,
      reasonsFor: 'any site',
      check: async () => {
        if (turn === null) {
          throw new ProviderError({
            code: providerErrorCodes.requestPending,
            message: 'This site already has a full batch of pushes waiting in Saffron',
          })
        }

        await transactionHex()
      },
      view: async () => {
        const { record, network } = await siteWallet(origin)
        const review = await broadcastOrRefused(record, network, await transactionHex())

        const view = broadcastView(origin, record, network, review)
        shown = { view, review }
        return view
      },
      perform: async () => {
        if (!shown) throw switchedError()

        const lockedSince = watchForLock()
        const { walletId, network } = shown.view
        const record = await requireActiveSite(walletId, network, origin)
        let { review } = shown
        if (review.paid === null || review.inscriptionWarnings.length > 0) {
          review = await broadcastOrRefused(record, network, review.transactionHex)
          const currentView = broadcastView(origin, record, network, review)
          if (JSON.stringify(currentView) !== JSON.stringify(shown.view)) {
            throw staleError('The broadcast review changed while this window was open.', siteWindow)
          }
        }
        return broadcastForSite(origin, walletId, network, review, lockedSince)
      },
    },
    requesterGone,
  )
}

const pushChecks = new Map<string, { last: Promise<unknown>; count: number }>()

// One check per site reads at a time, with room to push every answer to one signPsbts request.
// A full batch goes through the usual pause and slot checks before the site hears it is full.
function checkPushInTurn<Result>(
  origin: string,
  check: () => Promise<Result>,
): Promise<Result> | null {
  const batch = pushChecks.get(origin) ?? { last: Promise.resolve(), count: 0 }

  if (batch.count >= maximumPsbts) return null

  batch.count += 1
  const next = batch.last.then(check).finally(() => {
    batch.count -= 1
    if (batch.count === 0) pushChecks.delete(origin)
  })

  batch.last = next.catch(() => undefined)
  pushChecks.set(origin, batch)

  return next
}

async function broadcastSigned(
  origin: string,
  record: WalletRecord,
  network: WalletNetwork,
  transactionHex: string,
  lockedSince: () => boolean,
): Promise<string> {
  const review = await reviewBroadcast(record, network, transactionHex, false)
  return broadcastForSite(origin, record.id, network, review, lockedSince)
}

// With no window to show a refusal, the site hears the code a window would have given it.
function answeredAsWindow(error: unknown): never {
  const problem = siteProblemOf(error)

  if (problem instanceof RequestProblem) {
    throw new ProviderError(heardFailure(problem.code, problem.message))
  }

  throw problem
}

function finalTransactionOf(text: unknown): string {
  const transaction = readPsbt(decodedPsbtOf(text).psbt)

  if (!transaction.isFinal) throw invalidParams('This PSBT has inputs that aren’t finalized yet')

  return hex.encode(invalidUnless(() => transaction.extract()))
}
