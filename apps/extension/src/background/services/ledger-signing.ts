import {
  finalizeWithSignatures,
  hardwareScriptTypesMessage,
  hasCompressedKeyHeader,
  type InputSignature,
  networks,
  type SignedTransaction,
  sitePsbtForDevice,
  verifyLegacyMessage,
  type WalletUtxo,
  withKeyOrigins,
} from '@saffron/core'
import type { StandardLane } from '@saffron/ledger'
import { hex } from '@scure/base'
import type {
  LedgerMessageApproval,
  LedgerPsbtApproval,
  LedgerSignatures,
} from '../../shared/approval-types'
import type { LedgerSigningRequest, WalletNetwork } from '../../shared/wallet-types'
import type { LedgerWalletRecord } from '../state/wallet-state'
import { deviceAccountKeys } from './ledger-keys'
import type { MessageToSign } from './message-signing'
import type { ReviewedPsbt } from './psbt-signing'
import type { PendingPlan } from './send'
import { currentVaultSession } from './session'
import { type WalletAddress, walletAddresses } from './wallet-addresses'

export const signOnLedgerFirstMessage = 'Sign this send on your Ledger first.'
export const signRequestOnLedgerMessage = 'Sign this request on your Ledger first.'

export async function ledgerSigningRequest(
  record: LedgerWalletRecord,
  pending: PendingPlan,
): Promise<LedgerSigningRequest> {
  const addresses = await walletAddresses(record, networks[pending.network])
  const change =
    pending.changeIndex === null ? null : addresses.payment('change', pending.changeIndex).spend

  if (change?.kind === 'script') throw new Error(hardwareScriptTypesMessage)

  return {
    network: pending.network,
    keys: deviceAccountKeys(record),
    psbtBase64: withKeyOrigins(pending.plan, record.fingerprint, change),
    lanes: lanesOf(pending.plan.inputs),
  }
}

// What the window has the Ledger sign for a site: a send's plan, as Review's, or each reviewed
// PSBT with key origins on the inputs Saffron signs alone.
export async function sendLedgerApproval(
  record: LedgerWalletRecord,
  pending: PendingPlan,
): Promise<LedgerPsbtApproval> {
  const { network, keys, psbtBase64, lanes } = await ledgerSigningRequest(record, pending)

  return { network, keys, psbts: [{ psbtBase64, lanes }] }
}

export function psbtLedgerApproval(
  record: LedgerWalletRecord,
  network: WalletNetwork,
  reviewed: readonly ReviewedPsbt[],
): LedgerPsbtApproval {
  return {
    network,
    keys: deviceAccountKeys(record),
    psbts: reviewed.map(({ site, previousOutputs }) => ({
      psbtBase64: sitePsbtForDevice(site, previousOutputs, record.fingerprint, networks[network]),
      lanes: lanesOf(site.signing.map(({ coin }) => coin)),
    })),
  }
}

// Legacy messages, by the key at the ordinals address's path, the key Saffron signs messages with.
export function messageLedgerApproval(
  record: LedgerWalletRecord,
  network: WalletNetwork,
  ordinals: WalletAddress,
): LedgerMessageApproval {
  if (ordinals.spend.kind !== 'key' || !ordinals.spend.path) {
    throw new Error(hardwareScriptTypesMessage)
  }

  return {
    network,
    keys: deviceAccountKeys(record),
    path: ordinals.spend.path,
    vaultSession: currentVaultSession(),
  }
}

// The device's signatures for each PSBT the window showed, which signing checks one by one.
export function ledgerPsbtSignatures(
  ledger: LedgerSignatures | null | undefined,
  count: number,
): InputSignature[][] {
  if (ledger?.kind !== 'psbts' || ledger.psbts.length !== count) {
    throw new Error(signRequestOnLedgerMessage)
  }

  return ledger.psbts
}

// Each message's signature, which must be the ordinals key's over that message.
export function ledgerMessageSignatures(
  ledger: LedgerSignatures | null | undefined,
  messages: readonly MessageToSign[],
  ordinals: WalletAddress,
): string[] {
  if (ledger?.kind !== 'messages' || ledger.messages.length !== messages.length) {
    throw new Error(signRequestOnLedgerMessage)
  }
  if (ordinals.spend.kind !== 'key') throw new Error(hardwareScriptTypesMessage)

  const publicKey = hex.decode(ordinals.spend.publicKey)

  for (const [position, { text }] of messages.entries()) {
    const signature = ledger.messages[position] ?? ''

    if (!hasCompressedKeyHeader(signature) || !verifyLegacyMessage(text, signature, publicKey)) {
      throw new Error(`The Ledger's signature for message ${position + 1} doesn't verify`)
    }
  }

  return ledger.messages
}

// The signatures go into the plan Saffron reviewed, never a PSBT the page sends back.
export function ledgerSignedTransaction(
  pending: PendingPlan,
  signatures: readonly InputSignature[] | null,
): SignedTransaction {
  if (!signatures) throw new Error(signOnLedgerFirstMessage)

  return finalizeWithSignatures(pending.plan, signatures, networks[pending.network])
}

// The device signs one script type a pass: the ordinals address is Taproot, payment addresses are
// native SegWit. The inscription's coin goes first, as the send leads with it.
function lanesOf(coins: readonly WalletUtxo[]): StandardLane[] {
  const scriptTypes = new Set(
    coins.map(({ spend }) => (spend.kind === 'key' ? spend.scriptType : null)),
  )

  if ([...scriptTypes].some((type) => type !== 'p2tr' && type !== 'p2wpkh')) {
    throw new Error(hardwareScriptTypesMessage)
  }

  return [
    ...(scriptTypes.has('p2tr') ? (['ordinals'] as const) : []),
    ...(scriptTypes.has('p2wpkh') ? (['payment'] as const) : []),
  ]
}
