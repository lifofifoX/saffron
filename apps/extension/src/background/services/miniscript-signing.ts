import {
  networks,
  type SignedTransaction,
  scriptPlanTxid,
  signScriptHashes,
  type TransactionPlan,
} from '@saffron/core'
import {
  type CollectedSignatures,
  collectSignatures,
  finalizePsbt,
  type PsbtInput,
  psbtInputsOf,
  type RawSignature,
  type SpendPath,
  signingHashes,
} from '@saffron/miniscript'
import type { MiniscriptWalletRecord } from '../state/wallet-state'
import { analyzeDescriptor } from './miniscript-analysis'
import { checkPlanPreviousTransactions } from './previous-transactions'
import type { PendingPlan, RequireSiteGrant } from './send'
import { requireSameSession } from './session'
import { miniscriptSigningKeys, wipeKeys } from './signing-keys'
import { choosePath } from './spend-paths'

type SigningRequest = {
  descriptor: string
  network: MiniscriptWalletRecord['network']
  path: SpendPath
  inputs: PsbtInput[]
}

// The seed signs, and the engine finalizes along the path. The result must be the transaction
// that was signed, no larger than its fee estimate. Each funding transaction, read here, must pay
// its coins what they claim, since a wsh signature commits to its own input's amount only.
export async function signMiniscriptSend(
  record: MiniscriptWalletRecord,
  pending: PendingPlan,
  lockedSince: () => boolean,
  requireGrant?: RequireSiteGrant,
): Promise<SignedTransaction> {
  const choice = await choosePath(record, pending.pathIndex)

  if (!choice) throw new Error('This send has no spend path')

  await checkPlanPreviousTransactions(pending.plan, record.network)

  const request = signingRequest(record, pending.plan, choice.path)
  const signed = await signWithSeed(record, pending.plan, request, lockedSince, requireGrant)
  const finalized = finalizePsbt({
    ...request,
    psbt: signed.psbt,
    preimages: pending.preimages,
  })

  if (finalized.txid !== signed.txid)
    throw new Error('The finalized transaction is not the one signed')
  if (finalized.virtualSize > pending.plan.virtualSize) {
    throw new Error('The signed transaction is larger than its fee estimate')
  }

  return { transactionHex: finalized.transactionHex, txid: finalized.txid }
}

// The seed's signatures on a transaction its cosigners complete. Nothing is finalized here.
export async function cosignMiniscriptPlan(
  record: MiniscriptWalletRecord,
  plan: TransactionPlan,
  path: SpendPath,
  lockedSince: () => boolean,
): Promise<RawSignature[]> {
  const { signatures } = await signWithSeed(
    record,
    plan,
    signingRequest(record, plan, path),
    lockedSince,
  )

  if (signatures.length === 0) throw new Error('The seed made no signature on this spend path')

  return signatures
}

function signingRequest(
  record: MiniscriptWalletRecord,
  plan: TransactionPlan,
  path: SpendPath,
): SigningRequest {
  return {
    descriptor: record.descriptor,
    network: record.network,
    path,
    inputs: psbtInputsOf(plan.inputs, record.id),
  }
}

// The engine works out what each input's signatures commit to in one pass over the transaction,
// the seed signs those digests, and the engine keeps them only if they verify against its own
// rebuild of the path's PSBT.
async function signWithSeed(
  record: MiniscriptWalletRecord,
  plan: TransactionPlan,
  request: SigningRequest,
  lockedSince: () => boolean,
  requireGrant?: RequireSiteGrant,
): Promise<CollectedSignatures & { txid: string }> {
  const analysis = await analyzeDescriptor(record.descriptor, record.network)
  const engineRequest = { ...request, psbt: plan.psbtBase64 }
  const txid = scriptPlanTxid(plan, networks[record.network])
  const hashes = signingHashes(engineRequest)

  if (hashes.txid !== txid) throw new Error('The engine read another transaction than this plan')

  const keys = await miniscriptSigningKeys(record, analysis, request.path, request.inputs)

  try {
    if (requireGrant) await requireGrant()
    requireSameSession(lockedSince)
    const signatures = signScriptHashes(hashes.hashes, keys)

    return { ...collectSignatures({ ...engineRequest, psbts: [], signatures }), txid }
  } finally {
    for (const inputKeys of keys) wipeKeys(inputKeys)
  }
}
