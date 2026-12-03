import {
  hasFinalizedInputs,
  type MemberStatement,
  networks,
  parseAddress,
  slotProofOf,
  slotProofRequest,
} from '@saffron/core'
import {
  fileSafe,
  isKeyRecord,
  type MiniscriptNetwork,
  type RawSignature,
  readKeyRecord,
} from '@saffron/miniscript'
import type { DownloadFile } from '@saffron/ui'
import { base64 } from '@scure/base'
import { collectSignatures, updatePsbt } from '../engine/engine-client'
import type { SignaturesEvent } from '../events/transaction-events'
import type { KeySource, MemberEvent } from '../events/wallet-events'
import { extendedKeyOf, keyFormatHint, normalizedKey } from '../setup/key-expression'
import type { BuiltWallet } from '../setup/wallet-setup'
import { requestWithFunding, requireSignable } from '../spend/proposal-actions'
import type { ProposalView } from '../spend/proposal-views'
import { psbtText } from '../spend/psbt-file'

// Any wallet the page can't call gives the portal what a signer gives it (signer.ts), by hand: the
// person pastes its key, and signs the PSBT files the portal hands out. It signs in with a pasted
// signature (signInWithSignature in account/sign-in.ts).

export const noPathMessage = "None of the wallet's spend paths signs with this key."
export const finalizedPsbtMessage =
  'This PSBT is finalized. Add it before your wallet finalizes it.'
export const noSignaturesMessage =
  "This PSBT has no new signatures for this transaction's spend path."

// A key record's signature shows its key's owner made it, so the key wasn't mistyped on the way.
export function keyFromText(
  text: string,
  network: MiniscriptNetwork,
): { key: string; source: KeySource } {
  const record = isKeyRecord(text) ? readKeyRecord(text, network) : null
  const key = normalizedKey(record?.key ?? text)

  if (!key) throw new Error(keyFormatHint)

  return { key, source: record ? 'bsms' : 'pasted' }
}

// A wallet that signs only PSBTs signs one that spends nothing at the wallet's first address, which
// the engine fills in along a path the key signs, so the wallet takes it for one of its own.
export async function proofPsbtFile(
  wallet: BuiltWallet,
  walletName: string,
  network: MiniscriptNetwork,
  key: string,
  statement: MemberStatement,
): Promise<DownloadFile> {
  const position = wallet.analysis.keys.findIndex((candidate) => candidate.expression === key)
  const path = wallet.analysis.paths.find((candidate) =>
    candidate.signers.some((group) => group.keys.includes(position)),
  )

  if (!path) throw new Error(noPathMessage)

  const request = slotProofRequest(statement, {
    scriptPubKey: parseAddress(wallet.addresses.ordinals, networks[network]).scriptPubKey,
    lockTime: path.lockTime,
    sequence: path.sequence,
  })
  const psbt = await updatePsbt({
    psbt: request,
    descriptor: wallet.analysis.descriptor,
    network,
    path,
    inputs: [{ inputIndex: 0, chain: 'receive', index: 0 }],
  })

  return {
    fileName: `${fileSafe(walletName)}-proof-${statement.slot}.psbt`,
    contents: new Uint8Array(base64.decode(psbt)),
  }
}

export function proveWithPsbt(
  network: MiniscriptNetwork,
  key: string,
  statement: MemberStatement,
  contents: Uint8Array,
): MemberEvent {
  const proof = slotProofOf(psbtText(contents), statement, extendedKeyOf(key), networks[network])

  return { kind: 'member', slot: statement.slot, proof }
}

// This member's own rebuild, with the signatures collected so far, for any other signer.
export async function psbtFile(view: ProposalView, walletName: string): Promise<DownloadFile> {
  const open = requireSignable(view)
  const { psbt } = await collectSignatures({
    ...(await requestWithFunding(open)),
    psbts: [open.collected.psbt],
    signatures: [],
  })

  return {
    fileName: `${fileSafe(walletName)}-${view.proposal.txid.slice(0, 8)}.psbt`,
    contents: new Uint8Array(base64.decode(psbt)),
  }
}

// A signed PSBT counts only for signatures that verify against this member's own rebuild, and only
// those the wallet doesn't have yet are posted.
export async function signaturesFromPsbt(
  view: ProposalView,
  contents: Uint8Array,
): Promise<SignaturesEvent> {
  const open = requireSignable(view)
  const psbt = psbtText(contents)

  if (hasFinalizedInputs(psbt)) throw new Error(finalizedPsbtMessage)

  const { signatures } = await collectSignatures({ ...open.request, psbts: [psbt], signatures: [] })
  const known = new Set(open.collected.signatures.map(signatureSlot))
  const fresh = signatures.filter((signature) => !known.has(signatureSlot(signature)))

  if (fresh.length === 0) throw new Error(noSignaturesMessage)

  return { kind: 'signatures', txid: view.proposal.txid, signatures: fresh }
}

function signatureSlot({ input, key }: RawSignature): string {
  return `${input}:${key}`
}
